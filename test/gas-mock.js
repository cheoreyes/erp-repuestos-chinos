/* Simulador mínimo de Google Apps Script (Sheets, Cache, Properties, Lock, Utilities) para pruebas locales.
   Funciona en Node y en el navegador. No es parte del sistema que se despliega. */
(function (G) {
  'use strict';
  const NUMERICO = /^-?\d+(\.\d+)?$/;

  function hashSimple(s) { // determinista, sin dependencias (solo para pruebas)
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return [h1, h2].map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }

  class Sheet {
    constructor(name, ss) { this.name = name; this.ss = ss; this.v = []; this.fmt = []; this.maxR = 1000; this.maxC = 26; }
    getName() { return this.name; }
    getLastRow() { for (let r = this.v.length - 1; r >= 0; r--) if ((this.v[r] || []).some(x => x !== '' && x !== undefined && x !== null)) return r + 1; return 0; }
    getLastColumn() { let m = 0; this.v.forEach(row => { for (let c = (row || []).length - 1; c >= 0; c--) if (row[c] !== '' && row[c] !== undefined) { m = Math.max(m, c + 1); break; } }); return m; }
    getMaxRows() { return Math.max(this.maxR, this.v.length); }
    getMaxColumns() { return this.maxC; }
    insertRowsAfter(r, n) { this.maxR = this.getMaxRows() + n; }
    insertColumnsAfter(c, n) { this.maxC += n; }
    setFrozenRows() {}
    getDataRange() { return this.getRange(1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
    getRange(r, c, nr, nc) {
      nr = nr || 1; nc = nc || 1;
      if (r < 1 || c < 1 || r + nr - 1 > this.getMaxRows() || c + nc - 1 > this.maxC) throw new Error(`Rango fuera de la hoja ${this.name}: ${r},${c},${nr},${nc}`);
      return new Range(this, r, c, nr, nc);
    }
    createTextFinder(t) { return new Finder(this, 1, 1, this.getLastRow(), this.getLastColumn(), t); }
    cell(r, c) { const row = this.v[r - 1]; return row && row[c - 1] !== undefined ? row[c - 1] : ''; }
    put(r, c, x) {
      while (this.v.length < r) this.v.push([]);
      const row = this.v[r - 1]; while (row.length < c) row.push('');
      const texto = (this.fmt[r - 1] || [])[c - 1] === '@';
      if (x instanceof Date) row[c - 1] = new Date(x.getTime());
      else if (typeof x === 'string' && !texto && NUMERICO.test(x.trim())) row[c - 1] = Number(x.trim());
      else if (typeof x === 'string' && !texto && (x === 'TRUE' || x === 'FALSE')) row[c - 1] = x === 'TRUE';
      else row[c - 1] = (texto && typeof x === 'number') ? String(x) : x;
    }
  }
  class Range {
    constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
    getRow() { return this.r; }
    getValues() { const o = []; for (let i = 0; i < this.nr; i++) { const f = []; for (let j = 0; j < this.nc; j++) { const x = this.sh.cell(this.r + i, this.c + j); f.push(x instanceof Date ? new Date(x) : x); } o.push(f); } return o; }
    getValue() { return this.getValues()[0][0]; }
    setValues(m) {
      if (m.length !== this.nr || m.some(f => f.length !== this.nc)) throw new Error('Dimensiones incorrectas en setValues');
      m.forEach((f, i) => f.forEach((x, j) => this.sh.put(this.r + i, this.c + j, x))); return this;
    }
    setValue(x) { this.sh.put(this.r, this.c, x); return this; }
    setNumberFormat(f) {
      for (let i = 0; i < this.nr; i++) { const k = this.r + i - 1; while (this.sh.fmt.length <= k) this.sh.fmt.push([]); for (let j = 0; j < this.nc; j++) this.sh.fmt[k][this.c + j - 1] = f; }
      return this;
    }
    setFontWeight() { return this; } setBackground() { return this; } setFontColor() { return this; }
    clearContent() { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) { const row = this.sh.v[this.r + i - 1]; if (row) row[this.c + j - 1] = ''; } return this; }
    createTextFinder(t) { return new Finder(this.sh, this.r, this.c, this.nr, this.nc, t); }
  }
  class Finder {
    constructor(sh, r, c, nr, nc, t) { Object.assign(this, { sh, r, c, nr, nc, t: String(t), entera: false, pos: 0 }); }
    matchEntireCell(b) { this.entera = b; return this; }
    findAll() {
      const res = [];
      for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) {
        const x = String(this.sh.cell(this.r + i, this.c + j));
        if (this.entera ? x.toLowerCase() === this.t.toLowerCase() : x.toLowerCase().includes(this.t.toLowerCase())) res.push(new Range(this.sh, this.r + i, this.c + j, 1, 1));
      }
      return res;
    }
    findNext() { const a = this.findAll(); return a[this.pos++] || null; }
  }
  class Spreadsheet {
    constructor(id) { this.id = id; this.sheets = [new Sheet('Hoja 1', this)]; }
    getId() { return this.id; }
    getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; }
    insertSheet(n) { const s = new Sheet(n, this); this.sheets.push(s); return s; }
    getSheets() { return this.sheets.slice(); }
    deleteSheet(s) { this.sheets = this.sheets.filter(x => x !== s); }
    getName() { return this.nombre || this.id; }
    getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id + '/edit'; }
    copy(nombre) {
      const c = new Spreadsheet('COPIA_' + Object.keys(libros).length); c.nombre = nombre;
      c.sheets = this.sheets.map(o => { const s = new Sheet(o.name, c); s.v = o.v.map(r => r.slice()); s.fmt = o.fmt.map(r => r.slice()); s.maxR = o.maxR; s.maxC = o.maxC; return s; });
      libros[c.id] = c; return c;
    }
  }

  const libros = {};
  const principal = new Spreadsheet('LIBRO_PRUEBA');
  libros[principal.id] = principal;
  const props = {};
  const cache = {};

  G.SpreadsheetApp = {
    getActiveSpreadsheet: () => principal,
    openById: id => { if (!libros[id]) throw new Error('No existe el libro ' + id); return libros[id]; },
    _registrar: ss => { libros[ss.id] = ss; },
    _nuevo: id => { const s = new Spreadsheet(id); s.sheets = []; libros[id] = s; return s; },
    _principal: principal,
  };
  G.PropertiesService = { getScriptProperties: () => ({ getProperty: k => props[k] === undefined ? null : props[k], getProperties: () => Object.assign({}, props), setProperty: (k, v) => { props[k] = String(v); } }) };
  G.CacheService = { getScriptCache: () => ({
    get: k => (cache[k] && cache[k].hasta > Date.now()) ? cache[k].v : null,
    put: (k, v, s) => { if (String(v).length > 100000) throw new Error('Valor de caché demasiado grande: ' + k); cache[k] = { v: String(v), hasta: Date.now() + (s || 600) * 1000 }; },
    remove: k => { delete cache[k]; }, removeAll: ks => ks.forEach(k => delete cache[k]),
  }) };
  G.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) };
  G.Utilities = {
    DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
    computeDigest: (alg, s) => hashSimple(s),
    base64Encode: x => String(x),
    getUuid: () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }),
    formatDate: (d, tz, f) => { const p = n => String(n).padStart(2, '0'); const m = { yyyy: d.getFullYear(), MM: p(d.getMonth() + 1), dd: p(d.getDate()), HH: p(d.getHours()), mm: p(d.getMinutes()), ss: p(d.getSeconds()) }; return String(f || 'dd/MM/yyyy HH:mm').replace(/yyyy|MM|dd|HH|mm|ss/g, k => m[k]); },
  };
  G.Session = { getScriptTimeZone: () => 'America/Caracas' };
  // v3.7: Drive simulado para los PDF de WhatsApp.
  G.Utilities.newBlob = (datos, tipo, nombre) => ({ datos, tipo, nombre, getAs: t => { const b = { datos, tipo: t, nombre, setName: n => { b.nombre = n; return b; } }; return b; } });
  const drive = G.__drive = { carpetas: {}, archivos: {}, n: 0 };
  const carpeta = nombre => {
    const id = 'CARPETA' + (++drive.n), c = { id, nombre, papelera: false, getId: () => id, getName: () => nombre, getUrl: () => 'https://drive/' + id, isTrashed: () => c.papelera,
      createFile: blob => { const fid = 'F' + (++drive.n), f = { id: fid, blob, acceso: null, papelera: false, getId: () => fid,
        setSharing: (a, p) => { f.acceso = a + ':' + p; }, setTrashed: v => { f.papelera = !!v; } }; drive.archivos[fid] = f; return f; } };
    drive.carpetas[id] = c; return c;
  };
  G.DriveApp = { Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK' }, Permission: { VIEW: 'VIEW' },
    getFolderById: id => { if (!drive.carpetas[id]) throw new Error('No existe'); return drive.carpetas[id]; },
    getFoldersByName: n => { const l = Object.values(drive.carpetas).filter(c => c.nombre === n); let i = 0; return { hasNext: () => i < l.length, next: () => l[i++] }; },
    createFolder: carpeta,
    getFileById: id => { if (!drive.archivos[id]) throw new Error('No existe'); return drive.archivos[id]; } };
  // v3.10: lector de Google simulado (Drive convierte la foto o el PDF en documento; el texto es el contenido del archivo).
  G.Utilities.base64Decode = x => String(x);
  const docs = drive.docs = {};
  G.Drive = { Files: {
    create: (meta, blob) => { const id = 'DOC' + (++drive.n); docs[id] = { nombre: meta.name, texto: String(blob.datos), borrado: false }; return { id }; },
    remove: id => { if (!docs[id]) throw new Error('No existe'); docs[id].borrado = true; } } };
  G.DocumentApp = { openById: id => ({ getBody: () => ({ getText: () => docs[id].texto }) }) };
  const triggers = [];
  G.ScriptApp = { getProjectTriggers: () => triggers, newTrigger: fn => { const b = { timeBased: () => b, everyDays: () => b, atHour: () => b, create: () => { triggers.push({ getHandlerFunction: () => fn }); } }; return b; } };
  G.UrlFetchApp = { fetch: () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify({ promedio: 285.43 }) }) };
  G.HtmlService = { createTemplateFromFile: () => ({ evaluate: () => ({}) }), createHtmlOutputFromFile: () => ({ getContent: () => '' }), XFrameOptionsMode: {} };
  G._gasMock = { props, cache, libros, Spreadsheet };

  /* Volcado y carga del estado (para pasar datos de Node al navegador). */
  G._gasMock.volcar = () => ({ props, sheets: principal.sheets.map(s => ({ n: s.name, v: s.v, f: s.fmt, mr: s.maxR, mc: s.maxC })) });
  G._gasMock.cargar = est => {
    Object.assign(props, est.props);
    principal.sheets = est.sheets.map(o => { const s = new Sheet(o.n, principal); s.v = o.v.map(r => r.map(x => (typeof x === 'string' && /^\d{4}-\d\d-\d\dT/.test(x)) ? new Date(x) : x)); s.fmt = o.f; s.maxR = o.mr; s.maxC = o.mc; return s; });
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
