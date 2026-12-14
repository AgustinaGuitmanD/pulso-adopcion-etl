function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Limpieza csv')
    .addItem('Ejecutar limpieza', 'runPipeline')
    .addToUi();
}

/**
- Limpia una pestaña (o la crea si no existe) y escribe encabezado + filas en un solo bloque.
- @param {string} name
- @param {string[]} header
- @param {Array<Object>} rows
 */
function writeSheet(name, header, rows) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  } else {
    sheet.clearContents();
  }

  const matrix = [header];
  rows.forEach((row) => {
    matrix.push(header.map((col) => (row[col] === undefined ? '' : row[col])));
  });

  sheet.getRange(1, 1, matrix.length, header.length).setValues(matrix);

  const dateColIdx = header.indexOf('fecha');
  if (dateColIdx !== -1 && rows.length > 0) {
    sheet.getRange(2, dateColIdx + 1, rows.length, 1).setNumberFormat('yyyy-mm-dd');
  }
}

/**
- Orquesta el pipeline completo: lectura -> transformación -> escritura -> resumen.
 */
function runPipeline() {
  const ui = SpreadsheetApp.getUi();

  try {
    // 1. Lectura
    const cfg = readConfig();
    const catalogs = readCatalogs();
    const topics = readTopics();
    const rawRows = readRaw(cfg);

    // 2. Transformación
    const log = [];
    let rows = trimTextFields(rawRows, cfg, log);
    rows = normalizeCategories(rows, catalogs, cfg, log);
    rows = normalizeDates(rows, cfg, log);
    rows = deduplicate(rows, cfg, log);
    rows = validateScores(rows, cfg, log);
    const cleanRows = addDerivedColumns(rows, topics, cfg);

    // 3. Upsert en clean (conserva meses anteriores) y log acumulado
    const merged = mergeByKey(readSheetAsObjects(cfg.hoja_clean), cleanRows, 'id_respuesta');
    writeSheet(cfg.hoja_clean, CLEAN_HEADERS, merged.rows);

    const runDate = new Date();
    appendToSheet(cfg.hoja_log, LOG_HEADERS, log.map((e) => ({ fecha_ejecucion: runDate, ...e })));

    // 4. Resumen
    const conflictIds = new Set(
      log.filter((e) => e.regla === 'conflicto_clave_primaria').map((e) => e.id_respuesta)
    ).size;
    const conflictLine = conflictIds ? ` ${conflictIds} IDs en conflicto: revisar ${cfg.hoja_log}\n` : '';

    ui.alert(
      'Limpieza completada',
      `Filas leídas (raw): ${rawRows.length}\n` +
        `Nuevas: ${merged.added} | Actualizadas: ${merged.updated}\n` +
        `Total histórico en ${cfg.hoja_clean}: ${merged.rows.length}\n` +
        conflictLine +
        `Eventos de esta corrida: ${log.length}`,
      ui.ButtonSet.OK
    );
  } catch (err) {
    Logger.log(err.stack || err.message);
    ui.alert('Error en el pipeline', err.message, ui.ButtonSet.OK);
  }
}


/**
 * Lee una hoja generada por el script y la devuelve como objetos {encabezado: valor}.
 * Si la hoja no existe o está vacía, devuelve [] (primera corrida).
 * @param {string} name
 * @returns {Object[]}
 */
function readSheetAsObjects(name) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const [header, ...rows] = sheet.getDataRange().getValues();
  return rows.map((row) => Object.fromEntries(header.map((h, i) => [h, row[i]])));
}

/**
 * Upsert por clave: conserva el historial, agrega IDs nuevos y reemplaza los existentes.
 * Idempotente: procesar dos veces el mismo lote da el mismo resultado.
 * @param {Object[]} existing filas actuales de clean.
 * @param {Object[]} incoming filas limpias de esta corrida.
 * @param {string} key columna clave en clean.
 * @returns {{rows: Object[], added: number, updated: number}}
 */
function mergeByKey(existing, incoming, key) {
  const byKey = new Map(existing.map((row) => [String(row[key]), row]));
  const updated = incoming.filter((row) => byKey.has(String(row[key]))).length;
  incoming.forEach((row) => byKey.set(String(row[key]), row));

  const rows = [...byKey.values()].sort((a, b) => String(a[key]).localeCompare(String(b[key])));
  return { rows, added: incoming.length - updated, updated };
}

/**
 * Agrega filas al final de una hoja (la crea con encabezado si no existe). Escritura en bloque.
 * @param {string} name
 * @param {string[]} header
 * @param {Object[]} rows
 */
function appendToSheet(name, header, rows) {
  if (!rows.length) return;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sheet.getLastRow() === 0) sheet.appendRow(header);

  const matrix = rows.map((row) => header.map((col) => row[col] ?? ''));
  sheet.getRange(sheet.getLastRow() + 1, 1, matrix.length, header.length).setValues(matrix);
}
  
