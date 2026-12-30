/**
 * ERP Repuestos Chinos — Arranque con la información vigente (inicio de 2027).
 *
 * Plantillas CSV (Excel → Guardar como → CSV): artículos, existencia inicial (conteo físico),
 * clientes, deudas de clientes documento por documento y deudas con proveedores factura por factura.
 * Cada carga se analiza primero: errores (bloquean) y avisos (no bloquean). Nada se guarda hasta confirmar.
 *
 * vaciarMovimientos(): deja el libro listo para empezar. Antes guarda una copia completa del libro.
 * Conserva usuarios, roles, tiendas, configuración, proveedores, cuentas, métodos de pago y la auditoría.
 */

const PLANTILLAS_ARRANQUE = {
  ARTICULOS: {
    nombre: 'Artículos', orden: 1,
    cols: ['CODIGO_INTERNO', 'PROVEEDOR', 'CODIGO_PROVEEDOR', 'DESCRIPCION', 'APLICACION', 'MEDIDA', 'CATEGORIA', 'COSTO_1', 'PRECIO_1', 'PRECIO_2'],
    oblig: ['PROVEEDOR', 'CODIGO_PROVEEDOR', 'DESCRIPCION'],
    ejemplo: ['', 'KEN', 'S21-3501080', 'PASTILLAS DE FRENOS DELANTERAS', 'CHERY TIGGO 2', '', 'FRENOS', '8,46', '17,57', '20,21'],
    ayuda: 'Una fila por código de proveedor. CODIGO_INTERNO agrupa el mismo repuesto de varios proveedores (vacío: se crea uno). Si PRECIO_1 o PRECIO_2 van vacíos se calcula el sugerido con la configuración del proveedor.',
  },
  EXISTENCIA: {
    nombre: 'Existencia inicial (conteo)', orden: 2,
    cols: ['SEDE', 'PROVEEDOR', 'CODIGO_PROVEEDOR', 'CANTIDAD'],
    oblig: ['SEDE', 'PROVEEDOR', 'CODIGO_PROVEEDOR', 'CANTIDAD'],
    ejemplo: ['AV', 'KEN', 'S21-3501080', '12'],
    ayuda: 'Lo contado en cada tienda al cierre del 31/12. La cantidad reemplaza la existencia actual del artículo en esa tienda. Si un código aparece dos veces en la misma tienda, se suman.',
  },
  CLIENTES: {
    nombre: 'Clientes', orden: 3,
    cols: ['TIPO_DOC', 'DOCUMENTO', 'NOMBRE', 'TELEFONO', 'DIRECCION', 'CORREO', 'CONTRIBUYENTE', 'LIMITE_CREDITO', 'DIAS_CREDITO'],
    oblig: ['DOCUMENTO', 'NOMBRE'],
    ejemplo: ['V', '12345678', 'MARIA GONZALEZ', '0414-5550000', 'MARACAY', '', 'NATURAL', '50', '15'],
    ayuda: 'TIPO_DOC: V, E, J, G o P. CONTRIBUYENTE: NATURAL, ESPECIAL o EMPRESA. Si el cliente ya existe (misma cédula o RIF) se actualizan sus datos.',
  },
  CXC: {
    nombre: 'Deudas de clientes', orden: 4,
    cols: ['SEDE', 'TIPO_DOC', 'DOCUMENTO', 'NUMERO', 'FECHA', 'VENCE', 'SALDO_USD', 'OBSERVACION'],
    oblig: ['SEDE', 'DOCUMENTO', 'NUMERO', 'FECHA', 'SALDO_USD'],
    ejemplo: ['AV', 'V', '12345678', 'NE-0815', '15/12/2026', '30/12/2026', '45,50', ''],
    ayuda: 'Una fila por nota o factura pendiente, con lo que falta cobrar en dólares. El cliente debe estar cargado antes. Se cobran como cualquier nota a crédito y no cuentan como venta de 2027.',
  },
  CXP: {
    nombre: 'Deudas con proveedores', orden: 5,
    cols: ['ZONA', 'PROVEEDOR', 'TIPO', 'DOCUMENTO', 'FECHA', 'VENCE', 'SALDO_USD', 'OBSERVACION'],
    oblig: ['ZONA', 'PROVEEDOR', 'DOCUMENTO', 'FECHA', 'SALDO_USD'],
    ejemplo: ['MARACAY', 'KEN', 'FACTURA', '004518', '10/12/2026', '09/01/2027', '167,29', ''],
    ayuda: 'Una fila por factura o nota pendiente, con lo que falta pagar en dólares. TIPO: FACTURA o NOTA. ZONA: MARACAY o BARQUISIMETO.',
  },
};

/** Tablas que el vaciado nunca toca. */
const TABLAS_CONSERVADAS = ['CONFIG', 'SEDES', 'ROLES', 'USUARIOS', 'AUDITORIA', 'PROVEEDORES', 'CATEGORIAS', 'METODOS_PAGO',
  'CUENTAS_BANCO', 'PUNTOS_VENTA', 'TASAS', 'GASTO_CUENTAS', 'GASTOS_FIJOS', 'MOTIVOS_AJUSTE', 'MOTORIZADOS', 'LISTAS_PROV', 'LISTAS_PROV_DET'];
const TABLAS_CATALOGO = ['ARTICULOS', 'ITEMS', 'HIST_PRECIOS'];
const TABLAS_CLIENTES = ['CLIENTES', 'MOV_SALDO_FAVOR'];
const FRASE_VACIAR = 'VACIAR';
const MAX_DETALLE_ARRANQUE = 200;

/* ───────────── Lectura del CSV ───────────── */

function claveColumna_(s) {
  return txt_(s).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');
}

/** CSV → { filas: [{_linea, COL: valor}], faltan: [columnas obligatorias ausentes] }. */
function leerCsvArranque_(csv, plantilla) {
  const filas = parsearCsv_(csv);
  if (!filas.length) throw new Error('El archivo está vacío.');
  const enc = filas.shift().map(claveColumna_);
  const faltan = plantilla.oblig.filter(function (c) { return enc.indexOf(c) < 0; });
  return {
    faltan: faltan,
    filas: filas.map(function (f, i) {
      const o = { _linea: i + 2 };
      enc.forEach(function (k, j) { if (k) o[k] = txt_(f[j]); });
      return o;
    }),
  };
}

/** "31/12/2026", "31-12-26", "2026-12-31" → Date a mediodía; vacío → null; inválida → NaN. */
function fechaArranque_(v) {
  const s = txt_(v);
  if (!s) return null;
  let a, m, d;
  let x = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (x) { a = +x[1]; m = +x[2]; d = +x[3]; }
  else {
    x = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2}|\d{4})$/.exec(s);
    if (!x) return NaN;
    d = +x[1]; m = +x[2]; a = +x[3] < 100 ? 2000 + +x[3] : +x[3];
  }
  const f = new Date(a, m - 1, d, 12, 0, 0);
  return f.getFullYear() === a && f.getMonth() === m - 1 && f.getDate() === d ? f : NaN;
}
function esFechaMala_(f) { return typeof f === 'number' && isNaN(f); }

function numeroArranque_(v, vacio) {
  if (txt_(v) === '') return vacio;
  return numeroTexto_(v);
}

/* ───────────── Análisis y carga ───────────── */

/** Plantillas para descargar: columnas, ejemplo y ayuda. */
function plantillasArranque(token) {
  exigir_(sesion_(token), 'config');
  return Object.keys(PLANTILLAS_ARRANQUE).map(function (k) {
    const p = PLANTILLAS_ARRANQUE[k];
    return { tipo: k, nombre: p.nombre, orden: p.orden, columnas: p.cols, obligatorias: p.oblig, ejemplo: p.ejemplo, ayuda: p.ayuda };
  }).sort(function (a, b) { return a.orden - b.orden; });
}

/**
 * d = { tipo, csv, confirmar }. Sin confirmar devuelve el análisis; con confirmar y sin errores, guarda.
 * Respuesta: { tipo, filas, errores:[{linea, motivo}], totalErrores, avisos:[...], totalAvisos, resumen:{}, guardado }
 */
function analizarArranque(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  d = d || {};
  const tipo = txt_(d.tipo).toUpperCase();
  const plantilla = PLANTILLAS_ARRANQUE[tipo];
  if (!plantilla) throw new Error('Tipo de carga desconocido.');
  if (!txt_(d.csv)) throw new Error('Elige el archivo CSV.');
  const ejecutar = function () {
    const leido = leerCsvArranque_(d.csv, plantilla);
    const R = { tipo: tipo, nombre: plantilla.nombre, filas: leido.filas.length, errores: [], avisos: [], resumen: {}, guardado: false };
    const err = function (linea, motivo) { R.errores.push({ linea: linea, motivo: motivo }); };
    const avi = function (linea, motivo) { R.avisos.push({ linea: linea, motivo: motivo }); };
    if (leido.faltan.length) err(1, 'Faltan las columnas: ' + leido.faltan.join(', ') + '. Descarga la plantilla y copia los datos en ella.');
    else if (!leido.filas.length) err(1, 'El archivo no tiene filas con datos.');
    let aplicar = null;
    if (!R.errores.length) aplicar = ({ ARTICULOS: arranqueArticulos_, EXISTENCIA: arranqueExistencia_, CLIENTES: arranqueClientes_, CXC: arranqueCxc_, CXP: arranqueCxp_ })[tipo](ses, leido.filas, err, avi, R.resumen);
    R.totalErrores = R.errores.length; R.totalAvisos = R.avisos.length;
    R.errores = R.errores.slice(0, MAX_DETALLE_ARRANQUE); R.avisos = R.avisos.slice(0, MAX_DETALLE_ARRANQUE);
    if (d.confirmar === true) {
      if (R.totalErrores) throw new Error('El archivo tiene ' + R.totalErrores + ' errores. Corrígelos y vuelve a analizarlo.');
      Object.assign(R.resumen, aplicar());
      R.guardado = true;
      auditar_(ses, 'ARRANQUE', 'CARGAR_' + tipo, plantilla.nombre, Object.assign({ filas: R.filas, avisos: R.totalAvisos }, R.resumen));
    }
    return R;
  };
  return d.confirmar === true ? conLock_(ejecutar) : ejecutar();
}

/* Artículos: crea artículos e ítems; un código de proveedor que ya existe actualiza costo, precios y descripción. */
function arranqueArticulos_(ses, filas, err, avi, res) {
  const items = {};
  Repo.filas('ITEMS').forEach(function (i) { items[txt_(i.PROVEEDOR) + '|' + txt_(i.CODIGO_PROVEEDOR).toUpperCase()] = i; });
  const arts = {};
  Repo.filas('ARTICULOS').forEach(function (a) { arts[txt_(a.CODIGO_INTERNO).toUpperCase()] = a; });
  const vistos = {}, nuevos = [], cambios = [], artNuevos = {}, cats = {};
  filas.forEach(function (f) {
    const L = f._linea;
    const prov = proveedor_(f.PROVEEDOR);
    const cp = txt_(f.CODIGO_PROVEEDOR).toUpperCase();
    const desc = txt_(f.DESCRIPCION).toUpperCase().replace(/\s+/g, ' ');
    if (!txt_(f.PROVEEDOR)) return err(L, 'Falta el proveedor.');
    if (!prov) return err(L, 'El proveedor ' + txt_(f.PROVEEDOR).toUpperCase() + ' no existe. Créalo en Proveedores antes de cargar.');
    if (!cp) return err(L, 'Falta el código del proveedor.');
    const clave = prov.nombre + '|' + cp;
    if (vistos[clave]) return err(L, 'El código ' + cp + ' de ' + prov.nombre + ' está repetido (también en la fila ' + vistos[clave] + ').');
    vistos[clave] = L;
    const c1 = numeroArranque_(f.COSTO_1, 0), p1 = numeroArranque_(f.PRECIO_1, null), p2 = numeroArranque_(f.PRECIO_2, null);
    if ([c1, p1, p2].some(function (n) { return n !== null && (isNaN(n) || n < 0); })) return err(L, 'Costo o precio inválido (usa números como 8,46).');
    const calc = calcularPrecios_(prov, c1);
    const precio1 = p1 === null ? calc.sugerido1 : redondear_(p1), precio2 = p2 === null ? calc.sugerido2 : redondear_(p2);
    if (!c1) avi(L, cp + ': sin costo.');
    if (precio1 > 0 && c1 > 0 && precio1 < c1) avi(L, cp + ': Precio 1 por debajo del costo.');
    const cat = txt_(f.CATEGORIA).toUpperCase();
    if (cat) cats[cat] = true;
    const campos = { DESCRIPCION: desc, APLICACION: txt_(f.APLICACION).toUpperCase(), MEDIDA: txt_(f.MEDIDA), CATEGORIA: cat };
    const actual = items[clave];
    if (actual) {
      cambios.push({ item: actual, costo: calc, precio1: precio1, precio2: precio2, campos: campos, conCosto: txt_(f.COSTO_1) !== '' });
      return;
    }
    if (!desc) return err(L, 'Falta la descripción del artículo nuevo ' + cp + '.');
    let ci = txt_(f.CODIGO_INTERNO).toUpperCase();
    if (ci && !/^[A-Z0-9-]{3,20}$/.test(ci)) return err(L, 'Código interno inválido: ' + ci + '.');
    if (ci && arts[ci]) avi(L, cp + ' se agrupa en el artículo existente ' + ci + '.');
    nuevos.push({ linea: L, ci: ci, prov: prov, cp: cp, calc: calc, precio1: precio1, precio2: precio2, campos: campos });
    if (ci && !arts[ci]) artNuevos[ci] = artNuevos[ci] || campos;
  });
  const sinCodigo = nuevos.filter(function (n) { return !n.ci; }).length;
  Object.assign(res, { nuevos: nuevos.length, actualizados: cambios.length, articulosNuevos: Object.keys(artNuevos).length + sinCodigo, categorias: Object.keys(cats).length });
  if (cambios.length) avi(0, cambios.length + ' códigos ya existen: se actualizan su costo, sus precios y su descripción.');
  return function () {
    const ahora = new Date();
    Object.keys(cats).forEach(asegurarCategoria_);
    const artFilas = Object.keys(artNuevos).map(function (ci) {
      const c = artNuevos[ci];
      return { CODIGO_INTERNO: ci, DESCRIPCION: c.DESCRIPCION, APLICACION: c.APLICACION, MEDIDA: c.MEDIDA, CATEGORIA: c.CATEGORIA, OBSERVACION: '',
        ACTIVO: true, CREADO: ahora, ACTUALIZADO: ahora, ACTUALIZADO_POR: ses.usuario };
    });
    nuevos.forEach(function (n) {
      if (n.ci) return;
      n.ci = nuevoCodigoInterno_();
      artFilas.push({ CODIGO_INTERNO: n.ci, DESCRIPCION: n.campos.DESCRIPCION, APLICACION: n.campos.APLICACION, MEDIDA: n.campos.MEDIDA,
        CATEGORIA: n.campos.CATEGORIA, OBSERVACION: '', ACTIVO: true, CREADO: ahora, ACTUALIZADO: ahora, ACTUALIZADO_POR: ses.usuario });
    });
    const base = Repo.reservar('ITEM', nuevos.length), alm = almacenes_();
    const itemFilas = nuevos.map(function (n, i) {
      return { ID: base + i + 1, CODIGO_INTERNO: n.ci, PROVEEDOR: n.prov.nombre, CODIGO_PROVEEDOR: n.cp, COSTO_1: n.calc.costo1, COSTO_2: n.calc.costo2,
        COSTO_REPOS: n.calc.costoRepos, PRECIO_1: n.precio1, PRECIO_2: n.precio2, COSTO_ANT: 0, FECHA_COSTO: n.calc.costo1 ? ahora : '',
        ACTIVO: true, ACTUALIZADO: ahora, ACTUALIZADO_POR: ses.usuario };
    });
    const exFilas = itemFilas.map(function (it) { const e = { ITEM_ID: it.ID }; alm.forEach(function (a) { e[a] = 0; }); return e; });
    if (artFilas.length) Repo.insertarLotes('ARTICULOS', artFilas);
    if (itemFilas.length) { Repo.insertarLotes('ITEMS', itemFilas); Repo.insertarLotes('EXISTENCIAS', exFilas); }
    const artPorCi = {};
    Repo.filas('ARTICULOS').forEach(function (a) { artPorCi[txt_(a.CODIGO_INTERNO).toUpperCase()] = a; });
    cambios.forEach(function (c) {
      const it = c.item, x = { PRECIO_1: c.precio1, PRECIO_2: c.precio2, ACTUALIZADO: ahora, ACTUALIZADO_POR: ses.usuario };
      if (c.conCosto) Object.assign(x, { COSTO_ANT: num_(it.COSTO_1), COSTO_1: c.costo.costo1, COSTO_2: c.costo.costo2, COSTO_REPOS: c.costo.costoRepos, FECHA_COSTO: ahora });
      Repo.actualizar('ITEMS', it._fila, x);
      const a = artPorCi[txt_(it.CODIGO_INTERNO).toUpperCase()];
      if (a && c.campos.DESCRIPCION) Repo.actualizar('ARTICULOS', a._fila, { DESCRIPCION: c.campos.DESCRIPCION, APLICACION: c.campos.APLICACION || a.APLICACION,
        MEDIDA: c.campos.MEDIDA || a.MEDIDA, CATEGORIA: c.campos.CATEGORIA || a.CATEGORIA, ACTUALIZADO: ahora, ACTUALIZADO_POR: ses.usuario });
    });
    tocarCatalogo_();
    return { creados: itemFilas.length, articulosCreados: artFilas.length, actualizados: cambios.length };
  };
}

/* Existencia inicial: fija la cantidad contada por tienda (escribe la hoja de una vez) y deja el kárdex SALDO_INICIAL. */
function arranqueExistencia_(ses, filas, err, avi, res) {
  const tiendas = sedes_().filter(function (s) { return s.activa; }).map(function (s) { return s.codigo; });
  const porClave = {};
  Repo.filas('ITEMS').forEach(function (i) { porClave[txt_(i.PROVEEDOR) + '|' + txt_(i.CODIGO_PROVEEDOR).toUpperCase()] = i; });
  const conteo = {}, primera = {};
  filas.forEach(function (f) {
    const L = f._linea, sede = txt_(f.SEDE).toUpperCase();
    if (tiendas.indexOf(sede) < 0) return err(L, 'Tienda desconocida: ' + (sede || '(vacía)') + '. Usa ' + tiendas.join(', ') + '.');
    const prov = txt_(f.PROVEEDOR).toUpperCase().replace(/\s+/g, ' '), cp = txt_(f.CODIGO_PROVEEDOR).toUpperCase();
    const it = porClave[prov + '|' + cp];
    if (!it) return err(L, 'No existe el código ' + cp + ' de ' + prov + '. Cárgalo antes en Artículos.');
    const q = numeroArranque_(f.CANTIDAD, NaN);
    if (isNaN(q) || q < 0) return err(L, 'Cantidad inválida para ' + cp + '.');
    const k = num_(it.ID) + '|' + sede;
    if (primera[k]) avi(L, cp + ' en ' + sede + ' aparece varias veces: se suman (fila ' + primera[k] + ').');
    else primera[k] = L;
    conteo[k] = redondear_((conteo[k] || 0) + q, 4);
    if (q !== Math.floor(q)) avi(L, cp + ': cantidad con decimales (' + q + ').');
  });
  const costo = {};
  Repo.filas('ITEMS').forEach(function (i) { costo[num_(i.ID)] = num_(i.COSTO_1); });
  const porSede = {};
  let unidades = 0;
  Object.keys(conteo).forEach(function (k) { const s = k.split('|')[1]; porSede[s] = redondear_((porSede[s] || 0) + conteo[k], 4); unidades += conteo[k]; });
  Object.assign(res, { registros: Object.keys(conteo).length, unidades: redondear_(unidades, 4), porSede: porSede });
  return function () {
    const sh = Repo.hoja('EXISTENCIAS'), h = Repo.encabezados('EXISTENCIAS');
    const n = sh.getLastRow() - 1;
    const v = n > 0 ? sh.getRange(2, 1, n, h.length).getValues() : [];
    const fila = {};
    v.forEach(function (r, i) { const id = num_(r[0]); if (id && fila[id] === undefined) fila[id] = i; });
    const movs = [], ahora = new Date(), doc = 'ARRANQUE-' + diaISO_(ahora);
    Object.keys(conteo).forEach(function (k) {
      const p = k.split('|'), id = Number(p[0]), sede = p[1], col = h.indexOf(sede);
      if (fila[id] === undefined || col < 0) throw new Error('El ítem ' + id + ' no tiene registro de existencias.');
      const antes = num_(v[fila[id]][col]), q = conteo[k];
      v[fila[id]][col] = q;
      if (q !== antes) movs.push({ id: id, sede: sede, dif: redondear_(q - antes, 4), saldo: q });
    });
    if (n > 0) sh.getRange(2, 1, n, h.length).setValues(v);
    const base = Repo.reservar('KARDEX', movs.length);
    if (movs.length) Repo.insertarLotes(Repo.anual('KARDEX', ahora), movs.map(function (m, i) {
      return { ID: base + i + 1, FECHA: ahora, ITEM_ID: m.id, ALMACEN: m.sede, TIPO: 'SALDO_INICIAL', DOCUMENTO: doc,
        ENTRADA: m.dif > 0 ? m.dif : 0, SALIDA: m.dif < 0 ? -m.dif : 0, SALDO: m.saldo, COSTO: redondear_(costo[m.id] || 0, 4),
        USUARIO: ses.usuario, OBSERVACION: 'Existencia inicial (conteo físico)' };
    }));
    tocarCatalogo_();
    return { movimientos: movs.length };
  };
}

/* Clientes: crea los nuevos y actualiza los que ya existen (por cédula o RIF). */
function arranqueClientes_(ses, filas, err, avi, res) {
  const existentes = {};
  Repo.filas('CLIENTES').forEach(function (c) { if (!txt_(c.ELIMINADO)) existentes[docBase_(txt_(c.TIPO_DOC) || 'V', c.DOCUMENTO)] = c; });
  const vistos = {}, nuevos = [], cambios = [];
  filas.forEach(function (f) {
    const L = f._linea;
    const tipoDoc = txt_(f.TIPO_DOC).toUpperCase().replace(/[^A-Z]/g, '') || 'V';
    if (TIPOS_DOC.indexOf(tipoDoc) < 0) return err(L, 'Tipo de documento inválido: ' + tipoDoc + ' (usa V, E, J, G o P).');
    const documento = limpiarDoc_(f.DOCUMENTO).replace(/^[VEJGP]/, '');
    if (documento.length < 5) return err(L, 'Cédula o RIF inválido: ' + (txt_(f.DOCUMENTO) || '(vacío)') + '.');
    const nombre = txt_(f.NOMBRE).toUpperCase().replace(/\s+/g, ' ');
    if (nombre.length < 3) return err(L, 'Falta el nombre del cliente ' + tipoDoc + '-' + documento + '.');
    const base = docBase_(tipoDoc, documento);
    if (vistos[base]) return err(L, tipoDoc + '-' + documento + ' está repetido (también en la fila ' + vistos[base] + ').');
    vistos[base] = L;
    const correo = txt_(f.CORREO).toLowerCase();
    if (correo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) return err(L, 'Correo inválido: ' + correo + '.');
    const contrib = txt_(f.CONTRIBUYENTE).toUpperCase() || 'NATURAL';
    if (CONTRIBUYENTES.indexOf(contrib) < 0) return err(L, 'Contribuyente inválido: ' + contrib + ' (usa NATURAL, ESPECIAL o EMPRESA).');
    const limite = numeroArranque_(f.LIMITE_CREDITO, 0), dias = numeroArranque_(f.DIAS_CREDITO, 0);
    if (isNaN(limite) || limite < 0 || isNaN(dias) || dias < 0) return err(L, 'Límite o días de crédito inválidos.');
    if (['J', 'G'].indexOf(tipoDoc) >= 0 && documento.replace(/[^0-9]/g, '').length < 9) avi(L, tipoDoc + '-' + documento + ': falta el RIF completo (9 dígitos).');
    const datos = { TIPO_DOC: tipoDoc, DOCUMENTO: documento, NOMBRE: nombre, TELEFONO: txt_(f.TELEFONO), DIRECCION: txt_(f.DIRECCION),
      CORREO: correo, CONTRIBUYENTE: contrib, LIMITE_CREDITO: limite, DIAS_CREDITO: Math.floor(dias), CREDITO_ACTIVO: limite > 0 };
    const actual = existentes[base];
    if (actual) cambios.push({ fila: actual._fila, datos: datos });
    else nuevos.push(datos);
  });
  Object.assign(res, { nuevos: nuevos.length, actualizados: cambios.length });
  if (cambios.length) avi(0, cambios.length + ' clientes ya existen: se actualizan sus datos.');
  return function () {
    const base = Repo.reservar('CLIENTE', nuevos.length), ahora = new Date();
    if (nuevos.length) Repo.insertarLotes('CLIENTES', nuevos.map(function (c, i) {
      return Object.assign({ ID: base + i + 1, SALDO_FAVOR: 0, ACTIVO: true, CREADO: ahora, CREADO_POR: ses.usuario, OBSERVACION: 'Carga inicial' }, c);
    }));
    cambios.forEach(function (c) { Repo.actualizar('CLIENTES', c.fila, c.datos); });
    return { creados: nuevos.length, actualizados: cambios.length };
  };
}

/* Deudas de clientes: una nota SALDO_INICIAL a crédito por documento pendiente. */
function arranqueCxc_(ses, filas, err, avi, res) {
  const tiendas = sedes_().filter(function (s) { return s.activa; }).map(function (s) { return s.codigo; });
  const clientes = {};
  Repo.filas('CLIENTES').forEach(function (c) { if (!txt_(c.ELIMINADO)) clientes[docBase_(txt_(c.TIPO_DOC) || 'V', c.DOCUMENTO)] = c; });
  const numeros = {};
  Repo.filas('NOTAS').forEach(function (n) { numeros[txt_(n.NUMERO).toUpperCase()] = true; });
  const vistos = {}, docs = [], porSede = {};
  let total = 0;
  filas.forEach(function (f) {
    const L = f._linea, sede = txt_(f.SEDE).toUpperCase();
    if (tiendas.indexOf(sede) < 0) return err(L, 'Tienda desconocida: ' + (sede || '(vacía)') + '. Usa ' + tiendas.join(', ') + '.');
    const tipoDoc = txt_(f.TIPO_DOC).toUpperCase().replace(/[^A-Z]/g, '') || 'V';
    const c = clientes[docBase_(tipoDoc, f.DOCUMENTO)];
    if (!c) return err(L, 'El cliente ' + tipoDoc + '-' + txt_(f.DOCUMENTO) + ' no está cargado. Cárgalo antes en Clientes.');
    const numero = txt_(f.NUMERO).toUpperCase();
    if (!numero) return err(L, 'Falta el número del documento.');
    if (numeros[numero]) return err(L, 'El documento ' + numero + ' ya existe en el sistema.');
    if (vistos[numero]) return err(L, 'El documento ' + numero + ' está repetido (también en la fila ' + vistos[numero] + ').');
    vistos[numero] = L;
    const fecha = fechaArranque_(f.FECHA), vence = fechaArranque_(f.VENCE);
    if (!fecha || esFechaMala_(fecha)) return err(L, 'Fecha inválida en ' + numero + ' (usa dd/mm/aaaa).');
    if (esFechaMala_(vence)) return err(L, 'Vencimiento inválido en ' + numero + ' (usa dd/mm/aaaa).');
    const saldo = numeroArranque_(f.SALDO_USD, NaN);
    if (isNaN(saldo) || saldo <= 0) return err(L, 'Saldo inválido en ' + numero + ' (debe ser mayor que 0).');
    const v = vence || sumarDias_(fecha, num_(c.DIAS_CREDITO));
    if (v < new Date()) avi(L, numero + ' de ' + c.NOMBRE + ' ya está vencido.');
    docs.push({ sede: sede, cliente: c, tipoDoc: tipoDoc, numero: numero, fecha: fecha, vence: v, saldo: redondear_(saldo), obs: txt_(f.OBSERVACION) });
    porSede[sede] = redondear_((porSede[sede] || 0) + saldo); total += saldo;
  });
  Object.assign(res, { documentos: docs.length, total: redondear_(total), porSede: porSede,
    clientes: Object.keys(docs.reduce(function (m, x) { m[num_(x.cliente.ID)] = 1; return m; }, {})).length });
  return function () {
    const base = Repo.reservar('NOTA', docs.length);
    Repo.insertarLotes('NOTAS', docs.map(function (x, i) {
      return { ID: base + i + 1, NUMERO: x.numero, TIPO: 'SALDO_INICIAL', SEDE: x.sede, FECHA: x.fecha, ESTADO: 'CREDITO', CLIENTE_ID: num_(x.cliente.ID),
        CLIENTE_DOC: (txt_(x.cliente.TIPO_DOC) || 'V') + '-' + txt_(x.cliente.DOCUMENTO), CLIENTE_NOMBRE: txt_(x.cliente.NOMBRE),
        TOTAL_USD: x.saldo, PAGADO_USD: 0, SALDO_USD: x.saldo, CONDICION: 'CREDITO', VENCE: x.vence, VENDEDOR: ses.usuario,
        OBSERVACION: ['Saldo inicial al arranque', x.obs].filter(String).join(' · ') };
    }));
    return { creados: docs.length };
  };
}

/* Deudas con proveedores: un documento de CXP por factura o nota pendiente, por zona. */
function arranqueCxp_(ses, filas, err, avi, res) {
  const zonas = zonas_();
  const zonaDe = function (s) {
    const k = claveColumna_(s);
    return zonas.find(function (z) { return claveColumna_(z.codigo) === k || claveColumna_(z.nombre) === k || codigoZona_(z.codigo) === k; }) || null;
  };
  const existentes = {};
  Repo.filas('CXP_DOCS').forEach(function (x) { if (x.ESTADO !== 'ANULADO') existentes[txt_(x.PROVEEDOR) + '|' + txt_(x.DOCUMENTO).toUpperCase()] = true; });
  const vistos = {}, docs = [], porZona = {};
  let total = 0;
  filas.forEach(function (f) {
    const L = f._linea, z = zonaDe(f.ZONA);
    if (!z) return err(L, 'Zona desconocida: ' + (txt_(f.ZONA) || '(vacía)') + '. Usa ' + zonas.map(function (x) { return x.nombre.toUpperCase(); }).join(' o ') + '.');
    const prov = proveedor_(f.PROVEEDOR);
    if (!prov) return err(L, 'El proveedor ' + (txt_(f.PROVEEDOR).toUpperCase() || '(vacío)') + ' no existe. Créalo en Proveedores antes de cargar.');
    const tipo = txt_(f.TIPO).toUpperCase() || 'FACTURA';
    if (['FACTURA', 'NOTA'].indexOf(tipo) < 0) return err(L, 'Tipo inválido: ' + tipo + ' (usa FACTURA o NOTA).');
    const doc = txt_(f.DOCUMENTO).toUpperCase();
    if (!doc) return err(L, 'Falta el número de la factura o nota.');
    const k = prov.nombre + '|' + doc;
    if (existentes[k]) return err(L, 'La ' + tipo.toLowerCase() + ' ' + doc + ' de ' + prov.nombre + ' ya está registrada.');
    if (vistos[k]) return err(L, 'La ' + tipo.toLowerCase() + ' ' + doc + ' de ' + prov.nombre + ' está repetida (también en la fila ' + vistos[k] + ').');
    vistos[k] = L;
    const fecha = fechaArranque_(f.FECHA), vence = fechaArranque_(f.VENCE);
    if (!fecha || esFechaMala_(fecha)) return err(L, 'Fecha inválida en ' + doc + ' (usa dd/mm/aaaa).');
    if (esFechaMala_(vence)) return err(L, 'Vencimiento inválido en ' + doc + ' (usa dd/mm/aaaa).');
    const saldo = numeroArranque_(f.SALDO_USD, NaN);
    if (isNaN(saldo) || saldo <= 0) return err(L, 'Saldo inválido en ' + doc + ' (debe ser mayor que 0).');
    const v = vence || (prov.diasCredito ? sumarDias_(fecha, prov.diasCredito) : '');
    if (v && v < new Date()) avi(L, doc + ' de ' + prov.nombre + ' ya está vencida.');
    docs.push({ zona: z.codigo, prov: prov.nombre, tipo: tipo, doc: doc, fecha: fecha, vence: v,
      dias: v ? Math.max(0, Math.round((v - fecha) / 86400000)) : '', saldo: redondear_(saldo), obs: txt_(f.OBSERVACION) });
    porZona[z.nombre] = redondear_((porZona[z.nombre] || 0) + saldo); total += saldo;
  });
  Object.assign(res, { documentos: docs.length, total: redondear_(total), porZona: porZona,
    proveedores: Object.keys(docs.reduce(function (m, x) { m[x.prov] = 1; return m; }, {})).length });
  return function () {
    const base = Repo.reservar('CXP_DOC', docs.length), ahora = new Date();
    Repo.insertarLotes('CXP_DOCS', docs.map(function (x, i) {
      return { ID: base + i + 1, FECHA: x.fecha, ZONA: x.zona, SEDE: '', PROVEEDOR: x.prov, TIPO: x.tipo, DOCUMENTO: x.doc, COMPRA_ID: '',
        MONTO: x.saldo, PAGADO: 0, SALDO: x.saldo, DIAS: x.dias, VENCE: x.vence, ESTADO: 'PENDIENTE', CONCILIADO: false,
        OBSERVACION: ['Saldo inicial al arranque', x.obs].filter(String).join(' · '), ORIGEN: 'SALDO_INICIAL', USUARIO: ses.usuario, CREADO: ahora };
    }));
    return { creados: docs.length };
  };
}

/* ───────────── Vaciar los movimientos de prueba ───────────── */

/** Qué se borraría y qué se conserva (para mostrarlo antes de confirmar). d = { catalogo, clientes } */
function resumenVaciado(token, d) {
  const ses = sesion_(token);
  if (!esAdmin_(ses)) throw new Error('Solo un administrador puede vaciar los movimientos.');
  const plan = planVaciado_(d || {});
  const contar = function (n) { return Repo.existe(n) ? Math.max(0, Repo.hoja(n).getLastRow() - 1) : 0; };
  return {
    borrar: plan.borrar.map(function (n) { return { tabla: n, filas: contar(n) }; }).filter(function (x) { return x.filas > 0; }),
    conservar: plan.conservar.map(function (n) { return { tabla: n, filas: contar(n) }; }),
    existenciaACero: !plan.vaciarExistencias, frase: FRASE_VACIAR,
  };
}

function planVaciado_(d) {
  const conservar = TABLAS_CONSERVADAS.slice();
  if (!d.catalogo) conservar.push.apply(conservar, TABLAS_CATALOGO);
  if (!d.clientes) conservar.push.apply(conservar, TABLAS_CLIENTES);
  const borrar = [];
  Object.keys(TABLAS).forEach(function (t) {
    if (conservar.indexOf(t) >= 0 || t === 'EXISTENCIAS') return;
    if (Repo.existe(t)) borrar.push(t);
    Repo.anuales(t).forEach(function (a) { borrar.push(a); });
  });
  return { conservar: conservar.filter(function (t) { return Repo.existe(t); }), borrar: borrar, vaciarExistencias: !!d.catalogo };
}

/**
 * d = { confirmacion: 'VACIAR', catalogo: bool, clientes: bool }.
 * Guarda una copia del libro, vacía los movimientos, deja la existencia en 0 y reinicia los correlativos
 * de documentos por tienda y zona (NE-AV-000001…). Los ID internos siguen su secuencia.
 */
function vaciarMovimientos(token, d) {
  const ses = sesion_(token);
  if (!esAdmin_(ses)) throw new Error('Solo un administrador puede vaciar los movimientos.');
  d = d || {};
  if (txt_(d.confirmacion).toUpperCase() !== FRASE_VACIAR) throw new Error('Escribe ' + FRASE_VACIAR + ' para confirmar.');
  return conLock_(function () {
    const ahora = new Date();
    const libro = Repo.libro();
    const copia = libro.copy('Respaldo ERP RCH antes del arranque ' + Utilities.formatDate(ahora, zona_(), 'yyyy-MM-dd HH-mm'));
    const plan = planVaciado_(d);
    let filas = 0;
    plan.borrar.forEach(function (t) {
      const sh = libro.getSheetByName(t);
      if (!sh) return;
      filas += Math.max(0, sh.getLastRow() - 1);
      if (/_\d{4}$/.test(t) && TABLAS[Repo.base(t)] && t !== Repo.base(t)) libro.deleteSheet(sh);
      else Repo.vaciar(t);
    });
    // Existencia: sin catálogo se borra todo; con catálogo se deja en 0 (el conteo del 31/12 la carga).
    if (plan.vaciarExistencias) Repo.vaciar('EXISTENCIAS');
    else {
      const sh = Repo.hoja('EXISTENCIAS'), n = sh.getLastRow() - 1, nc = Repo.encabezados('EXISTENCIAS').length;
      if (n > 0 && nc > 1) sh.getRange(2, 2, n, nc - 1).setValues(sh.getRange(2, 2, n, nc - 1).getValues().map(function (r) { return r.map(function () { return 0; }); }));
    }
    if (!d.clientes) {
      const sh = Repo.hoja('CLIENTES'), h = Repo.encabezados('CLIENTES'), col = h.indexOf('SALDO_FAVOR'), n = sh.getLastRow() - 1;
      if (n > 0 && col >= 0) sh.getRange(2, col + 1, n, 1).setValues(sh.getRange(2, col + 1, n, 1).getValues().map(function () { return [0]; }));
    }
    // Correlativos visibles por tienda o zona (NE-AV, CJ-SJ, PP-MCY…) vuelven a empezar.
    const sufijos = {};
    sedes_().forEach(function (s) { sufijos[s.codigo] = true; });
    zonas_().forEach(function (z) { sufijos[codigoZona_(z.codigo)] = true; });
    const props = PropertiesService.getScriptProperties();
    const todas = props.getProperties ? props.getProperties() : {};
    let correlativos = 0;
    Object.keys(todas).forEach(function (k) {
      const m = /^SEQ_[A-Z0-9]+_([A-Z0-9]+)$/.exec(k);
      if (m && sufijos[m[1]]) { props.setProperty(k, '0'); correlativos++; }
    });
    limpiarCaches_();
    tocarCatalogo_();
    const r = { respaldo: copia.getUrl(), respaldoNombre: copia.getName(), tablas: plan.borrar.length, filas: filas, correlativos: correlativos,
      catalogo: !!d.catalogo, clientes: !!d.clientes };
    auditar_(ses, 'ARRANQUE', 'VACIAR', 'Movimientos de prueba', r);
    return r;
  });
}
