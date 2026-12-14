/**
 * Normaliza texto para comparar contra catálogos: trim, espacios internos, minúsculas y sin tildes.
 * @param {string} text
 * @returns {string}
 */
function normalizeKey(text) {
  if (text === null || text === undefined) return '';
  return String(text)
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/**
 * Convierte 'AAAA-MM-DD' o 'DD/MM/AAAA' (supuesto: día/mes) en Date.
 * @param {string} value
 * @returns {Date|null} null si el formato no se reconoce o la fecha no existe.
 */
function parseDate(value) {
  const str = String(value ?? '').trim();

  const iso = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const [, y, m, d] = iso.map(Number);
    return buildValidDate_(y, m, d);
  }

  const dmy = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmy) {
    const [, d, m, y] = dmy.map(Number);
    return buildValidDate_(y, m, d);
  }

  return null;
}

/**
 * Arma un Date y descarta fechas inexistentes (evita que 30/02 pase a 02/03).
 * @param {number} year
 * @param {number} month 1-12
 * @param {number} day
 * @returns {Date|null}
 * @private
 */
function buildValidDate_(year, month, day) {
  const date = new Date(year, month - 1, day);
  const isSameDate =
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day;
  return isSameDate ? date : null;
}

/**
 * Convierte un valor a número y valida rango y, si se pide, que sea entero.
 * @param {string} value
 * @param {{min: number, max?: number, integer?: boolean}} rules
 * @returns {number|null} null si está vacío, no es numérico o no cumple las reglas.
 */
function parseNumber(value, { min, max = Infinity, integer = false }) {
  const str = String(value ?? '').trim().replace(',', '.');
  if (str === '') return null;

  const num = Number(str);
  if (!Number.isFinite(num)) return null;
  if (integer && !Number.isInteger(num)) return null;
  if (num < min || num > max) return null;

  return num;
}
