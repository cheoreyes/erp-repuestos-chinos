/**
 * ERP Repuestos Chinos v2 — Capa de datos única (Repo).
 * Ningún módulo toca hojas directamente: todo pasa por aquí. Para migrar a PostgreSQL
 * solo hay que reescribir este archivo manteniendo las mismas funciones.
 *
 * Tablas = hojas con encabezados en la fila 1. Las tablas de movimientos (KARDEX…) se
 * parten por año (KARDEX_2026, KARDEX_2027…) para que ninguna hoja crezca sin límite.
 */

const TABLAS_ANUALES = ['KARDEX', 'PAGOS'];

const Repo = {
  libro: function () {
    const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
    return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  },

  hoja: function (nombre) {
    const sh = Repo.libro().getSheetByName(nombre);
    if (!sh) throw new Error('Falta la hoja ' + nombre + '. Ejecuta instalar() en el editor de Apps Script.');
    return sh;
  },

  existe: function (nombre) { return !!Repo.libro().getSheetByName(nombre); },

  encabezados: function (nombre) {
    const sh = Repo.hoja(nombre);
    return sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0].map(String);
  },

  /** Todas las filas como objetos {ENCABEZADO: valor, _fila: n}. */
  filas: function (nombre) {
    const sh = Repo.hoja(nombre);
    if (sh.getLastRow() < 2) return [];
    const v = sh.getDataRange().getValues();
    const h = v.shift().map(String);
    return v.map(function (r, i) {
      const o = { _fila: i + 2 };
      h.forEach(function (k, j) { o[k] = r[j]; });
      return o;
    });
  },

  /** Primera fila cuyo campo coincide exactamente con el valor (búsqueda rápida por columna). */
  buscar: function (nombre, campo, valor) {
    const sh = Repo.hoja(nombre);
    if (sh.getLastRow() < 2) return null;
    const h = Repo.encabezados(nombre);
    const c = h.indexOf(campo);
    if (c < 0) throw new Error('Columna ' + campo + ' no existe en ' + nombre);
    const f = sh.getRange(2, c + 1, sh.getLastRow() - 1, 1).createTextFinder(String(valor)).matchEntireCell(true).findNext();
    if (!f) return null;
    const r = sh.getRange(f.getRow(), 1, 1, h.length).getValues()[0];
    const o = { _fila: f.getRow() };
    h.forEach(function (k, i) { o[k] = r[i]; });
    return o;
  },

  /** Todas las filas cuyo campo coincide exactamente (sin leer la hoja completa). */
  buscarTodos: function (nombre, campo, valor) {
    const sh = Repo.hoja(nombre);
    if (sh.getLastRow() < 2) return [];
    const h = Repo.encabezados(nombre);
    const c = h.indexOf(campo);
    if (c < 0) throw new Error('Columna ' + campo + ' no existe en ' + nombre);
    return sh.getRange(2, c + 1, sh.getLastRow() - 1, 1).createTextFinder(String(valor)).matchEntireCell(true).findAll().map(function (f) {
      const r = sh.getRange(f.getRow(), 1, 1, h.length).getValues()[0];
      const o = { _fila: f.getRow() };
      h.forEach(function (k, i) { o[k] = r[i]; });
      return o;
    });
  },

  /** Agrega filas al final respetando el orden de encabezados. */
  insertar: function (nombre, objs) {
    if (!objs || !objs.length) return;
    exigirEscritura_();
    const sh = Repo.hoja(nombre);
    const h = Repo.encabezados(nombre);
    const filas = objs.map(function (o) { return h.map(function (k) { return o[k] === undefined || o[k] === null ? '' : o[k]; }); });
    const desde = sh.getLastRow() + 1;
    const faltan = desde + filas.length - 1 - sh.getMaxRows();
    if (faltan > 0) sh.insertRowsAfter(sh.getMaxRows(), faltan);
    // Los códigos se guardan como texto para no perder ceros ni espacios.
    (COLUMNAS_TEXTO[Repo.base(nombre)] || []).forEach(function (c) {
      const i = h.indexOf(c);
      if (i >= 0) sh.getRange(desde, i + 1, filas.length, 1).setNumberFormat('@');
    });
    sh.getRange(desde, 1, filas.length, h.length).setValues(filas);
  },

  /** Inserta en lotes (migraciones grandes). */
  insertarLotes: function (nombre, objs) {
    for (let i = 0; i < objs.length; i += 5000) Repo.insertar(nombre, objs.slice(i, i + 5000));
  },

  /** Actualiza columnas de una fila. cambios = {ENCABEZADO: valor}. */
  actualizar: function (nombre, fila, cambios) {
    exigirEscritura_();
    const sh = Repo.hoja(nombre);
    const h = Repo.encabezados(nombre);
    const ks = Object.keys(cambios);
    if (!ks.length) return;
    const idx = ks.map(function (k) { const c = h.indexOf(k); if (c < 0) throw new Error('Columna ' + k + ' no existe en ' + nombre); return c; });
    const min = Math.min.apply(null, idx), max = Math.max.apply(null, idx);
    // Un solo rango contiguo: se lee y escribe una vez.
    const rango = sh.getRange(fila, min + 1, 1, max - min + 1);
    const fila0 = rango.getValues()[0];
    ks.forEach(function (k, j) { fila0[idx[j] - min] = cambios[k]; });
    rango.setValues([fila0]);
  },

  vaciar: function (nombre) {
    exigirEscritura_();
    const sh = Repo.hoja(nombre);
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, Math.max(1, sh.getLastColumn())).clearContent();
  },

  /** Nombre base de una tabla anual (KARDEX_2026 → KARDEX). */
  base: function (nombre) { const m = /^(.*)_\d{4}$/.exec(nombre); return m && TABLAS[m[1]] ? m[1] : nombre; },

  /** Hoja anual de una tabla de movimientos (la crea con sus encabezados si no existe). */
  anual: function (base, fecha) {
    const nombre = base + '_' + (fecha || new Date()).getFullYear();
    const ss = Repo.libro();
    if (!ss.getSheetByName(nombre)) crearTabla_(ss, nombre, TABLAS[base], COLUMNAS_TEXTO[base]);
    return nombre;
  },

  /** Todas las hojas anuales de una tabla, de la más antigua a la más reciente. */
  anuales: function (base) {
    const re = new RegExp('^' + base + '_\\d{4}$');
    return Repo.libro().getSheets().map(function (s) { return s.getName(); }).filter(function (n) { return re.test(n); }).sort();
  },

  /** Correlativo persistente (usar siempre dentro de conLock_). */
  siguiente: function (clave) {
    exigirEscritura_();
    const p = PropertiesService.getScriptProperties();
    const n = Number(p.getProperty('SEQ_' + clave) || 0) + 1;
    p.setProperty('SEQ_' + clave, String(n));
    return n;
  },
  reservar: function (clave, cantidad) {
    exigirEscritura_();
    const p = PropertiesService.getScriptProperties();
    const base = Number(p.getProperty('SEQ_' + clave) || 0);
    p.setProperty('SEQ_' + clave, String(base + cantidad));
    return base;
  },
  fijarSecuencia: function (clave, valor) { PropertiesService.getScriptProperties().setProperty('SEQ_' + clave, String(valor)); },
};

/* ───────────── Utilidades comunes ───────────── */

function conLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new Error('El sistema está ocupado procesando otra operación. Intenta de nuevo.');
  try { return fn(); } finally { lock.releaseLock(); }
}

function num_(v) {
  if (typeof v === 'number') return v;
  if (v === '' || v === null || v === undefined) return 0;
  const s = String(v).trim().replace(/\s/g, '');
  const n = Number(s.indexOf(',') >= 0 ? s.replace(/\./g, '').replace(',', '.') : s);
  return isNaN(n) ? 0 : n;
}
function txt_(v) { return v === null || v === undefined ? '' : String(v).trim(); }
function bool_(v) { return v === true || String(v).toUpperCase() === 'TRUE' || String(v).toUpperCase() === 'SI'; }
function redondear_(n, d) { const f = Math.pow(10, d === undefined ? 2 : d); return Math.round((n + (n >= 0 ? 1e-9 : -1e-9)) * f) / f; }
function fecha_(v) { return v instanceof Date ? v : (v ? new Date(v) : null); }
function sumarDias_(d, n) { const r = new Date(d.getTime()); r.setDate(r.getDate() + n); return r; }
function zona_() { return Session.getScriptTimeZone() || 'America/Caracas'; }
function fechaTxt_(d) { return d instanceof Date ? Utilities.formatDate(d, zona_(), 'dd/MM/yyyy HH:mm') : txt_(d); }
function diaTxt_(d) { d = fecha_(d); return d ? Utilities.formatDate(d, zona_(), 'dd/MM/yyyy') : ''; }
function correlativo_(prefijo, sede) { return prefijo + '-' + sede + '-' + ('000000' + Repo.siguiente(prefijo + '_' + sede)).slice(-6); }
function porcentaje_(nuevo, anterior) { return anterior ? redondear_((nuevo - anterior) / anterior * 100, 1) : null; }
