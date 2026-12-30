/**
 * ERP Repuestos Chinos — Núcleo: web app, acceso a datos, sesión, permisos, auditoría y tasa.
 */

const APP_VERSION = '0.2.0';

function doGet() {
  return HtmlService.createTemplateFromFile('Index').evaluate()
    .setTitle('ERP Repuestos Chinos')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

function include(archivo) {
  return HtmlService.createHtmlOutputFromFile(archivo).getContent();
}

/* ───────────────────────── Acceso a datos ───────────────────────── */

function ss_() {
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

function hoja_(nombre) {
  const sh = ss_().getSheetByName(nombre);
  if (!sh) throw new Error('Falta la hoja ' + nombre + '. Ejecuta instalar() en el editor de Apps Script.');
  return sh;
}

function encabezados_(sh) {
  return sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
}

/** Devuelve la tabla como arreglo de objetos {ENCABEZADO: valor, _fila: n}. */
function objetos_(nombre) {
  const sh = hoja_(nombre);
  const v = sh.getDataRange().getValues();
  const h = v.shift().map(String);
  return v.map(function (r, i) {
    const o = { _fila: i + 2 };
    h.forEach(function (k, j) { o[k] = r[j]; });
    return o;
  });
}

/** Agrega filas (objetos) al final respetando el orden de encabezados. */
function agregar_(nombre, objs) {
  if (!objs || !objs.length) return;
  const sh = hoja_(nombre);
  const h = encabezados_(sh);
  const filas = objs.map(function (o) { return h.map(function (k) { return o[k] === undefined || o[k] === null ? '' : o[k]; }); });
  const desde = sh.getLastRow() + 1;
  const faltan = desde + filas.length - 1 - sh.getMaxRows();
  if (faltan > 0) sh.insertRowsAfter(sh.getMaxRows(), faltan);
  // Los códigos se guardan como texto para no perder ceros ni espacios.
  (COLUMNAS_TEXTO[nombre] || []).forEach(function (c) {
    const i = h.indexOf(c);
    if (i >= 0) sh.getRange(desde, i + 1, filas.length, 1).setNumberFormat('@');
  });
  sh.getRange(desde, 1, filas.length, h.length).setValues(filas);
}

/** Actualiza columnas de una fila existente. cambios = {ENCABEZADO: valor}. */
function actualizarFila_(nombre, fila, cambios) {
  const sh = hoja_(nombre);
  const h = encabezados_(sh);
  Object.keys(cambios).forEach(function (k) {
    const c = h.indexOf(k);
    if (c < 0) throw new Error('Columna ' + k + ' no existe en ' + nombre);
    sh.getRange(fila, c + 1).setValue(cambios[k]);
  });
}

/** Correlativo persistente (usar siempre dentro de conLock_). */
function siguiente_(clave) {
  const p = PropertiesService.getScriptProperties();
  const n = Number(p.getProperty('SEQ_' + clave) || 0) + 1;
  p.setProperty('SEQ_' + clave, String(n));
  return n;
}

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
function redondear_(n, d) { const f = Math.pow(10, d === undefined ? 2 : d); return Math.round(n * f) / f; }

function fechaTxt_(d) {
  if (!(d instanceof Date)) return txt_(d);
  return Utilities.formatDate(d, Session.getScriptTimeZone() || 'America/Caracas', 'dd/MM/yyyy HH:mm');
}

function config_(clave, porDefecto) {
  const c = CacheService.getScriptCache();
  let mapa = c.get('CONFIG');
  if (mapa) mapa = JSON.parse(mapa);
  else {
    mapa = {};
    objetos_('CONFIG').forEach(function (r) { mapa[txt_(r.CLAVE)] = txt_(r.VALOR); });
    c.put('CONFIG', JSON.stringify(mapa), 600);
  }
  return mapa[clave] !== undefined && mapa[clave] !== '' ? mapa[clave] : porDefecto;
}

function limpiarCaches_() {
  CacheService.getScriptCache().removeAll(['CONFIG', 'ROLES', 'SEDES', 'METODOS']);
}

/* ───────────────────────── Sesión y permisos ───────────────────────── */

function hashClave_(usuario, clave) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    String(usuario).toLowerCase() + '|' + String(clave), Utilities.Charset.UTF_8);
  return Utilities.base64Encode(bytes);
}

function roles_() {
  const c = CacheService.getScriptCache();
  const r = c.get('ROLES');
  if (r) return JSON.parse(r);
  const mapa = {};
  objetos_('ROLES').forEach(function (x) {
    mapa[txt_(x.ROL)] = txt_(x.PERMISOS).split(',').map(function (p) { return p.trim(); }).filter(String);
  });
  c.put('ROLES', JSON.stringify(mapa), 600);
  return mapa;
}

function sedes_() {
  const c = CacheService.getScriptCache();
  const r = c.get('SEDES');
  if (r) return JSON.parse(r);
  const lista = objetos_('SEDES').map(function (s) {
    return { codigo: txt_(s.CODIGO), nombre: txt_(s.NOMBRE), razon: txt_(s.RAZON_SOCIAL), rif: txt_(s.RIF), activa: bool_(s.ACTIVA), orden: num_(s.ORDEN) };
  }).sort(function (a, b) { return a.orden - b.orden; });
  c.put('SEDES', JSON.stringify(lista), 600);
  return lista;
}

function login(usuario, clave) {
  usuario = txt_(usuario).toLowerCase();
  const u = objetos_('USUARIOS').find(function (x) { return txt_(x.USUARIO).toLowerCase() === usuario; });
  if (!u || !bool_(u.ACTIVO) || u.CLAVE_HASH !== hashClave_(usuario, clave)) {
    auditar_({ usuario: usuario || '?', sede: '' }, 'SESION', 'LOGIN_FALLIDO', '', '');
    throw new Error('Usuario o clave incorrectos.');
  }
  const sedesUsuario = txt_(u.SEDES) === '*' || !txt_(u.SEDES)
    ? ['*'] : txt_(u.SEDES).split(',').map(function (s) { return s.trim(); });
  const ses = {
    usuario: txt_(u.USUARIO).toLowerCase(),
    nombre: txt_(u.NOMBRE),
    rol: txt_(u.ROL),
    sedes: sedesUsuario,
    verOtras: bool_(u.VER_OTRAS_SEDES) || sedesUsuario[0] === '*',
    permisos: roles_()[txt_(u.ROL)] || [],
    debeCambiar: bool_(u.DEBE_CAMBIAR),
  };
  const token = Utilities.getUuid();
  CacheService.getScriptCache().put('ses_' + token, JSON.stringify(ses), 21600);
  actualizarFila_('USUARIOS', u._fila, { ULTIMO_ACCESO: new Date() });
  auditar_(ses, 'SESION', 'LOGIN', '', '');
  return { token: token, sesion: ses, inicial: datosIniciales_(ses) };
}

function logout(token) {
  CacheService.getScriptCache().remove('ses_' + token);
  return true;
}

function sesion_(token) {
  const s = token && CacheService.getScriptCache().get('ses_' + token);
  if (!s) throw new Error('SESION_EXPIRADA');
  CacheService.getScriptCache().put('ses_' + token, s, 21600); // renueva
  return JSON.parse(s);
}

function puede_(ses, permiso) {
  return ses.permisos.indexOf('*') >= 0 || ses.permisos.indexOf(permiso) >= 0;
}

function exigir_(ses, permiso) {
  if (!puede_(ses, permiso)) throw new Error('No tienes permiso para esta acción (' + (PERMISOS_DISPONIBLES[permiso] || permiso) + ').');
}

function tieneSede_(ses, sede) { return ses.sedes[0] === '*' || ses.sedes.indexOf(sede) >= 0; }

function exigirSede_(ses, sede) {
  if (!tieneSede_(ses, sede)) throw new Error('No tienes acceso a la sede ' + sede + '.');
}

function cambiarClave(token, actual, nueva) {
  const ses = sesion_(token);
  if (!nueva || String(nueva).length < 6) throw new Error('La clave nueva debe tener al menos 6 caracteres.');
  const u = objetos_('USUARIOS').find(function (x) { return txt_(x.USUARIO).toLowerCase() === ses.usuario; });
  if (!u || u.CLAVE_HASH !== hashClave_(ses.usuario, actual)) throw new Error('La clave actual no es correcta.');
  actualizarFila_('USUARIOS', u._fila, { CLAVE_HASH: hashClave_(ses.usuario, nueva), DEBE_CAMBIAR: false });
  ses.debeCambiar = false;
  CacheService.getScriptCache().put('ses_' + token, JSON.stringify(ses), 21600);
  auditar_(ses, 'SESION', 'CAMBIO_CLAVE', ses.usuario, '');
  return true;
}

function datosIniciales_(ses) {
  return {
    version: APP_VERSION,
    empresa: config_('EMPRESA_NOMBRE', 'Repuestos Chinos'),
    sedes: sedes_().filter(function (s) { return s.activa; }),
    tasa: tasaActual_(),
    modalidades: config_('MODALIDADES_PRECIO', 'NORMAL,USDT,DOLAR').split(','),
    motivos: objetos_('MOTIVOS_AJUSTE').map(function (m) { return { motivo: txt_(m.MOTIVO), tipo: txt_(m.TIPO) }; }),
    permisosDisponibles: PERMISOS_DISPONIBLES,
    metodos: metodosPago_(),
    descuentoMax: num_(config_('DESCUENTO_MAX_PCT', '10')),
    diasCredito: num_(config_('DIAS_CREDITO', '15')),
    diasCreditoProveedor: num_(config_('DIAS_CREDITO_PROVEEDOR', '30')),
    notaPie: config_('NOTA_PIE', ''),
  };
}

function refrescarInicial(token) { return datosIniciales_(sesion_(token)); }

/* ───────────────────────── Auditoría ───────────────────────── */

function auditar_(ses, modulo, accion, referencia, detalle) {
  try {
    agregar_('AUDITORIA', [{
      FECHA: new Date(), USUARIO: ses.usuario, SEDE: ses.sede || '', MODULO: modulo, ACCION: accion,
      REFERENCIA: referencia || '', DETALLE: typeof detalle === 'string' ? detalle : JSON.stringify(detalle || ''),
    }]);
  } catch (e) { console.error('auditoría', e); }
}

function listarAuditoria(token, filtro) {
  const ses = sesion_(token);
  exigir_(ses, 'auditoria');
  filtro = filtro || {};
  const sh = hoja_('AUDITORIA');
  const total = sh.getLastRow() - 1;
  if (total < 1) return [];
  const n = Math.min(total, 3000);
  const h = encabezados_(sh);
  const filas = sh.getRange(sh.getLastRow() - n + 1, 1, n, h.length).getValues().reverse();
  return filas.map(function (r) { const o = {}; h.forEach(function (k, i) { o[k] = r[i] instanceof Date ? fechaTxt_(r[i]) : r[i]; }); return o; })
    .filter(function (o) {
      if (filtro.modulo && o.MODULO !== filtro.modulo) return false;
      if (filtro.usuario && String(o.USUARIO).indexOf(filtro.usuario) < 0) return false;
      if (ses.sedes[0] !== '*' && o.SEDE && ses.sedes.indexOf(o.SEDE) < 0) return false;
      return true;
    }).slice(0, 500);
}

/* ───────────────────────── Tasa de cambio (BCV automática + ajuste manual) ───────────────────────── */

function tasaActual_() {
  const sh = hoja_('TASAS');
  if (sh.getLastRow() < 2) return { bcv: 0, usada: 0, fecha: '', fuente: 'SIN TASA' };
  const r = sh.getRange(sh.getLastRow(), 1, 1, 5).getValues()[0];
  return { fecha: fechaTxt_(r[0]), bcv: num_(r[1]), usada: num_(r[2]), fuente: txt_(r[3]), usuario: txt_(r[4]) };
}

function obtenerTasaBCV_() {
  const url = config_('TASA_API_URL', '');
  if (!url) throw new Error('No hay URL configurada para la tasa (CONFIG → TASA_API_URL).');
  const resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (resp.getResponseCode() !== 200) throw new Error('El servicio de tasa respondió ' + resp.getResponseCode());
  const j = JSON.parse(resp.getContentText());
  const valor = num_(j.promedio || j.price || j.valor || (j.monitors && j.monitors.bcv && j.monitors.bcv.price));
  if (!valor) throw new Error('No se pudo leer la tasa en la respuesta del servicio.');
  return valor;
}

/** Disparador diario. */
function actualizarTasaDiaria() {
  const bcv = obtenerTasaBCV_();
  agregar_('TASAS', [{ FECHA: new Date(), TASA_BCV: bcv, TASA_USADA: bcv, FUENTE: 'BCV AUTOMATICA', USUARIO: 'sistema' }]);
  return bcv;
}

function actualizarTasa(token, tasaManual) {
  const ses = sesion_(token);
  exigir_(ses, 'tasa_editar');
  let bcv = tasaActual_().bcv;
  if (tasaManual === undefined || tasaManual === null || tasaManual === '') {
    bcv = obtenerTasaBCV_();
    agregar_('TASAS', [{ FECHA: new Date(), TASA_BCV: bcv, TASA_USADA: bcv, FUENTE: 'BCV AUTOMATICA', USUARIO: ses.usuario }]);
  } else {
    const t = num_(tasaManual);
    if (t <= 0) throw new Error('La tasa debe ser mayor a cero.');
    agregar_('TASAS', [{ FECHA: new Date(), TASA_BCV: bcv, TASA_USADA: t, FUENTE: 'AJUSTE MANUAL', USUARIO: ses.usuario }]);
  }
  const nueva = tasaActual_();
  auditar_(ses, 'TASA', 'ACTUALIZAR', '', nueva);
  return nueva;
}
