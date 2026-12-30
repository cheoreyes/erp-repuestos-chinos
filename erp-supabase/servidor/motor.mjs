/* ERP Repuestos Chinos — motor del servidor en Supabase.
 *
 * Ejecuta el mismo código del ERP (los .gs) pero con las hojas guardadas en Postgres:
 *  - Cada hoja es una tabla; Repo.gs y las reglas de negocio no cambian.
 *  - Las hojas se cargan solo cuando el código las pide. Si falta una, la ejecución se repite
 *    desde el principio con esa hoja ya cargada (el código es síncrono, como en Apps Script).
 *  - Lo que el código escribe se guarda al final, todo junto, en una sola transacción.
 *  - conLock_ (LockService) se convierte en un candado de Postgres: la ejecución se repite
 *    dentro de una transacción que tiene el candado, igual que el LockService de Google.
 *  - Las hojas leídas quedan en memoria con su versión; la próxima llamada trae solo lo que cambió.
 *
 * Funciona en Node (pruebas, con PGlite) y en Deno (Supabase Edge Functions).
 */

/* ───────────── Fecha en hora de Venezuela (UTC-4, sin horario de verano) ───────────── */
const OFFSET_MS = 4 * 3600 * 1000; // hora local = UTC - 4 h
const ISO_Z = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)$/;
const ISO_LOCAL = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?$/;

export class FechaVE extends Date {
  constructor(...a) {
    if (a.length === 0) super();
    else if (a.length === 1) {
      const x = a[0];
      if (typeof x === 'string' && ISO_LOCAL.test(x.trim())) super(x.trim() + '-04:00');
      else if (typeof x === 'string' && !ISO_Z.test(x.trim()) && !/^\d{4}-\d\d-\d\d$/.test(x.trim())) {
        const d = new Date(x); // texto libre: se interpreta como hora de Venezuela
        if (isNaN(d.getTime())) super(NaN);
        else super(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()) + OFFSET_MS);
      } else super(x instanceof Date ? x.getTime() : x);
    } else {
      const [y, m, d = 1, h = 0, mi = 0, s = 0, ms = 0] = a;
      super(Date.UTC(y, m, d, h, mi, s, ms) + OFFSET_MS);
    }
  }
  _l() { return new Date(this.getTime() - OFFSET_MS); } // «reloj» UTC que marca la hora local
  _set(fn) { const l = this._l(); fn(l); return this.setTime(l.getTime() + OFFSET_MS); }
  getFullYear() { return this._l().getUTCFullYear(); }
  getMonth() { return this._l().getUTCMonth(); }
  getDate() { return this._l().getUTCDate(); }
  getDay() { return this._l().getUTCDay(); }
  getHours() { return this._l().getUTCHours(); }
  getMinutes() { return this._l().getUTCMinutes(); }
  getSeconds() { return this._l().getUTCSeconds(); }
  getMilliseconds() { return this._l().getUTCMilliseconds(); }
  getTimezoneOffset() { return 240; }
  setFullYear(...a) { return this._set(l => l.setUTCFullYear(...a)); }
  setMonth(...a) { return this._set(l => l.setUTCMonth(...a)); }
  setDate(...a) { return this._set(l => l.setUTCDate(...a)); }
  setHours(...a) { return this._set(l => l.setUTCHours(...a)); }
  setMinutes(...a) { return this._set(l => l.setUTCMinutes(...a)); }
  setSeconds(...a) { return this._set(l => l.setUTCSeconds(...a)); }
  setMilliseconds(...a) { return this._set(l => l.setUTCMilliseconds(...a)); }
  toLocaleDateString(loc, op) { return super.toLocaleDateString(loc, Object.assign({ timeZone: 'America/Caracas' }, op)); }
  toLocaleTimeString(loc, op) { return super.toLocaleTimeString(loc, Object.assign({ timeZone: 'America/Caracas' }, op)); }
  toLocaleString(loc, op) { return super.toLocaleString(loc, Object.assign({ timeZone: 'America/Caracas' }, op)); }
  toDateString() { const l = this._l(); return l.toUTCString().slice(0, 16).replace(',', ''); }
}

/* ───────────── SHA-256 síncrono (Utilities.computeDigest) ───────────── */
const K256 = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
export function sha256(bytes) {
  const l = bytes.length, n = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(n);
  m.set(bytes); m[l] = 0x80;
  const dv = new DataView(m.buffer); dv.setUint32(n - 4, l * 8); dv.setUint32(n - 8, Math.floor(l / 0x20000000));
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]), W = new Uint32Array(64);
  const r = (x, k) => (x >>> k) | (x << (32 - k));
  for (let o = 0; o < n; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) W[i] = (W[i - 16] + (r(W[i - 15], 7) ^ r(W[i - 15], 18) ^ (W[i - 15] >>> 3)) + W[i - 7] + (r(W[i - 2], 17) ^ r(W[i - 2], 19) ^ (W[i - 2] >>> 10))) >>> 0;
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + W[i]) >>> 0;
      const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32); const dvo = new DataView(out.buffer); H.forEach((x, i) => dvo.setUint32(i * 4, x));
  return out;
}
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] & 255, b = bytes[i + 1] & 255, c = bytes[i + 2] & 255, k = bytes.length - i;
    s += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)] + (k > 1 ? B64[((b & 15) << 2) | (c >> 6)] : '=') + (k > 2 ? B64[c & 63] : '=');
  }
  return s;
}

/* ───────────── Señales para repetir la ejecución ───────────── */
class FaltaHoja extends Error { constructor(h) { super('MOTOR_FALTA_HOJA ' + h); this.hoja = h; } }
class FaltaCandado extends Error { constructor() { super('MOTOR_FALTA_CANDADO'); } }

/* ───────────── Conversión de valores ───────────── */
const NUMERICO = /^-?\d+(\.\d+)?$/;
const vacio = x => x === '' || x === null || x === undefined;
function tipoDe(tipos, hoja, col) {
  const base = hoja.replace(/_\d{4}$/, '');
  const t = tipos[base] && tipos[base][col];
  if (t) return t;
  return base === 'EXISTENCIAS' && col !== 'ITEM_ID' ? 'num' : 'dyn';
}
/** Postgres → valor de celda (como lo devolvería la hoja). */
function desdePg(v, tipo) {
  if (v === null || v === undefined) return '';
  switch (tipo) {
    case 'num': return Number(v);
    case 'fecha': return new FechaVE(v instanceof Date ? v.getTime() : v);
    case 'bool': return v === true || v === 't' || v === 'true';
    case 'texto': return String(v);
    default: {
      const s = String(v);
      if (NUMERICO.test(s.trim())) return Number(s.trim());
      if (s === 'TRUE' || s === 'FALSE') return s === 'TRUE';
      if (ISO_Z.test(s)) return new FechaVE(s);
      return s;
    }
  }
}
/** Valor de celda → parámetro de Postgres (texto o null). */
function haciaPg(v, tipo, hoja, col) {
  if (vacio(v)) return null;
  const mal = esp => { throw new Error(`Columna ${col} de ${hoja}: se esperaba ${esp} y llegó «${v}».`); };
  switch (tipo) {
    case 'num':
      if (typeof v === 'number') return isFinite(v) ? String(v) : null;
      if (typeof v === 'string' && NUMERICO.test(v.trim())) return v.trim();
      return mal('un número');
    case 'fecha':
      if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString();
      if (typeof v === 'string') { const d = new FechaVE(v); return isNaN(d.getTime()) ? mal('una fecha') : d.toISOString(); }
      return mal('una fecha');
    case 'bool': // booleano de JS: postgres.js convierte en «f» cualquier otra cosa (incluido el texto 'true')
      if (typeof v === 'boolean') return v;
      if (v === 'TRUE' || v === 'FALSE') return v === 'TRUE';
      return mal('verdadero o falso');
    default:
      if (v instanceof Date) return v.toISOString();
      if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
      return String(v);
  }
}
const igual = (a, b) => {
  if (vacio(a) && vacio(b)) return true;
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  return a === b;
};
const copiaCelda = x => (x instanceof Date ? new FechaVE(x.getTime()) : x);
const qi = s => '"' + String(s).toLowerCase().replace(/"/g, '""') + '"';
/** Lista de JS → literal de arreglo de Postgres (los parámetros van siempre como texto). */
const arr = l => '{' + l.map(x => '"' + String(x).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"').join(',') + '}';
const ESQ = 'erp'; // todas las tablas del ERP viven en el esquema erp (no se publica en la API de Supabase)
const qt = s => ESQ + '.' + qi(s);
const CANDADO = '#candado'; // pista: la operación necesita el candado (escribe)
const FOTO_MIN = 2000;     // tablas con al menos estas filas se guardan también como foto
const FOTO_RENOVAR = 1000; // filas cambiadas desde la foto que obligan a tomar una nueva

/* ───────────── Hoja, rango y libro virtuales (misma conducta que el simulador de pruebas) ───────────── */
class Hoja {
  constructor(libro, nombre, snap) {
    this.libro = libro; this.name = nombre;
    if (snap) { this.cargada = !!snap.filas; this.snap = snap; if (snap.filas) this._desde(snap); }
    else { this.cargada = true; this.nueva = true; this.v = []; this.ids = []; this.nBase = 0; this.tocadas = new Set(); this.maxR = 1000; this.maxC = 26; this.enc0 = []; }
  }
  _desde(s) {
    this.v = [s.enc.slice()].concat(s.filas); // filas compartidas con la memoria: se copian al cambiarlas
    this.ids = s.ids; this.nBase = s.filas.length; this.enc0 = s.enc.slice(); this.tocadas = new Set();
    this.maxR = Math.max(1000, this.v.length + 1000); this.maxC = Math.max(26, s.enc.length);
  }
  _a() { if (!this.cargada) throw this.libro._falta(this.name); }
  getName() { return this.name; }
  getLastRow() { this._a(); for (let r = this.v.length - 1; r >= 0; r--) if ((this.v[r] || []).some(x => !vacio(x))) return r + 1; return 0; }
  getLastColumn() { this._a(); let m = 0; this.v.forEach(row => { for (let c = (row || []).length - 1; c >= 0; c--) if (!vacio(row[c])) { m = Math.max(m, c + 1); break; } }); return m; }
  getMaxRows() { this._a(); return Math.max(this.maxR, this.v.length); }
  getMaxColumns() { this._a(); return this.maxC; }
  insertRowsAfter(r, n) { this._a(); this.maxR = this.getMaxRows() + n; }
  insertColumnsAfter(c, n) { this._a(); this.maxC += n; }
  setFrozenRows() {}
  getDataRange() { this._a(); return this.getRange(1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
  getRange(r, c, nr, nc) {
    this._a(); nr = nr || 1; nc = nc || 1;
    if (r < 1 || c < 1 || r + nr - 1 > this.getMaxRows() || c + nc - 1 > this.maxC) throw new Error(`Rango fuera de la hoja ${this.name}: ${r},${c},${nr},${nc}`);
    return new Rango(this, r, c, nr, nc);
  }
  createTextFinder(t) { this._a(); return new Buscador(this, 1, 1, this.getLastRow(), this.getLastColumn(), t); }
  cell(r, c) { const row = this.v[r - 1]; return row && row[c - 1] !== undefined ? row[c - 1] : ''; }
  put(r, c, x) {
    this.libro._escribe();
    while (this.v.length < r) this.v.push([]);
    const i = r - 1;
    if (!this.tocadas.has(i)) { this.v[i] = (this.v[i] || []).slice(); this.tocadas.add(i); }
    const row = this.v[i]; while (row.length < c) row.push('');
    const col = r === 1 ? null : this.v[0][c - 1];
    const texto = col && tipoDe(this.libro.motor.tipos, this.name, col) === 'texto';
    if (x instanceof Date) row[c - 1] = new FechaVE(x.getTime());
    else if (typeof x === 'string' && !texto && r > 1 && NUMERICO.test(x.trim())) row[c - 1] = Number(x.trim());
    else if (typeof x === 'string' && !texto && r > 1 && (x === 'TRUE' || x === 'FALSE')) row[c - 1] = x === 'TRUE';
    else row[c - 1] = (texto && typeof x === 'number') ? String(x) : x;
  }
}
class Rango {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
  getRow() { return this.r; }
  getColumn() { return this.c; }
  getValues() { const o = []; for (let i = 0; i < this.nr; i++) { const f = []; for (let j = 0; j < this.nc; j++) f.push(copiaCelda(this.sh.cell(this.r + i, this.c + j))); o.push(f); } return o; }
  getValue() { return this.getValues()[0][0]; }
  setValues(m) {
    if (m.length !== this.nr || m.some(f => f.length !== this.nc)) throw new Error('Dimensiones incorrectas en setValues');
    m.forEach((f, i) => f.forEach((x, j) => this.sh.put(this.r + i, this.c + j, x))); return this;
  }
  setValue(x) { this.sh.put(this.r, this.c, x); return this; }
  setNumberFormat() { return this; }
  setFontWeight() { return this; } setBackground() { return this; } setFontColor() { return this; }
  clearContent() { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) { if (this.sh.v[this.r + i - 1]) this.sh.put(this.r + i, this.c + j, ''); } return this; }
  createTextFinder(t) { return new Buscador(this.sh, this.r, this.c, this.nr, this.nc, t); }
}
class Buscador {
  constructor(sh, r, c, nr, nc, t) { Object.assign(this, { sh, r, c, nr, nc, t: String(t), entera: false, pos: 0 }); }
  matchEntireCell(b) { this.entera = b; return this; }
  findAll() {
    const res = [], t = this.t.toLowerCase();
    for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) {
      const v = this.sh.cell(this.r + i, this.c + j);
      const x = String(v instanceof Date ? v : v).toLowerCase();
      if (this.entera ? x === t : x.includes(t)) res.push(new Rango(this.sh, this.r + i, this.c + j, 1, 1));
    }
    return res;
  }
  findNext() { const a = this.findAll(); return a[this.pos++] || null; }
}
class Libro {
  constructor(motor, ctx) { this.motor = motor; this.ctx = ctx; this.hojas = new Map(); this.borradas = new Set(); }
  _falta(n) { this.ctx.faltan.add(n); return new FaltaHoja(n); }
  _escribe() { this.ctx.escribio = true; }
  getId() { return 'SUPABASE'; }
  getName() { return 'ERP Repuestos Chinos'; }
  getUrl() { return ''; }
  getSheetByName(n) {
    if (this.hojas.has(n)) return this.hojas.get(n);
    if (this.borradas.has(n)) return null;
    const meta = this.ctx.versiones.get(n);
    if (!meta) return null;
    const snap = this.ctx.cargadas.get(n);
    const h = new Hoja(this, n, snap || { enc: meta.enc });
    this.hojas.set(n, h);
    return h;
  }
  insertSheet(n) { this._escribe(); const h = new Hoja(this, n, null); this.hojas.set(n, h); this.borradas.delete(n); return h; }
  getSheets() {
    const nombres = new Set([...this.ctx.versiones.keys(), ...this.hojas.keys()]);
    this.borradas.forEach(n => nombres.delete(n));
    return [...nombres].map(n => this.getSheetByName(n)).filter(Boolean);
  }
  deleteSheet(sh) { this._escribe(); this.hojas.delete(sh.name); this.borradas.add(sh.name); }
  /** Respaldo del libro: se copian todas las tablas a un esquema aparte (lo hace el motor y repite la operación). */
  copy(nombre) {
    const r = this.ctx.hechos.get('respaldo');
    if (!r) { this.ctx.pendientes.set('respaldo', { tipo: 'respaldo', nombre: String(nombre || '') }); throw new FaltaHoja('respaldo'); }
    return { getUrl: () => 'Supabase · esquema ' + r.esquema, getName: () => r.esquema, getId: () => r.esquema };
  }
}

/* ───────────── Servicios de Google simulados ───────────── */
function servicios(motor, ctx) {
  const libro = ctx.libro;
  const noDisponible = q => () => { throw new Error(q + ' no está disponible en el servidor de Supabase (queda en Google).'); };
  return {
    SpreadsheetApp: { getActiveSpreadsheet: () => libro, openById: () => libro },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => (ctx.props.has(k) ? ctx.props.get(k) : null),
      getProperties: () => Object.fromEntries(ctx.props),
      setProperty: (k, v) => { ctx.escribio = true; ctx.props.set(k, String(v)); ctx.propsCambio.add(k); },
      deleteProperty: k => { ctx.escribio = true; ctx.props.delete(k); ctx.propsCambio.add(k); },
    }) },
    CacheService: { getScriptCache: () => ({
      get: k => { const c = ctx.cache.get(k); return c && c.hasta > Date.now() ? c.v : null; },
      put: (k, v, s) => { if (String(v).length > 100000) throw new Error('Valor de caché demasiado grande: ' + k); ctx.escribio = true; ctx.cache.set(k, { v: String(v), hasta: Date.now() + (s || 600) * 1000 }); ctx.cacheCambio.add(k); },
      remove: k => { ctx.escribio = true; ctx.cache.delete(k); ctx.cacheCambio.add(k); },
      removeAll: ks => ks.forEach(k => { ctx.cache.delete(k); ctx.cacheCambio.add(k); }),
    }) },
    LockService: { getScriptLock: () => {
      const pedir = () => { if (!ctx.bloqueado) { ctx.pideCandado = true; throw new FaltaCandado(); } return true; };
      return { tryLock: pedir, waitLock: pedir, releaseLock: () => {}, hasLock: () => ctx.bloqueado };
    } },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, s) => Array.from(sha256(new TextEncoder().encode(String(s)))).map(b => (b > 127 ? b - 256 : b)),
      base64Encode: x => (typeof x === 'string' ? base64(new TextEncoder().encode(x)) : base64(x)),
      getUuid: () => crypto.randomUUID(),
      formatDate: (d, tz, f) => {
        d = new FechaVE(d.getTime()); const p = n => String(n).padStart(2, '0');
        const m = { yyyy: d.getFullYear(), MM: p(d.getMonth() + 1), dd: p(d.getDate()), HH: p(d.getHours()), mm: p(d.getMinutes()), ss: p(d.getSeconds()) };
        return String(f || 'dd/MM/yyyy HH:mm').replace(/yyyy|MM|dd|HH|mm|ss/g, k => m[k]);
      },
      newBlob: noDisponible('Utilities.newBlob'), base64Decode: noDisponible('Utilities.base64Decode'),
    },
    Session: { getScriptTimeZone: () => 'America/Caracas' },
    ScriptApp: { getProjectTriggers: () => [], newTrigger: () => { const b = { timeBased: () => b, everyDays: () => b, atHour: () => b, create: () => null }; return b; } },
    // Consulta a internet: la hace el motor (asíncrona) y repite la operación con la respuesta ya guardada.
    UrlFetchApp: { fetch: (url, o) => {
      o = o || {};
      const clave = 'url ' + JSON.stringify([String(url), String(o.method || 'get').toLowerCase(), o.payload || null]);
      const r = ctx.hechos.get(clave);
      if (!r) { ctx.pendientes.set(clave, { tipo: 'url', url: String(url), o }); throw new FaltaHoja('url'); }
      if (r.error && !o.muteHttpExceptions) throw new Error(r.error);
      return { getResponseCode: () => r.codigo, getContentText: () => r.texto, getHeaders: () => ({}) };
    } },
    // E17: fotos de los artículos en Supabase Storage (carpeta pública). Subir y borrar los hace el motor (asíncrono) y repite la operación.
    FotosApp: {
      subir: (ruta, base64, tipo) => {
        const clave = 'foto subir ' + String(ruta), r = ctx.hechos.get(clave);
        if (!r) { ctx.pendientes.set(clave, { tipo: 'foto', op: 'subir', ruta: String(ruta), base64: String(base64 || ''), contentType: String(tipo || 'image/jpeg') }); throw new FaltaHoja('foto'); }
        if (r.error) throw new Error(r.error);
        return true;
      },
      borrar: ruta => {
        const clave = 'foto borrar ' + String(ruta), r = ctx.hechos.get(clave);
        if (!r) { ctx.pendientes.set(clave, { tipo: 'foto', op: 'borrar', ruta: String(ruta) }); throw new FaltaHoja('foto'); }
        return !r.error;
      },
      url: ruta => motor.almacen.url(String(ruta)),
    },
    DriveApp: { getFolderById: noDisponible('DriveApp'), getFoldersByName: noDisponible('DriveApp'), createFolder: noDisponible('DriveApp'), getFileById: noDisponible('DriveApp') },
    Drive: { Files: { create: noDisponible('Drive'), remove: noDisponible('Drive') } },
    DocumentApp: { openById: noDisponible('DocumentApp') },
    HtmlService: { createTemplateFromFile: noDisponible('HtmlService'), createHtmlOutputFromFile: noDisponible('HtmlService'), XFrameOptionsMode: {} },
    Date: FechaVE,
    // Los avisos del motor (hoja que falta, candado) no son errores: no se muestran.
    console: Object.assign({}, console, {
      log: (...a) => { if (!a.some(x => /MOTOR_FALTA/.test(String(x && x.message || x)))) console.log(...a); },
      error: (...a) => { if (!a.some(x => /MOTOR_FALTA/.test(String(x && x.message || x)))) console.error(...a); },
      warn: (...a) => { if (!a.some(x => /MOTOR_FALTA/.test(String(x && x.message || x)))) console.warn(...a); },
    }),
  };
}
const NOMBRES_SERVICIOS = ['console', 'SpreadsheetApp', 'PropertiesService', 'CacheService', 'LockService', 'Utilities', 'Session', 'ScriptApp', 'UrlFetchApp', 'FotosApp', 'DriveApp', 'Drive', 'DocumentApp', 'HtmlService', 'Date'];

/** Fotos en memoria (pruebas y demo local). */
export function almacenMemoria() {
  const m = new Map();
  return { mapa: m, subir: async (ruta, bytes, tipo) => { m.set(ruta, { bytes, tipo }); }, borrar: async ruta => { m.delete(ruta); }, url: ruta => '/fotos/' + ruta };
}

/* ───────────── Motor ───────────── */
export class Motor {
  /**
   * @param fuente  código de todos los .gs, concatenado
   * @param tipos   tipo de cada columna (tipos.json)
   * @param driver  { consulta(sql, params) → filas, transaccion(async (consulta) => …) }
   */
  constructor({ fuente, tipos, driver, intentos = 200, extras = {}, parches = [], almacen = null }) {
    this.tipos = tipos; this.driver = driver; this.intentos = intentos;
    // Fotos: en Supabase, Storage (lo da la Edge Function); en pruebas y en la demo local, en memoria (se sirven en /fotos/…).
    this.almacen = almacen || almacenMemoria();
    this.extras = extras;   // servicios de Google que reemplazan a los simulados (solo pruebas)
    this.parches = parches; // código que se ejecuta después de cargar el ERP (solo pruebas)
    this.fabrica = new Function(...NOMBRES_SERVICIOS, fuente + '\n;return function (__s) { return eval(__s); };');
    this.memoria = new Map(); // hoja → { version, enc, ids, filas }
    this.pistas = new Map();  // tarea → hojas que usó la última vez
    this.stats = { ejecuciones: 0, repeticiones: 0, cargas: 0, filasLeidas: 0 };
  }

  /** Ejecuta una tarea: `tarea(evaluar)` es síncrona; evaluar('nombre') devuelve funciones o valores del ERP. */
  async ejecutar(clave, tarea) {
    this.stats.ejecuciones++;
    if (!this.pistasLeidas) await this._leerPistas();
    const previas = this.pistas.get(clave) || [];
    const pistas = new Set(previas.filter(h => h !== CANDADO));
    let bloqueado = previas.includes(CANDADO), ultimo = null;
    const hechos = new Map(); // respuestas de internet y respaldos de esta operación (se reutilizan al repetir)
    // Recién encendido: las tablas que ya se sabe que hacen falta se traen todas a la vez, fuera del candado.
    if (pistas.size && [...pistas].some(h => !this.memoria.has(h))) await this._preparar(this.driver.consulta.bind(this.driver), pistas, false);
    for (let intento = 0; intento < this.intentos; intento++) {
      if (intento) this.stats.repeticiones++;
      const r = bloqueado
        ? await this.driver.transaccion(async q => {
          await q('select pg_advisory_xact_lock(724001)');
          const ctx = await this._preparar(q, pistas, true, hechos);
          const res = this._correr(ctx, tarea);
          if (res.repetir) return res;
          if (ctx.escribio) await this._guardar(q, ctx, true);
          return res;
        })
        : await (async () => {
          const ctx = await this._preparar(this.driver.consulta.bind(this.driver), pistas, false, hechos);
          const res = this._correr(ctx, tarea);
          if (!res.repetir && ctx.escribio) await this.driver.transaccion(async q => {
            await q('select pg_advisory_xact_lock(724001)');
            await this._guardar(q, ctx, false);
          });
          return res;
        })();
      if (r.repetir) {
        ultimo = [...r.faltan].join(', ') + (r.pideCandado ? ' (candado)' : '');
        r.faltan.forEach(h => { if (h !== 'url' && h !== 'respaldo') pistas.add(h); });
        for (const [k, a] of (r.pendientes || new Map())) if (!hechos.has(k)) hechos.set(k, await this._accion(a));
        if (r.pideCandado) bloqueado = true;
        continue;
      }
      const aprendidas = [...pistas].concat(bloqueado ? [CANDADO] : []);
      this.pistas.set(clave, aprendidas);
      if (aprendidas.some(h => !previas.includes(h))) await this._guardarPistas(clave, aprendidas);
      if (r.error) throw r.error;
      return r.valor;
    }
    throw new Error('El servidor no pudo completar la operación (demasiados reintentos: ' + ultimo + ').');
  }

  /** Acciones que el código del ERP no puede hacer de forma síncrona: consultar internet y respaldar las tablas. */
  async _accion(a) {
    if (a.tipo === 'url') {
      try {
        const o = a.o, ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 20000);
        const r = await fetch(a.url, { method: String(o.method || 'get').toUpperCase(), headers: Object.assign(o.contentType ? { 'Content-Type': o.contentType } : {}, o.headers || {}),
          body: o.payload === undefined ? undefined : (typeof o.payload === 'string' ? o.payload : JSON.stringify(o.payload)), signal: ctl.signal });
        clearTimeout(t);
        const texto = await r.text();
        return { codigo: r.status, texto, error: r.ok ? '' : 'Respuesta ' + r.status + ' de ' + a.url };
      } catch (e) { return { codigo: 0, texto: '', error: 'No se pudo consultar ' + a.url + ': ' + (e && e.message || e) }; }
    }
    if (a.tipo === 'foto') {
      try {
        if (a.op === 'subir') await this.almacen.subir(a.ruta, Uint8Array.from(atob(a.base64), c => c.charCodeAt(0)), a.contentType);
        else await this.almacen.borrar(a.ruta);
        return { error: '' };
      } catch (e) { return { error: 'No se pudo ' + (a.op === 'subir' ? 'guardar' : 'borrar') + ' la foto: ' + (e && e.message || e) }; }
    }
    if (a.tipo === 'respaldo') {
      const f = new FechaVE(Date.now()), p = n => String(n).padStart(2, '0');
      const esquema = `respaldo_${f.getFullYear()}${p(f.getMonth() + 1)}${p(f.getDate())}_${p(f.getHours())}${p(f.getMinutes())}${p(f.getSeconds())}`;
      await this.driver.transaccion(async q => {
        await q(`create schema ${esquema}`);
        await q(`revoke all on schema ${esquema} from public`);
        const ts = await q(`select table_name as t from information_schema.tables where table_schema = 'erp' and table_type = 'BASE TABLE'`);
        for (const { t } of ts) await q(`create table ${esquema}.${qi(t)} as table erp.${qi(t)}`);
        await q(`comment on schema ${esquema} is ${"'" + String(a.nombre).replace(/'/g, "''") + "'"}`);
      });
      return { esquema };
    }
    throw new Error('Acción desconocida: ' + a.tipo);
  }

  /** Lo aprendido (qué tablas usa cada operación) se guarda en la base: sobrevive a que Supabase apague el servidor. */
  async _leerPistas() {
    this.pistasLeidas = true;
    try {
      const rs = await this.driver.consulta('select clave, hojas from erp._pistas');
      rs.forEach(r => { const ya = this.pistas.get(r.clave) || []; this.pistas.set(r.clave, [...new Set(ya.concat(r.hojas))]); });
    } catch (e) { this.sinPistasBD = true; }
  }

  async _guardarPistas(clave, hojas) {
    if (this.sinPistasBD) return;
    try {
      await this.driver.consulta(`insert into erp._pistas (clave, hojas) values ($1, $2::text[])
        on conflict (clave) do update set hojas = (select array_agg(distinct h) from unnest(erp._pistas.hojas || excluded.hojas) h)`, [clave, arr(hojas)]);
    } catch (e) { this.sinPistasBD = true; }
  }

  _correr(ctx, tarea) {
    const svc = servicios(this, ctx);
    Object.keys(this.extras).forEach(k => { svc[k] = (k === 'Utilities') ? Object.assign({}, svc.Utilities, this.extras.Utilities) : this.extras[k]; });
    let valor, error;
    try {
      const evaluar = this.fabrica(...NOMBRES_SERVICIOS.map(n => svc[n]));
      this.parches.forEach(p => evaluar(p));
      valor = tarea(evaluar);
    } catch (e) { error = e; }
    // Si el código pidió una hoja o el candado (aunque lo haya atrapado con try/catch), se repite.
    if (ctx.faltan.size || ctx.pideCandado || ctx.pendientes.size) return { repetir: true, faltan: ctx.faltan, pideCandado: ctx.pideCandado, pendientes: ctx.pendientes };
    return { valor, error };
  }

  /** Lee versiones, trae a memoria las hojas que se necesitan (solo lo que cambió) y arma el contexto. */
  async _preparar(q, pistas, bloqueado, hechos = new Map()) {
    const meta = await q(`select coalesce((select json_agg(json_build_array(hoja, encabezados, version)) from erp._tablas), '[]'::json) as t,
      coalesce((select json_object_agg(k, v) from erp._props), '{}'::json) as p,
      coalesce((select json_agg(json_build_array(k, v, extract(epoch from hasta) * 1000)) from erp._cache where hasta > now()), '[]'::json) as c`);
    const fila = meta[0];
    const parse = x => (typeof x === 'string' ? JSON.parse(x) : x);
    const versiones = new Map(parse(fila.t).map(([h, enc, v]) => [h, { enc, version: Number(v) }]));
    const aTraer = [...pistas].filter(h => versiones.has(h));
    if (bloqueado) { for (const h of aTraer) await this._refrescar(q, h, versiones.get(h)); }
    else await Promise.all(aTraer.map(h => this._refrescar(q, h, versiones.get(h)))); // sin candado: en paralelo
    const cargadas = new Map();
    for (const h of pistas) if (this.memoria.has(h) && versiones.has(h)) cargadas.set(h, this.memoria.get(h));
    const ctx = {
      bloqueado, versiones, cargadas, faltan: new Set(), pideCandado: false, escribio: false, hechos, pendientes: new Map(),
      props: new Map(Object.entries(parse(fila.p))), propsCambio: new Set(),
      cache: new Map(parse(fila.c).map(([k, v, h]) => [k, { v, hasta: Number(h) }])), cacheCambio: new Set(),
    };
    ctx.libro = new Libro(this, ctx);
    return ctx;
  }

  async _refrescar(q, hoja, meta, desdeFoto) {
    const m = this.memoria.get(hoja);
    if (m && m.version === meta.version && m.enc.join('\u0001') === meta.enc.join('\u0001')) return;
    const enc = meta.enc, tipos = enc.map(c => tipoDe(this.tipos, hoja, c));
    const fila = r => enc.map((c, i) => desdePg(r[c.toLowerCase()], tipos[i]));
    this.stats.cargas++;
    if (!m || m.enc.join('\u0001') !== enc.join('\u0001')) {
      // Tabla grande: se parte de su foto (un solo registro) y abajo se trae lo que cambió después.
      const foto = await this._leerFoto(q, hoja, enc, fila);
      if (foto) {
        this.memoria.set(hoja, foto);
        if (foto.version < meta.version) await this._refrescar(q, hoja, meta, foto.version);
        else this.stats.cargas--;
        return;
      }
      const rs = await q(`select * from ${qt(hoja)} order by _fila`);
      this.stats.filasLeidas += rs.length;
      this.memoria.set(hoja, { version: meta.version, enc: enc.slice(), ids: rs.map(r => Number(r._fila)), filas: rs.map(fila) });
      if (rs.length >= FOTO_MIN) await this._guardarFoto(q, hoja, meta.version, enc, rs);
      return;
    }
    // Solo lo que cambió desde la versión en memoria.
    const cambios = await q(`select * from ${qt(hoja)} where _v > $1 order by _fila`, [String(m.version)]);
    const borr = await q(`select _fila from erp._borrados where hoja = $1 and version > $2`, [hoja, String(m.version)]);
    this.stats.filasLeidas += cambios.length;
    const ids = m.ids.slice(), filas = m.filas.slice();
    const pos = new Map(ids.map((id, i) => [id, i]));
    const quitar = new Set(borr.map(r => Number(r._fila)));
    const nuevos = [];
    cambios.forEach(r => {
      const id = Number(r._fila);
      if (pos.has(id)) filas[pos.get(id)] = fila(r); else nuevos.push([id, fila(r)]);
    });
    let ids2 = ids, filas2 = filas;
    if (quitar.size) { const k = ids.map((id, i) => i).filter(i => !quitar.has(ids[i])); ids2 = k.map(i => ids[i]); filas2 = k.map(i => filas[i]); }
    if (nuevos.length) {
      const todos = ids2.map((id, i) => [id, filas2[i]]).concat(nuevos.filter(([id]) => !quitar.has(id)));
      todos.sort((a, b) => a[0] - b[0]);
      ids2 = todos.map(x => x[0]); filas2 = todos.map(x => x[1]);
    }
    this.memoria.set(hoja, { version: meta.version, enc: m.enc, ids: ids2, filas: filas2 });
    // Si ya cambió mucho desde la foto, se toma una nueva (la próxima vez que se encienda lee menos).
    if (desdeFoto !== undefined && cambios.length + borr.length >= FOTO_RENOVAR) {
      const rs = await q(`select * from ${qt(hoja)} order by _fila`);
      await this._guardarFoto(q, hoja, meta.version, m.enc, rs);
    }
  }

  /** Foto de una tabla: filas tal como vienen de Postgres, en JSON, alineadas a los encabezados. */
  async _leerFoto(q, hoja, enc, fila) {
    if (this.sinFotos) return null;
    let r;
    try { r = await q(`select version, encabezados, datos from erp._instantaneas where hoja = $1`, [hoja]); }
    catch (e) { this.sinFotos = true; return null; } // base sin la tabla de fotos: se sigue como antes
    if (!r.length || r[0].encabezados.join('\u0001') !== enc.join('\u0001')) return null;
    const d = JSON.parse(r[0].datos);
    const cols = enc.map(c => c.toLowerCase());
    this.stats.fotos = (this.stats.fotos || 0) + 1;
    this.stats.filasLeidas += d.filas.length;
    return { version: Number(r[0].version), enc: enc.slice(), ids: d.ids, filas: d.filas.map(f => { const o = {}; cols.forEach((c, i) => { o[c] = f[i]; }); return fila(o); }) };
  }

  async _guardarFoto(q, hoja, version, enc, rs) {
    if (this.sinFotos) return;
    const cols = enc.map(c => c.toLowerCase());
    const datos = JSON.stringify({ ids: rs.map(r => Number(r._fila)), filas: rs.map(r => cols.map(c => (r[c] === undefined ? null : r[c]))) });
    try {
      await q(`insert into erp._instantaneas (hoja, version, encabezados, datos) values ($1, $2, $3::text[], $4)
        on conflict (hoja) do update set version = excluded.version, encabezados = excluded.encabezados, datos = excluded.datos
        where erp._instantaneas.version < excluded.version`, [hoja, String(version), arr(enc), datos]);
    } catch (e) { this.sinFotos = true; }
  }

  /** Guarda en Postgres todo lo que la ejecución cambió (dentro de una transacción con candado). */
  async _guardar(q, ctx, _bloqueado) {
    const nv = Number((await q(`select nextval('erp._version_seq') as v`))[0].v);
    const libro = ctx.libro;
    for (const n of libro.borradas) {
      if (!ctx.versiones.has(n)) continue;
      await q(`drop table if exists ${qt(n)}`);
      await q(`delete from erp._tablas where hoja = $1`, [n]);
      await q(`delete from erp._borrados where hoja = $1`, [n]);
      if (!this.sinFotos) await q(`delete from erp._instantaneas where hoja = $1`, [n]).catch(() => {});
      this.memoria.delete(n);
    }
    for (const [n, h] of libro.hojas) {
      if (!h.cargada || (!h.tocadas.size && !h.nueva)) continue;
      const enc = (h.v[0] || []).map(String);
      while (enc.length && !enc[enc.length - 1]) enc.pop();
      if (!enc.length) continue;
      if (h.nueva || !ctx.versiones.has(n)) {
        const cols = enc.map(c => `${qi(c)} ${{ texto: 'text', dyn: 'text', num: 'numeric', fecha: 'timestamptz', bool: 'boolean' }[tipoDe(this.tipos, n, c)]}`);
        await q(`create table if not exists ${qt(n)} (_fila bigserial primary key, _v bigint not null default 0, ${cols.join(', ')})`);
        await q(`create index if not exists ${qi(n.toLowerCase() + '__v')} on ${qt(n)} (_v)`);
        await q(`alter table ${qt(n)} enable row level security`);
        await q(`revoke all on ${qt(n)} from anon, authenticated`);
        await q(`insert into erp._tablas (hoja, encabezados, version) values ($1, $2::text[], $3) on conflict (hoja) do update set encabezados = excluded.encabezados`, [n, arr(enc), String(nv)]);
      } else {
        const antes = h.enc0;
        const nuevas = enc.filter(c => antes.indexOf(c) < 0);
        for (const c of nuevas) await q(`alter table ${qt(n)} add column if not exists ${qi(c)} ${{ texto: 'text', dyn: 'text', num: 'numeric', fecha: 'timestamptz', bool: 'boolean' }[tipoDe(this.tipos, n, c)]}`);
        if (nuevas.length || antes.length !== enc.length || antes.some((c, i) => c !== enc[i])) await q(`update erp._tablas set encabezados = $2::text[] where hoja = $1`, [n, arr(enc)]);
      }
      const tipos = enc.map(c => tipoDe(this.tipos, n, c));
      const valores = row => enc.map((c, j) => haciaPg((row || [])[j], tipos[j], n, c));
      const inserts = [], borrar = [];
      const idx = [...h.tocadas].filter(i => i > 0).sort((a, b) => a - b);
      for (const i of idx) {
        const row = h.v[i] || [];
        const lleno = row.some(x => !vacio(x));
        if (i - 1 < h.nBase) {
          const id = h.ids[i - 1], antes = h.snap.filas[i - 1];
          if (!lleno) { borrar.push(id); continue; }
          const cambio = enc.map((c, j) => j).filter(j => !igual(row[j], antes[h.enc0.indexOf(enc[j])]));
          if (!cambio.length) continue;
          const vs = valores(row);
          await q(`update ${qt(n)} set _v = $1, ${cambio.map((j, k) => `${qi(enc[j])} = $${k + 3}`).join(', ')} where _fila = $2`, [String(nv), String(id), ...cambio.map(j => vs[j])]);
        } else if (lleno) inserts.push(valores(row));
      }
      if (borrar.length) {
        await q(`delete from ${qt(n)} where _fila = any($1::bigint[])`, [arr(borrar)]);
        await q(`insert into erp._borrados (hoja, _fila, version) select $1, unnest($2::bigint[]), $3`, [n, arr(borrar), String(nv)]);
      }
      const porLote = Math.max(1, Math.floor(30000 / (enc.length + 1)));
      for (let k = 0; k < inserts.length; k += porLote) {
        const lote = inserts.slice(k, k + porLote), ps = [];
        const filas = lote.map(r => '(' + [String(nv)].concat(r).map(x => { ps.push(x); return '$' + ps.length; }).join(', ') + ')');
        await q(`insert into ${qt(n)} (_v, ${enc.map(qi).join(', ')}) values ${filas.join(', ')}`, ps);
      }
      await q(`update erp._tablas set version = $2 where hoja = $1`, [n, String(nv)]);
    }
    for (const k of ctx.propsCambio) {
      if (ctx.props.has(k)) await q(`insert into erp._props (k, v) values ($1, $2) on conflict (k) do update set v = excluded.v`, [k, ctx.props.get(k)]);
      else await q(`delete from erp._props where k = $1`, [k]);
    }
    for (const k of ctx.cacheCambio) {
      const c = ctx.cache.get(k);
      if (c) await q(`insert into erp._cache (k, v, hasta) values ($1, $2, to_timestamp($3::double precision / 1000)) on conflict (k) do update set v = excluded.v, hasta = excluded.hasta`, [k, c.v, String(c.hasta)]);
      else await q(`delete from erp._cache where k = $1`, [k]);
    }
    if (ctx.cacheCambio.size) await q(`delete from erp._cache where hasta < now()`);
  }
}
