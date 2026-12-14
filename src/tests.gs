function assertEqual_(actual, expected, label) {
  const actStr = actual instanceof Date ? actual.toISOString() : JSON.stringify(actual);
  const expStr = expected instanceof Date ? expected.toISOString() : JSON.stringify(expected);
  if (actStr !== expStr) {
    throw new Error(`[FAIL] ${label} -> esperado: ${expStr}, obtenido: ${actStr}`);
  }
}

function testUtils() {
  // 1. normalizeKey
  assertEqual_(normalizeKey('  ventas  '), 'ventas', 'trim y minúsculas');
  assertEqual_(normalizeKey('Córdoba'), 'cordoba', 'tilde en Córdoba');
  assertEqual_(normalizeKey('Tecnología'), 'tecnologia', 'tilde en Tecnología');
  assertEqual_(normalizeKey('OPERACIONES'), 'operaciones', 'mayúsculas');
  assertEqual_(normalizeKey(null), '', 'null a string vacío');

  // 2. parseDate
  assertEqual_(parseDate('2026-08-03'), new Date(2026, 7, 3), 'ISO estándar');
  assertEqual_(parseDate('10/08/2026'), new Date(2026, 7, 10), 'DD/MM/AAAA');
  assertEqual_(parseDate('2026-02-30'), null, 'fecha inexistente (rollover feb)');
  assertEqual_(parseDate('31/04/2026'), null, 'fecha inexistente (rollover abr)');
  assertEqual_(parseDate('2026-13-01'), null, 'mes fuera de rango');
  assertEqual_(parseDate(''), null, 'fecha vacía');

  // 3. parseNumber — escalas enteras (Adopcion / Capacitacion 1..5, NPS 0..10, Tickets >= 0)
  assertEqual_(parseNumber('4', { min: 1, max: 5, integer: true }), 4, 'entero válido en Likert');
  assertEqual_(parseNumber('-1', { min: 1, max: 5, integer: true }), null, 'fuera de rango inferior (-1)');
  assertEqual_(parseNumber('9', { min: 1, max: 5, integer: true }), null, 'fuera de rango superior (9)');
  assertEqual_(parseNumber('', { min: 1, max: 5, integer: true }), null, 'vacío rechazado');
  assertEqual_(parseNumber('4.5', { min: 1, max: 5, integer: true }), null, 'decimal rechazado cuando integer: true');
  assertEqual_(parseNumber('0', { min: 0, max: 10, integer: true }), 0, 'cero explícito válido en NPS');

  // 4. parseNumber — decimales sin techo (Horas_Ahorradas >= 0)
  assertEqual_(parseNumber('3.5', { min: 0 }), 3.5, 'decimal con punto');
  assertEqual_(parseNumber('3,5', { min: 0 }), 3.5, 'decimal con coma');
  assertEqual_(parseNumber('-0.5', { min: 0 }), null, 'negativo rechazado en horas');

  Logger.log('Todos los tests de utils.gs pasaron correctamente.');
}


function testRead() {
  const cfg = readConfig();
  Logger.log('Config: ' + JSON.stringify(cfg));

  const catalogs = readCatalogs();
  Logger.log('Catálogo: ' + JSON.stringify(catalogs));

  const topics = readTopics();
  Logger.log('Temas (' + topics.length + '): ' + JSON.stringify(topics.slice(0, 3)));

  const rawRows = readRaw(cfg);
  Logger.log('Filas leídas: ' + rawRows.length + ' | Primera: ' + JSON.stringify(rawRows[0]));
}

function assertEqual_(actual, expected, label) {
  const actStr = actual instanceof Date ? actual.toISOString() : JSON.stringify(actual);
  const expStr = expected instanceof Date ? expected.toISOString() : JSON.stringify(expected);
  if (actStr !== expStr) {
    throw new Error(`[FAIL] ${label} -> esperado: ${expStr}, obtenido: ${actStr}`);
  }
}

function testTransform() {
  const mockCfg = {
    columnas_esperadas: [
      'ID_Respuesta', 'Fecha', 'Sede', 'Area', 'Seniority', 'Modalidad',
      'Modulo_Principal', 'Adopcion', 'Capacitacion', 'NPS_Plataforma',
      'Horas_Ahorradas', 'Tickets_Soporte', 'Comentario',
    ],
    clave_primaria: 'ID_Respuesta',
    formato_fecha_alternativo: 'DD/MM/AAAA',
    adopcion_min: 1,
    adopcion_max: 5,
    capacitacion_min: 1,
    capacitacion_max: 5,
    nps_min: 0,
    nps_max: 10,
    nps_promotor_desde: 9,
    nps_detractor_hasta: 6,
    horas_min: 0,
    tickets_min: 0,
    adopcion_baja_hasta: 2,
    adopcion_alta_desde: 4,
    atencion_tickets_desde: 5,
    sede_remoto_modalidad: 'Full Remoto',
  };

  const mockCatalogs = {
    Sede: ['Buenos Aires', 'Córdoba', 'Remoto'],
    Area: ['Ventas', 'Operaciones', 'Finanzas', 'Tecnología', 'RRHH'],
    Seniority: ['Junior', 'Semi-Senior', 'Senior'],
    Modalidad: ['Presencial', 'Híbrido', 'Full Remoto'],
    Modulo_Principal: ['CRM', 'Facturación', 'Reportes', 'Gestión de Proyectos'],
  };

  // Mismo contrato que devuelve readTopics(): { tema, palabraClave }
  const mockTopics = [
    { tema: 'Rendimiento', palabraClave: 'lento' },
    { tema: 'Soporte', palabraClave: 'soporte' },
  ];

  const mockRows = [
    // Caso 1: ID con espacio + categoría sucia + fecha DD/MM/AAAA + tema múltiple
    {
      ID_Respuesta: ' R-001', Fecha: '10/08/2026', Sede: 'cordoba', Area: 'ventas ',
      Seniority: 'Junior', Modalidad: 'Presencial', Modulo_Principal: 'CRM',
      Adopcion: '4', Capacitacion: '4', NPS_Plataforma: '8',
      Horas_Ahorradas: '3.5', Tickets_Soporte: '1',
      Comentario: 'Muy lento y falta soporte',
    },
    // Caso 2: duplicado exacto de R-001 tras trim/normalización (se elimina 1 y pasa 1)
    {
      ID_Respuesta: 'R-001', Fecha: '10/08/2026', Sede: 'cordoba', Area: 'ventas ',
      Seniority: 'Junior', Modalidad: 'Presencial', Modulo_Principal: 'CRM',
      Adopcion: '4', Capacitacion: '4', NPS_Plataforma: '8',
      Horas_Ahorradas: '3.5', Tickets_Soporte: '1',
      Comentario: 'Muy lento y falta soporte',
    },
    // Caso 3: Adopcion = -1 -> nulificado; NO debe disparar requiere_atencion por null <= 2
    {
      ID_Respuesta: 'R-027', Fecha: '2026-09-01', Sede: 'Buenos Aires', Area: 'Ventas',
      Seniority: 'Senior', Modalidad: 'Híbrido', Modulo_Principal: 'CRM',
      Adopcion: '-1', Capacitacion: '4', NPS_Plataforma: '7',
      Horas_Ahorradas: '2.0', Tickets_Soporte: '1',
      Comentario: 'Sin novedades',
    },
    // Caso 4 y 5: mismo ID con datos distintos -> ambos excluidos (cuarentena)
    {
      ID_Respuesta: 'R-999', Fecha: '2026-09-02', Sede: 'Remoto', Area: 'Finanzas',
      Seniority: 'Senior', Modalidad: 'Full Remoto', Modulo_Principal: 'Reportes',
      Adopcion: '5', Capacitacion: '5', NPS_Plataforma: '10',
      Horas_Ahorradas: '5.0', Tickets_Soporte: '0', Comentario: 'A',
    },
    {
      ID_Respuesta: 'R-999', Fecha: '2026-09-02', Sede: 'Córdoba', Area: 'Finanzas',
      Seniority: 'Senior', Modalidad: 'Full Remoto', Modulo_Principal: 'Reportes',
      Adopcion: '5', Capacitacion: '5', NPS_Plataforma: '10',
      Horas_Ahorradas: '5.0', Tickets_Soporte: '0', Comentario: 'B',
    },
  ];

  const log = [];
  let out = trimTextFields(mockRows, mockCfg, log);
  out = normalizeCategories(out, mockCatalogs, mockCfg, log);
  out = normalizeDates(out, mockCfg, log);
  out = deduplicate(out, mockCfg, log);
  out = validateScores(out, mockCfg, log);
  out = addDerivedColumns(out, mockTopics, mockCfg);

  // Aserciones sobre clean
  assertEqual_(out.length, 2, 'Solo R-001 y R-027 pasan a clean');
  assertEqual_(out[0].id_respuesta, 'R-001', 'ID recortado con trim');
  assertEqual_(out[0].sede, 'Córdoba', 'Sede normalizada');
  assertEqual_(out[0].area, 'Ventas', 'Area normalizada');
  assertEqual_(out[0].mes, '2026-08', 'Mes derivado');
  assertEqual_(out[0].categoria_nps, 'Pasivo', 'NPS 8 es Pasivo');
  assertEqual_(out[0].nivel_adopcion, 'Alta', 'Adopcion 4 es Alta');
  assertEqual_(out[0].temas, 'Rendimiento, Soporte', 'Temas detectados con palabraClave');
  assertEqual_(out[1].adopcion, '', 'Adopcion -1 nulificada');
  assertEqual_(out[1].requiere_atencion, 'no', 'Adopcion null no dispara atención');

  // Aserciones sobre log_calidad
  const countByRule = (rule) => log.filter((e) => e.regla === rule).length;
  assertEqual_(countByRule('duplicado_exacto'), 1, '1 evento duplicado_exacto en log');
  assertEqual_(countByRule('conflicto_clave_primaria'), 2, '2 filas excluidas por conflicto_clave_primaria');
  assertEqual_(countByRule('rango_numerico'), 1, '1 puntaje fuera de rango nulificado');

  const trimIdLog = log.find((e) => e.regla === 'trim' && e.campo === 'ID_Respuesta');
  assertEqual_(trimIdLog.valor_original, ' R-001', 'valor_original guardado en trim de ID');
  assertEqual_(trimIdLog.valor_nuevo, 'R-001', 'valor_nuevo guardado en trim de ID');

  Logger.log('testTransform OK. Eventos en log: ' + log.length);
}
