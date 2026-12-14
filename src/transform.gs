const CLEAN_HEADERS = [
  'id_respuesta', 'fecha', 'sede', 'area', 'seniority', 'modalidad', 'modulo',
  'adopcion', 'capacitacion', 'nps', 'horas_ahorradas', 'tickets_soporte', 'comentario',
  'mes', 'categoria_nps', 'nivel_adopcion', 'requiere_atencion', 'temas',
];

const LOG_HEADERS = [
  'fecha_ejecucion', 'id_respuesta', 'campo', 'valor_original', 'valor_nuevo', 'regla', 'detalle', 'accion',
];

const SIN_CLASIFICAR = 'Sin clasificar';

// ---------- Log ----------

/**
 * Agrega un evento al log de calidad (regla de oro: id, campo, original, nuevo, motivo).
 * @param {Object[]} log
 * @param {{id: string, campo: string, original: *, nuevo: *, regla: string, detalle: string, accion: string}} entry
 * @private
 */
function pushLog_(log, { id, campo, original, nuevo, regla, detalle, accion }) {
  const toText = (v) => (v === null || v === undefined ? '' : v instanceof Date ? formatIsoDate_(v) : String(v));
  log.push({
    id_respuesta: id || '(sin ID)',
    campo,
    valor_original: toText(original),
    valor_nuevo: toText(nuevo),
    regla,
    detalle,
    accion,
  });
}

// ---------- Etapas del pipeline (devuelven filas nuevas, solo escriben en log) ----------

/**
 * Recorta espacios al inicio y al final de cada celda y registra cada cambio.
 * @param {Object[]} rows
 * @param {Object} cfg
 * @param {Object[]} log
 * @returns {Object[]}
 */
function trimTextFields(rows, cfg, log) {
  return rows.map((row) => {
    const id = String(row[cfg.clave_primaria]).trim();
    return Object.fromEntries(
      Object.entries(row).map(([campo, original]) => {
        const nuevo = String(original).trim();
        if (nuevo !== original) {
          pushLog_(log, { id, campo, original, nuevo, regla: 'trim', detalle: 'Espacios recortados', accion: 'corregido' });
        }
        return [campo, nuevo];
      })
    );
  });
}

/**
 * Reemplaza cada valor categórico por su forma canónica de `catalogos`.
 * Decisión: un valor fuera de catálogo se conserva y se registra como advertencia
 * (no se descarta la respuesta por una categoría nueva aún no cargada).
 * También aplica la validación cruzada Sede "Remoto" → Modalidad esperada.
 * @param {Object[]} rows
 * @param {Object} catalogs clave = columna, valor = string[] canónicos.
 * @param {Object} cfg
 * @param {Object[]} log
 * @returns {Object[]}
 */
function normalizeCategories(rows, catalogs, cfg, log) {
  const lookups = buildCatalogLookups_(catalogs);

  return rows.map((row) => {
    const id = row[cfg.clave_primaria];
    const out = { ...row };

    Object.entries(lookups).forEach(([campo, lookup]) => {
      const original = row[campo];
      const canonical = lookup.get(normalizeKey(original));

      if (canonical === undefined) {
        pushLog_(log, { id, campo, original, nuevo: original, regla: 'catalogo', detalle: 'Valor fuera de catálogo', accion: 'advertencia' });
      } else if (canonical !== original) {
        out[campo] = canonical;
        pushLog_(log, { id, campo, original, nuevo: canonical, regla: 'catalogo', detalle: 'Normalizado a valor canónico', accion: 'corregido' });
      }
    });

    if (isRemoteSiteMismatch_(out, cfg)) {
      pushLog_(log, {
        id, campo: 'Modalidad', original: out.Modalidad, nuevo: out.Modalidad,
        regla: 'validacion_cruzada', detalle: `Sede Remoto esperaba "${cfg.sede_remoto_modalidad}"`, accion: 'advertencia',
      });
    }
    return out;
  });
}

/**
 * Convierte Fecha a Date. Registra las conversiones desde el formato alternativo y las fechas inválidas.
 * @param {Object[]} rows
 * @param {Object} cfg
 * @param {Object[]} log
 * @returns {Object[]}
 */
function normalizeDates(rows, cfg, log) {
  const ISO = /^\d{4}-\d{2}-\d{2}$/;

  return rows.map((row) => {
    const id = row[cfg.clave_primaria];
    const original = row.Fecha;
    const parsed = parseDate(original);

    if (!parsed) {
      pushLog_(log, { id, campo: 'Fecha', original, nuevo: '', regla: 'formato_fecha', detalle: 'Fecha vacía o no reconocida', accion: 'nulificado' });
    } else if (!ISO.test(original)) {
      pushLog_(log, { id, campo: 'Fecha', original, nuevo: parsed, regla: 'formato_fecha', detalle: `Convertida desde ${cfg.formato_fecha_alternativo}`, accion: 'corregido' });
    }
    return { ...row, Fecha: parsed };
  });
}

/**
 * 1) Elimina duplicados exactos (se conserva la primera aparición).
 * 2) Excluye de clean todas las filas de un ID repetido con datos distintos (se revisan a mano).
 * Corre después de normalizar para detectar duplicados que solo difieren en formato.
 * @param {Object[]} rows
 * @param {Object} cfg
 * @param {Object[]} log
 * @returns {Object[]}
 */
function deduplicate(rows, cfg, log) {
  const pk = cfg.clave_primaria;
  const signatureOf = (row) =>
    cfg.columnas_esperadas.map((col) => (row[col] instanceof Date ? row[col].getTime() : String(row[col] ?? ''))).join('\u0001');

  const seen = new Set();
  const unique = rows.filter((row) => {
    const signature = signatureOf(row);
    if (!seen.has(signature)) return seen.add(signature);
    pushLog_(log, { id: row[pk], campo: pk, original: row[pk], nuevo: '', regla: 'duplicado_exacto', detalle: 'Fila idéntica eliminada', accion: 'eliminado' });
    return false;
  });

  const countById = unique.reduce((acc, row) => acc.set(row[pk], (acc.get(row[pk]) || 0) + 1), new Map());

  return unique.filter((row) => {
    if (countById.get(row[pk]) === 1) return true;
    pushLog_(log, { id: row[pk], campo: pk, original: row[pk], nuevo: '', regla: 'conflicto_clave_primaria', detalle: 'Mismo ID con datos distintos: excluida para revisión', accion: 'excluido' });
    return false;
  });
}

/**
 * Convierte las columnas numéricas y vacía las que no cumplen su regla (no imputa, no recorta).
 * @param {Object[]} rows
 * @param {Object} cfg
 * @param {Object[]} log
 * @returns {Object[]}
 */
function validateScores(rows, cfg, log) {
  const rules = buildNumericRules_(cfg);

  return rows.map((row) => {
    const id = row[cfg.clave_primaria];
    const out = { ...row };

    Object.entries(rules).forEach(([campo, rule]) => {
      out[campo] = parseNumber(row[campo], rule);
      if (out[campo] === null) {
        pushLog_(log, { id, campo, original: row[campo], nuevo: '', regla: 'rango_numerico', detalle: 'Vacío, no numérico o fuera de escala', accion: 'nulificado' });
      }
    });
    return out;
  });
}

/**
 * Proyecta cada fila al esquema de clean y calcula las columnas derivadas.
 * @param {Object[]} rows
 * @param {Object[]} topics cada uno con {tema, palabraClave}.
 * @param {Object} cfg
 * @returns {Object[]}
 */
function addDerivedColumns(rows, topics, cfg) {
  const keywords = topics.map(({ tema, palabraClave }) => ({ tema, keyword: normalizeKey(palabraClave) }));
  const blankIfNull = (v) => v ?? '';

  return rows.map((row) => {
    const categoriaNps = classifyNps_(row.NPS_Plataforma, cfg);
    return {
      id_respuesta: row[cfg.clave_primaria],
      fecha: blankIfNull(row.Fecha),
      sede: row.Sede,
      area: row.Area,
      seniority: row.Seniority,
      modalidad: row.Modalidad,
      modulo: row.Modulo_Principal,
      adopcion: blankIfNull(row.Adopcion),
      capacitacion: blankIfNull(row.Capacitacion),
      nps: blankIfNull(row.NPS_Plataforma),
      horas_ahorradas: blankIfNull(row.Horas_Ahorradas),
      tickets_soporte: blankIfNull(row.Tickets_Soporte),
      comentario: row.Comentario,
      mes: formatYearMonth_(row.Fecha),
      categoria_nps: categoriaNps,
      nivel_adopcion: classifyAdopcion_(row.Adopcion, cfg),
      requiere_atencion: needsAttention_(row, categoriaNps, cfg) ? 'sí' : 'no',
      temas: extractTopics_(row.Comentario, keywords),
    };
  });
}

// ---------- Reglas y clasificadores (privados) ----------

/** @private @returns {Object} clave = columna, valor = Map(claveNormalizada → canónico). */
function buildCatalogLookups_(catalogs) {
  return Object.fromEntries(
    Object.entries(catalogs).map(([campo, values]) => [campo, new Map(values.map((v) => [normalizeKey(v), v]))])
  );
}

/** @private */
function buildNumericRules_(cfg) {
  return {
    Adopcion: { min: cfg.adopcion_min, max: cfg.adopcion_max, integer: true },
    Capacitacion: { min: cfg.capacitacion_min, max: cfg.capacitacion_max, integer: true },
    NPS_Plataforma: { min: cfg.nps_min, max: cfg.nps_max, integer: true },
    Horas_Ahorradas: { min: cfg.horas_min },
    Tickets_Soporte: { min: cfg.tickets_min, integer: true },
  };
}

/** @private */
function isRemoteSiteMismatch_(row, cfg) {
  return normalizeKey(row.Sede) === 'remoto' && row.Modalidad !== cfg.sede_remoto_modalidad;
}

/**
 * Requiere atención si: adopción baja, muchos tickets o detractor.
 * Los null se excluyen a propósito: en JS (null <= 2) es true.
 * @private
 */
function needsAttention_(row, categoriaNps, cfg) {
  const lowAdoption = row.Adopcion !== null && row.Adopcion <= cfg.adopcion_baja_hasta;
  const manyTickets = row.Tickets_Soporte !== null && row.Tickets_Soporte >= cfg.atencion_tickets_desde;
  return lowAdoption || manyTickets || categoriaNps === 'Detractor';
}

/** @private */
function classifyNps_(nps, cfg) {
  if (nps === null) return '';
  if (nps >= cfg.nps_promotor_desde) return 'Promotor';
  if (nps <= cfg.nps_detractor_hasta) return 'Detractor';
  return 'Pasivo';
}

/** @private */
function classifyAdopcion_(adopcion, cfg) {
  if (adopcion === null) return '';
  if (adopcion <= cfg.adopcion_baja_hasta) return 'Baja';
  if (adopcion >= cfg.adopcion_alta_desde) return 'Alta';
  return 'Media';
}

/** @private */
function extractTopics_(comment, keywords) {
  const text = normalizeKey(comment);
  const temas = [...new Set(keywords.filter(({ keyword }) => keyword && text.includes(keyword)).map(({ tema }) => tema))];
  return temas.length ? temas.join(', ') : SIN_CLASIFICAR;
}

/** @private */
function formatIsoDate_(date) {
  return date instanceof Date ? Utilities.formatDate(date, Session.getScriptTimeZone(), 'yyyy-MM-dd') : '';
}

/** @private */
function formatYearMonth_(date) {
  return date instanceof Date ? Utilities.formatDate(date, Session.getScriptTimeZone(), 'yyyy-MM') : '';
}
