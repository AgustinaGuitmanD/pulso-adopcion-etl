// Nombres fijos: config no puede leer su propio nombre desde config.
// raw, clean y log se leen de config (cfg.hoja_raw, etc.).
const SHEET_NAMES = {
  CONFIG: 'config',
  CATALOGS: 'Catálogo',
  TOPICS: 'temas',
};

/**
 * @param {string} name
 * @param {{display: (boolean|undefined)}} [options] display: true lee el texto tal como se ve, sin conversión de tipos.
 * @returns {Array[]}
 * @private
 */
function readSheetValues_(name, { display = false } = {}) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) throw new Error(`No se encontró la hoja requerida: "${name}".`);
  const range = sheet.getDataRange();
  return display ? range.getDisplayValues() : range.getValues();
}

/**
 * Lee config (parametro | valor | tipo | descripcion) y tipa cada valor según `tipo`.
 * @returns {Object} clave = parametro, valor tipado.
 */
function readConfig() {
  const config = {};
  readSheetValues_(SHEET_NAMES.CONFIG).slice(1).forEach(([param, value, type]) => {
    const key = String(param).trim();
    if (!key) return;
    config[key] = castConfigValue_(key, String(value).trim(), normalizeKey(type));
  });

  const REQUIRED_CONFIG = ['adopcion_min', 'adopcion_max', 'capacitacion_min', 'capacitacion_max',
  'nps_min', 'nps_max', 'nps_promotor_desde', 'nps_detractor_hasta', 'horas_min', 'tickets_min',
  'adopcion_baja_hasta', 'adopcion_alta_desde', 'atencion_tickets_desde'];
  const missing = REQUIRED_CONFIG.filter((k) => config[k] === undefined);
  if (missing.length) throw new Error(`Faltan parámetros en config: ${missing.join(', ')}.`);

  return config;
}

/**
 * @param {string} key
 * @param {string} value
 * @param {string} type 'numero' | 'lista' | 'texto'
 * @returns {(string|number|string[])}
 * @private
 */
function castConfigValue_(key, value, type) {
  if (type === 'numero') {
    const num = Number(value.replace(',', '.'));
    if (value === '' || !Number.isFinite(num)) {
      throw new Error(`Config inválida en "${key}": se esperaba un número y llegó "${value}".`);
    }
    return num;
  }
  if (type === 'lista') return value.split(',').map((s) => s.trim()).filter(Boolean);
  return value;
}

/**
 * Lee catalogos: fila 1 = nombre de columna del CSV, debajo = valores canónicos.
 * @returns {Object} clave = columna, valor = string[] de valores canónicos.
 */
function readCatalogs() {
  const [headers, ...rows] = readSheetValues_(SHEET_NAMES.CATALOGS);
  const catalogs = {};
  headers.forEach((header, col) => {
    const name = String(header).trim();
    if (!name) return;
    catalogs[name] = rows.map((row) => String(row[col]).trim()).filter(Boolean);
  });
  return catalogs;
}

/**
 * Lee temas (tema | palabra_clave).
 * @returns {Object[]} cada uno con {tema, palabraClave}.
 */
function readTopics() {
  return readSheetValues_(SHEET_NAMES.TOPICS)
    .slice(1)
    .map(([tema, palabraClave]) => ({
      tema: String(tema).trim(),
      palabraClave: String(palabraClave).trim(),
    }))
    .filter(({ tema, palabraClave }) => tema && palabraClave);
}

/**
 * Lee raw (una línea del CSV por celda en la columna A) y la devuelve como objetos.
 * Los valores NO se recortan: trimTextFields lo hace y lo registra en el log.
 * @param {Object} cfg
 * @returns {Object[]} un objeto {columna: valor} por fila.
 */
function readRaw(cfg) {
  const lines = readSheetValues_(cfg.hoja_raw, { display: true })
    .map((row) => row[0])
    .filter((line) => line.trim() !== '');

  if (lines.length < 2) {
    throw new Error(`La hoja "${cfg.hoja_raw}" no tiene encabezados y datos.`);
  }

  const [headers, ...records] = parseRawLines_(lines);
  validateHeaders_(headers, cfg.columnas_esperadas);
  return toRecords_(headers, records);
}

/**
 * Quita las comillas que envuelven cada línea y parsea el CSV.
 * @param {string[]} lines
 * @returns {string[][]}
 * @private
 */
function parseRawLines_(lines) {
  const csv = lines.map((line) => line.trim().replace(/^"|"$/g, '')).join('\n');
  return Utilities.parseCsv(csv);
}

/**
 * Paso 0: corta si falta alguna columna esperada.
 * @param {string[]} headers
 * @param {string[]} expected
 * @private
 */
function validateHeaders_(headers, expected) {
  const missing = expected.filter((col) => !headers.includes(col));
  if (missing.length) throw new Error(`Faltan columnas obligatorias: ${missing.join(', ')}.`);
}

/**
 * Convierte filas en objetos {columna: valor}.
 * Decisión: una fila con distinta cantidad de columnas corta la ejecución (archivo corrupto).
 * @param {string[]} headers
 * @param {string[][]} records
 * @returns {Object[]}
 * @private
 */
function toRecords_(headers, records) {
  return records.map((record, i) => {
    if (record.length !== headers.length) {
      throw new Error(`Fila ${i + 2} malformada: ${record.length} columnas, se esperaban ${headers.length}.`);
    }
    return Object.fromEntries(headers.map((h, idx) => [h, record[idx]]));
  });
}



