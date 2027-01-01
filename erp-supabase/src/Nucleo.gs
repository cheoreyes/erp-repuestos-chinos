/**
 * ERP Repuestos Chinos v2 — Núcleo: web app, configuración, sesión, permisos, auditoría y tasa.
 */

const APP_VERSION = '3.7.0-asistente';

function doGet() {
  return HtmlService.createTemplateFromFile('Index').evaluate()
    .setTitle('ERP Repuestos Chinos')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

function include(archivo) {
  return HtmlService.createHtmlOutputFromFile(archivo).getContent();
}

/* ───────────────────────── Configuración y cachés ───────────────────────── */

function config_(clave, porDefecto) {
  const c = CacheService.getScriptCache();
  let mapa = c.get('CONFIG');
  if (mapa) mapa = JSON.parse(mapa);
  else {
    mapa = {};
    Repo.filas('CONFIG').forEach(function (r) { mapa[txt_(r.CLAVE)] = txt_(r.VALOR); });
    c.put('CONFIG', JSON.stringify(mapa), 600);
  }
  return mapa[clave] !== undefined && mapa[clave] !== '' ? mapa[clave] : porDefecto;
}

function limpiarCaches_() {
  CacheService.getScriptCache().removeAll(['CONFIG', 'ROLES', 'TOPES', 'SEDES', 'PROVEEDORES', 'METODOS']);
}

function roles_() {
  const c = CacheService.getScriptCache();
  const r = c.get('ROLES');
  if (r) return JSON.parse(r);
  const mapa = {};
  Repo.filas('ROLES').forEach(function (x) {
    mapa[txt_(x.ROL)] = txt_(x.PERMISOS).split(',').map(function (p) { return p.trim(); }).filter(String);
  });
  c.put('ROLES', JSON.stringify(mapa), 600);
  return mapa;
}

function sedes_() {
  const c = CacheService.getScriptCache();
  const r = c.get('SEDES');
  if (r) return JSON.parse(r);
  const lista = Repo.filas('SEDES').map(function (s) {
    return { codigo: txt_(s.CODIGO), nombre: txt_(s.NOMBRE), razon: txt_(s.RAZON_SOCIAL), rif: txt_(s.RIF), direccion: txt_(s.DIRECCION), activa: bool_(s.ACTIVA), orden: num_(s.ORDEN), zona: txt_(s.ZONA) || txt_(s.CODIGO), pctGastos: s.PCT_GASTOS === '' || s.PCT_GASTOS === undefined ? 100 : num_(s.PCT_GASTOS) };
  }).sort(function (a, b) { return a.orden - b.orden; });
  c.put('SEDES', JSON.stringify(lista), 600);
  return lista;
}
/** Descuento máximo (%) que un rol puede dar sin autorización. ADMIN: 100. */
function topeDescuento_(rol) {
  const c = CacheService.getScriptCache();
  let m = c.get('TOPES');
  if (m) m = JSON.parse(m);
  else {
    m = {};
    Repo.filas('ROLES').forEach(function (x) { m[txt_(x.ROL)] = txt_(x.PERMISOS) === '*' ? 100 : num_(x.TOPE_DESCUENTO); });
    c.put('TOPES', JSON.stringify(m), 600);
  }
  // v3.7: con varios roles vale el tope más alto.
  return rolesLista_(rol).reduce(function (t, r) { return Math.max(t, m[r] === undefined ? 0 : m[r]); }, 0);
}

/** v3.7 Entrega 8: un usuario puede tener varios roles (ROL = "VENDEDOR,ASISTENTE"); sus permisos se suman. */
function rolesLista_(rol) { return txt_(rol).split(',').map(function (r) { return r.trim().toUpperCase(); }).filter(String); }
function permisosRoles_(rol) {
  const m = roles_(), l = [];
  rolesLista_(rol).forEach(function (r) { (m[r] || []).forEach(function (p) { if (l.indexOf(p) < 0) l.push(p); }); });
  return l;
}

/**
 * Solo lectura (rol Auditor): ve todo, pero no registra, modifica ni anula nada. sesion_() fija la marca en cada llamada y
 * Repo rechaza cualquier escritura mientras esté activa. comoSistema_ deja pasar escrituras internas del sistema (no del usuario).
 */
var SOLO_LECTURA_ = false;
function soloLectura_(ses) { return !!ses && (ses.permisos || []).indexOf('solo_lectura') >= 0; }
function exigirEscritura_() {
  if (SOLO_LECTURA_) throw new Error('Tu usuario es de solo lectura (Auditor): puedes ver todo, pero no registrar, modificar ni anular.');
}
function comoSistema_(fn) { const p = SOLO_LECTURA_; SOLO_LECTURA_ = false; try { return fn(); } finally { SOLO_LECTURA_ = p; } }

/* ───────────────────────── Sesión y permisos ───────────────────────── */

function hashClave_(usuario, clave) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    String(usuario).toLowerCase() + '|' + String(clave), Utilities.Charset.UTF_8);
  return Utilities.base64Encode(bytes);
}

function usuarioFila_(usuario) {
  usuario = txt_(usuario).toLowerCase();
  return Repo.filas('USUARIOS').find(function (x) { return txt_(x.USUARIO).toLowerCase() === usuario; }) || null;
}

function login(usuario, clave) {
  SOLO_LECTURA_ = false;
  asegurarRoles38_();
  asegurarColoresProveedores17_();
  usuario = txt_(usuario).toLowerCase();
  const u = usuarioFila_(usuario);
  if (!u || !bool_(u.ACTIVO) || u.CLAVE_HASH !== hashClave_(usuario, clave)) {
    auditar_({ usuario: usuario || '?', sede: '' }, 'SESION', 'LOGIN_FALLIDO', '', '');
    throw new Error('Usuario o clave incorrectos.');
  }
  const sedesUsuario = txt_(u.SEDES) === '*' || !txt_(u.SEDES)
    ? ['*'] : txt_(u.SEDES).split(',').map(function (s) { return s.trim(); });
  const ses = {
    usuario: txt_(u.USUARIO).toUpperCase(),
    nombre: txt_(u.NOMBRE),
    rol: txt_(u.ROL),
    sedes: sedesUsuario,
    verOtras: bool_(u.VER_OTRAS_SEDES) || sedesUsuario[0] === '*',
    permisos: permisosUsuario_(u),
    vp: PropertiesService.getScriptProperties().getProperty('VERSION_PERMISOS') || '0',
    debeCambiar: bool_(u.DEBE_CAMBIAR),
  };
  const token = Utilities.getUuid();
  CacheService.getScriptCache().put('ses_' + token, JSON.stringify(ses), 21600);
  Repo.actualizar('USUARIOS', u._fila, { ULTIMO_ACCESO: new Date() });
  auditar_(ses, 'SESION', 'LOGIN', '', '');
  SOLO_LECTURA_ = soloLectura_(ses);
  return { token: token, sesion: ses, inicial: datosIniciales_(ses) };
}

/**
 * Permisos del rol con los ajustes del usuario: CREA_PRODUCTOS y MODIFICA_PRODUCTOS (SI / NO / vacío = según el rol).
 * Modificar productos incluye crearlos, salvo que el usuario tenga «Crea productos: No». El administrador lo puede todo.
 */
function permisosUsuario_(u) {
  const lista = permisosRoles_(u.ROL);
  if (lista.indexOf('*') >= 0) return lista;
  const quitar = function (p) { const i = lista.indexOf(p); if (i >= 0) lista.splice(i, 1); };
  const poner = function (p) { if (lista.indexOf(p) < 0) lista.push(p); };
  const crea = txt_(u.CREA_PRODUCTOS).toUpperCase(), modifica = txt_(u.MODIFICA_PRODUCTOS).toUpperCase();
  if (modifica === 'SI') poner('articulo_editar');
  if (modifica === 'NO') quitar('articulo_editar');
  if (crea === 'SI' || (crea !== 'NO' && lista.indexOf('articulo_editar') >= 0)) poner('articulo_crear');
  if (crea === 'NO') quitar('articulo_crear');
  return lista;
}

function logout(token) {
  CacheService.getScriptCache().remove('ses_' + token);
  return true;
}

function sesion_(token) {
  const s = token && CacheService.getScriptCache().get('ses_' + token);
  if (!s) throw new Error('SESION_EXPIRADA');
  const ses = JSON.parse(s);
  // Si cambió un rol o un usuario, se recalculan los permisos sin pedir que vuelva a entrar.
  const vp = PropertiesService.getScriptProperties().getProperty('VERSION_PERMISOS') || '0';
  if (ses.vp !== vp) {
    const u = usuarioFila_(String(ses.usuario).toLowerCase());
    if (!u || !bool_(u.ACTIVO)) { CacheService.getScriptCache().remove('ses_' + token); throw new Error('SESION_EXPIRADA'); }
    ses.permisos = permisosUsuario_(u); ses.rol = txt_(u.ROL); ses.vp = vp;
  }
  CacheService.getScriptCache().put('ses_' + token, JSON.stringify(ses), 21600); // renueva
  SOLO_LECTURA_ = soloLectura_(ses);
  return ses;
}

/** Cambió un rol o un usuario: las sesiones abiertas recalculan sus permisos en su próxima llamada. */
function tocarPermisos_() { PropertiesService.getScriptProperties().setProperty('VERSION_PERMISOS', String(Date.now())); }

/** Permisos vigentes de la sesión (la pantalla los consulta para mostrar u ocultar lo que corresponde). */
function misPermisos(token) { const ses = sesion_(token); return { permisos: ses.permisos, rol: ses.rol }; }

function esAdmin_(ses) { return ses.permisos.indexOf('*') >= 0; }
function mismoUsuario_(a, b) { return txt_(a).toUpperCase() === txt_(b).toUpperCase(); }

function puede_(ses, permiso) {
  return ses.permisos.indexOf('*') >= 0 || ses.permisos.indexOf(permiso) >= 0;
}

function exigir_(ses, permiso) {
  if (!puede_(ses, permiso)) throw new Error('No tienes permiso para esta acción (' + (PERMISOS_DISPONIBLES[permiso] || permiso) + ').');
}

/** Exige al menos uno de los permisos. */
function exigirAlguno_(ses, permisos) {
  if (!permisos.some(function (p) { return puede_(ses, p); })) exigir_(ses, permisos[0]);
}

function tieneSede_(ses, sede) { return ses.sedes[0] === '*' || ses.sedes.indexOf(sede) >= 0; }
function visibleSede_(ses, sede) { return ses.verOtras || tieneSede_(ses, sede); }

function exigirSede_(ses, sede) {
  if (!tieneSede_(ses, sede)) throw new Error('No tienes acceso a la tienda ' + sede + '.');
}

function cambiarClave(token, actual, nueva) {
  const ses = sesion_(token);
  if (!nueva || String(nueva).length < 6) throw new Error('La clave nueva debe tener al menos 6 caracteres.');
  const u = usuarioFila_(ses.usuario);
  if (!u || u.CLAVE_HASH !== hashClave_(ses.usuario, actual)) throw new Error('La clave actual no es correcta.');
  comoSistema_(function () { Repo.actualizar('USUARIOS', u._fila, { CLAVE_HASH: hashClave_(ses.usuario, nueva), DEBE_CAMBIAR: false }); });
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
    proveedores: proveedores_().map(function (p) { return { nombre: p.nombre, color: p.color, activo: p.activo }; }),
    motivos: Repo.filas('MOTIVOS_AJUSTE').map(function (m) { return { motivo: txt_(m.MOTIVO), tipo: txt_(m.TIPO), clase: txt_(m.CLASE) || 'AJUSTE' }; }),
    metodos: (asegurarMetodoRetencion_(), metodosPago_()),
    ivaVentaPct: ivaVentaPct_(),
    retencionPct: num_(config_('RETENCION_IVA_PCT', '75')) || 75,
    psnToleranciaPct: num_(config_('PSN_TOLERANCIA_PCT', '2')),
    ajusteCobroLibre: num_(config_('AJUSTE_COBRO_LIBRE_USD', '1')),
    stockNegativo: config_('PERMITIR_STOCK_NEGATIVO', 'NO') === 'SI',
    topeDescuento: topeDescuento_(ses.rol),
    diasCreditoCliente: num_(config_('DIAS_CREDITO_CLIENTE', '15')),
    puntosVenta: puntosVenta_().filter(function (p) { return p.activo; }),
    cuentasEmpresa: puede_(ses, 'venta_crear') ? cuentasBanco_().filter(function (c) { return c.activa; }).map(function (c) { return { id: c.id, nombre: c.nombre, moneda: c.moneda, zona: c.zona, tipo: c.tipo, recibe: c.recibe }; }) : [],
    cajas: puede_(ses, 'caja') ? cajasDelUsuario_(ses) : {},
    denominaciones: denominaciones_(),
    zelleCuentas: config_('ZELLE_CUENTAS', '').split(',').map(function (s) { return s.trim(); }).filter(String),
    permisosDisponibles: PERMISOS_DISPONIBLES,
    diasCreditoProveedor: num_(config_('DIAS_CREDITO_PROVEEDOR', '30')),
    ivaComprasPct: num_(config_('IVA_COMPRAS_PCT', '16')),
    ivaVentaPct: num_(config_('IVA_VENTA_PCT', '16')),
    fotos: fotosPorItem_(),
    impresion: impresion_(),
    redondeoEntero: config_('REDONDEO_ENTERO', 'NO') === 'SI',
    precioDefecto: ['P1', 'P2', 'AUTO'].indexOf(config_('PRECIO_DEFECTO', 'P2').toUpperCase()) >= 0 ? config_('PRECIO_DEFECTO', 'P2').toUpperCase() : 'P2',
  };
}

function refrescarInicial(token) { return datosIniciales_(sesion_(token)); }

/* ───────────────────────── Auditoría ───────────────────────── */

function auditar_(ses, modulo, accion, referencia, detalle) {
  try {
    comoSistema_(function () {
      Repo.insertar('AUDITORIA', [{
        FECHA: new Date(), USUARIO: ses.usuario, NOMBRE: ses.nombre || '', SEDE: ses.sede || '', MODULO: modulo, ACCION: accion,
        REFERENCIA: referencia || '', DETALLE: typeof detalle === 'string' ? detalle : JSON.stringify(detalle || ''),
      }]);
    });
  } catch (e) { console.error('auditoría', e); }
}

function listarAuditoria(token, filtro) {
  const ses = sesion_(token);
  exigir_(ses, 'auditoria');
  filtro = filtro || {};
  const sh = Repo.hoja('AUDITORIA');
  const total = sh.getLastRow() - 1;
  if (total < 1) return [];
  const n = Math.min(total, 3000);
  const h = Repo.encabezados('AUDITORIA');
  const filas = sh.getRange(sh.getLastRow() - n + 1, 1, n, h.length).getValues().reverse();
  return filas.map(function (r) { const o = {}; h.forEach(function (k, i) { o[k] = r[i] instanceof Date ? fechaTxt_(r[i]) : r[i]; }); return o; })
    .filter(function (o) {
      if (filtro.modulo && o.MODULO !== filtro.modulo) return false;
      if (filtro.usuario && (String(o.USUARIO) + ' ' + String(o.NOMBRE || '')).toUpperCase().indexOf(String(filtro.usuario).toUpperCase()) < 0) return false;
      if (ses.sedes[0] !== '*' && o.SEDE && ses.sedes.indexOf(o.SEDE) < 0) return false;
      return true;
    }).slice(0, 500);
}

/* ───────────────────────── Tasa de cambio (BCV automática + ajuste manual) ───────────────────────── */

function tasaActual_() {
  const sh = Repo.hoja('TASAS');
  const pct = num_(config_('IMPLICITA_PCT', '0'));
  let t;
  if (sh.getLastRow() < 2) t = { bcv: 0, usada: 0, implicita: 0, euro: 0, usdt: 0, fecha: '', fuente: 'SIN TASA', dia: '' };
  else {
    const r = sh.getRange(sh.getLastRow(), 1, 1, 8).getValues()[0];
    t = { fecha: fechaTxt_(r[0]), dia: diaISO_(r[0]), bcv: num_(r[1]), usada: num_(r[2]), fuente: txt_(r[3]), usuario: txt_(r[4]), implicita: num_(r[5]), euro: num_(r[6]), usdt: num_(r[7]) };
  }
  t.implicitaPct = pct;
  t.faltan = tasasFaltantes_(t);
  return t;
}

/** Tasas obligatorias (CONFIG → TASAS_OBLIGATORIAS) que todavía no se cargaron hoy. */
function tasasObligatorias_() {
  return config_('TASAS_OBLIGATORIAS', 'BCV,EURO,USDT').toUpperCase().split(',').map(function (s) { return s.trim(); })
    .filter(function (s) { return ['BCV', 'EURO', 'USDT'].indexOf(s) >= 0; });
}
function tasasFaltantes_(t) {
  const hoy = diaISO_(new Date());
  const confirmadas = PropertiesService.getScriptProperties().getProperty('TASAS_CONFIRMADAS') === hoy;
  return tasasObligatorias_().filter(function (k) {
    if (k === 'BCV') return !(t.usada > 0 && t.dia === hoy);
    return !(confirmadas && (k === 'EURO' ? t.euro : t.usdt) > 0);
  });
}

/**
 * Tasas para vender. bcv: la del día (con su ajuste manual). impl: la tasa implícita única de la empresa.
 * Precio 2 = Precio 1 × implícita ÷ BCV. Sin implícita cargada se usa el Precio 2 guardado en el artículo.
 */
function tasasVenta_() {
  const t = tasaActual_();
  return { bcv: num_(t.usada), impl: num_(t.implicita), usdt: num_(t.usdt) };
}

/** Precio 2 por unidad a partir del Precio 1 (de lista o modificado). it: fila del ítem, para el respaldo sin implícita. */
function precio2_(p1, it, t) {
  t = t || tasasVenta_();
  if (t.impl > 0 && t.bcv > 0) return redondear_(p1 * t.impl / t.bcv);
  const l1 = num_(it && it.PRECIO_1), l2 = num_(it && it.PRECIO_2);
  return redondear_(l1 > 0 && l2 > 0 ? p1 * l2 / l1 : p1);
}

/** Tasa a la que se convierten los Bs de una nota: a Precio 1 (divisas) la USDT del día (sin USDT cargada, la implícita); a Precio 2 la BCV. */
function tasaCobro_(tipoPrecio, t) {
  t = t || tasasVenta_();
  if (tipoPrecio !== 'P1') return t.bcv;
  return t.usdt > 0 ? t.usdt : t.impl > 0 ? t.impl : t.bcv;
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
  const ant = tasaActual_();
  Repo.insertar('TASAS', [{ FECHA: new Date(), TASA_BCV: bcv, TASA_USADA: bcv, FUENTE: 'BCV AUTOMATICA', USUARIO: 'sistema', TASA_IMPLICITA: implicitaDe_(bcv, ant.implicita) || '',
    TASA_EURO: ant.euro || '', TASA_USDT: ant.usdt || '' }]);
  return bcv;
}

/** tasaManual: ajuste de la BCV (vacío = traerla del servicio). implicita: tasa implícita del día (vacía = la misma de antes). */
function actualizarTasa(token, tasaManual, implicita) {
  const ses = sesion_(token);
  exigir_(ses, 'tasa_editar');
  const ant = tasaActual_();
  let bcv = ant.bcv, usada, fuente;
  const impl = implicita === undefined || implicita === null || implicita === '' ? ant.implicita : num_(implicita);
  if (tasaManual === undefined || tasaManual === null || tasaManual === '') {
    bcv = usada = obtenerTasaBCV_(); fuente = 'BCV AUTOMATICA';
  } else {
    usada = num_(tasaManual); fuente = 'AJUSTE MANUAL';
    if (usada <= 0) throw new Error('La tasa debe ser mayor a cero.');
  }
  guardarTasa_(ses, bcv, usada, fuente, impl);
  const nueva = tasaActual_();
  auditar_(ses, 'TASA', 'ACTUALIZAR', '', nueva);
  return nueva;
}

/** Solo la tasa implícita del día (la BCV queda igual). */
function actualizarImplicita(token, implicita) {
  const ses = sesion_(token);
  exigir_(ses, 'tasa_editar');
  const ant = tasaActual_();
  if (!(ant.usada > 0)) throw new Error('Carga primero la tasa BCV del día.');
  guardarTasa_(ses, ant.bcv, ant.usada, ant.fuente, num_(implicita));
  const nueva = tasaActual_();
  auditar_(ses, 'TASA', 'IMPLICITA', '', nueva);
  return nueva;
}

/** Implícita del día: BCV × (1 + IMPLICITA_PCT %) si hay porcentaje configurado; si no, la escrita a mano. */
function implicitaDe_(usada, manual) {
  const pct = num_(config_('IMPLICITA_PCT', '0'));
  return pct > 0 && usada > 0 ? redondear_(usada * (1 + pct / 100), 4) : num_(manual);
}

function guardarTasa_(ses, bcv, usada, fuente, impl, otras) {
  impl = implicitaDe_(usada, impl);
  if (!(impl >= 0)) throw new Error('La tasa implícita no es válida.');
  if (impl > 0 && impl < usada) throw new Error('La tasa implícita (' + impl + ') no puede ser menor que la BCV (' + usada + ').');
  const ant = otras ? null : tasaActual_();
  otras = otras || { euro: ant.euro, usdt: ant.usdt };
  Repo.insertar('TASAS', [{ FECHA: new Date(), TASA_BCV: bcv, TASA_USADA: usada, FUENTE: fuente, USUARIO: ses.usuario, TASA_IMPLICITA: impl || '',
    TASA_EURO: otras.euro || '', TASA_USDT: otras.usdt || '' }]);
}

/**
 * Carga de las tasas del día en un solo paso: BCV (vacía = traerla del servicio; con valor = ajuste manual), Euro y USDT
 * (Binance). La implícita se calcula con IMPLICITA_PCT o se escribe a mano. Deja confirmadas las tasas de hoy.
 */
function cargarTasas(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'tasa_editar');
  d = d || {};
  const ant = tasaActual_();
  const oblig = tasasObligatorias_();
  let bcv = ant.bcv, usada, fuente;
  if (d.bcv === undefined || d.bcv === null || d.bcv === '') { bcv = usada = obtenerTasaBCV_(); fuente = 'BCV AUTOMATICA'; }
  else { usada = num_(d.bcv); fuente = 'AJUSTE MANUAL'; if (!(usada > 0)) throw new Error('La tasa BCV debe ser mayor a cero.'); if (!(bcv > 0)) bcv = usada; }
  const euro = num_(d.euro), usdt = num_(d.usdt);
  if (euro < 0 || usdt < 0) throw new Error('Las tasas no pueden ser negativas.');
  if (oblig.indexOf('EURO') >= 0 && !(euro > 0)) throw new Error('La tasa del euro es obligatoria.');
  if (oblig.indexOf('USDT') >= 0 && !(usdt > 0)) throw new Error('La tasa USDT es obligatoria.');
  const impl = d.implicita === undefined || d.implicita === null || d.implicita === '' ? ant.implicita : num_(d.implicita);
  guardarTasa_(ses, bcv, usada, fuente, impl, { euro: euro, usdt: usdt });
  PropertiesService.getScriptProperties().setProperty('TASAS_CONFIRMADAS', diaISO_(new Date()));
  const nueva = tasaActual_();
  auditar_(ses, 'TASA', 'CARGA_DIA', '', nueva);
  return nueva;
}
