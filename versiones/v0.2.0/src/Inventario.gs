/**
 * ERP Repuestos Chinos — Inventario: catálogo, existencias multi-sede, kárdex y precios.
 */

const CAMPOS_CATALOGO = ['CODIGO', 'CODIGO_RCH', 'ARTICULO', 'APLICACION', 'MEDIDAS', 'OBSERVACIONES', 'PROVEEDOR', 'CATEGORIA', 'PRECIO'];
const CAMPOS_COSTO = ['COSTO_ACT', 'COSTO_REPOS'];

/** Versión del catálogo: el navegador lo guarda en caché y solo lo vuelve a pedir si cambia. */
function versionCatalogo_() {
  return PropertiesService.getScriptProperties().getProperty('CATALOGO_VERSION') || '0';
}
function tocarCatalogo_() {
  PropertiesService.getScriptProperties().setProperty('CATALOGO_VERSION', String(Date.now()));
}

/** Catálogo compacto: {version, campos, filas:[[...]]}. Solo artículos activos. */
function getCatalogo(token, versionCliente) {
  const ses = sesion_(token);
  exigir_(ses, 'buscar');
  const version = versionCatalogo_() + (puede_(ses, 'ver_costos') ? 'c' : '');
  if (versionCliente && versionCliente === version) return { version: version, sinCambios: true };
  const sh = hoja_('ARTICULOS');
  const v = sh.getDataRange().getValues();
  const h = v.shift().map(String);
  const campos = CAMPOS_CATALOGO.concat(puede_(ses, 'ver_costos') ? CAMPOS_COSTO : []);
  const idx = campos.map(function (c) { return h.indexOf(c); });
  const iAct = h.indexOf('ACTIVO');
  const filas = [];
  v.forEach(function (r) {
    if (iAct >= 0 && r[iAct] === false) return;
    filas.push(idx.map(function (i) { const x = r[i]; return typeof x === 'number' ? redondear_(x, 2) : txt_(x); }));
  });
  return { version: version, campos: campos, filas: filas };
}

/** Existencias de todas las sedes: {sedes:[...], datos:{codigo:[c1,c2..]}, transito:{codigo:{sede:n}}}. */
function getExistencias(token) {
  const ses = sesion_(token);
  exigir_(ses, 'buscar');
  const sh = hoja_('EXISTENCIAS');
  const v = sh.getDataRange().getValues();
  const h = v.shift().map(String);
  let sedes = h.slice(1);
  if (!ses.verOtras && ses.sedes[0] !== '*') sedes = sedes.filter(function (s) { return ses.sedes.indexOf(s) >= 0; });
  const cols = sedes.map(function (s) { return h.indexOf(s); });
  const datos = {};
  v.forEach(function (r) {
    const c = txt_(r[0]);
    if (c) datos[c] = cols.map(function (i) { return num_(r[i]); });
  });
  return { sedes: sedes, datos: datos, transito: enTransito_(sedes) };
}

/** Unidades en tránsito hacia cada sede (traslados emitidos y no recibidos). */
function enTransito_(sedes) {
  const abiertos = {};
  objetos_('TRASLADOS').forEach(function (t) { if (t.ESTADO === 'EN_TRANSITO') abiertos[t.ID] = txt_(t.DESTINO); });
  const r = {};
  if (!Object.keys(abiertos).length) return r;
  objetos_('TRASLADOS_DET').forEach(function (d) {
    const dest = abiertos[d.TRASLADO_ID];
    if (!dest || (sedes && sedes.indexOf(dest) < 0)) return;
    const c = txt_(d.CODIGO);
    r[c] = r[c] || {};
    r[c][dest] = (r[c][dest] || 0) + num_(d.CANT_ENVIADA);
  });
  return r;
}

/** Ficha completa de un artículo con precio sugerido por modalidad. */
function getArticulo(token, codigo) {
  const ses = sesion_(token);
  exigir_(ses, 'buscar');
  const a = buscarArticulo_(codigo);
  if (!a) throw new Error('No existe el artículo ' + codigo);
  const out = {};
  TABLAS.ARTICULOS.forEach(function (k) { out[k] = a[k] instanceof Date ? fechaTxt_(a[k]) : a[k]; });
  if (!puede_(ses, 'ver_costos')) { CAMPOS_COSTO.concat(['COSTO_ANT']).forEach(function (k) { delete out[k]; }); }
  else out.SUGERIDOS = preciosSugeridos_(txt_(a.PROVEEDOR), num_(a.COSTO_ACT));
  return out;
}

function buscarArticulo_(codigo) {
  codigo = txt_(codigo);
  const sh = hoja_('ARTICULOS');
  const f = sh.getRange(2, 1, Math.max(1, sh.getLastRow() - 1), 1).createTextFinder(codigo).matchEntireCell(true).findNext();
  if (!f) return null;
  const h = encabezados_(sh);
  const r = sh.getRange(f.getRow(), 1, 1, h.length).getValues()[0];
  const o = { _fila: f.getRow() };
  h.forEach(function (k, i) { o[k] = r[i]; });
  return o;
}

/** Precio sugerido = costo × REPOSICION × IMPLICITO × MARGEN × IVA (por modalidad). */
function preciosSugeridos_(proveedor, costo) {
  const prov = objetos_('PROVEEDORES').find(function (p) { return txt_(p.NOMBRE).toUpperCase() === proveedor.toUpperCase(); });
  const cfgs = prov ? objetos_('CONFIG_PRECIO').filter(function (c) { return String(c.PROVEEDOR_ID) === String(prov.ID); }) : [];
  const normal = cfgs.find(function (c) { return c.MODALIDAD === 'NORMAL'; });
  const res = {};
  config_('MODALIDADES_PRECIO', 'NORMAL,USDT,DOLAR').split(',').forEach(function (m) {
    const c = cfgs.find(function (x) { return x.MODALIDAD === m; }) || normal;
    if (!c) return;
    const repos = costo * num_(c.REPOSICION);
    res[m] = {
      costoRepos: redondear_(repos),
      precio: redondear_(repos * num_(c.IMPLICITO) * num_(c.MARGEN) * num_(c.IVA)),
      factores: [num_(c.REPOSICION), num_(c.IMPLICITO), num_(c.MARGEN), num_(c.IVA)],
      propia: c.MODALIDAD === m,
    };
  });
  return res;
}

/** Crea o edita un artículo. El precio es manual; el sugerido solo se muestra. */
function guardarArticulo(token, datos, esNuevo) {
  const ses = sesion_(token);
  exigir_(ses, 'articulo_editar');
  const codigo = txt_(datos.CODIGO);
  if (!codigo) throw new Error('El código es obligatorio.');
  if ((esNuevo || datos.ARTICULO !== undefined) && !txt_(datos.ARTICULO)) throw new Error('La descripción es obligatoria.');
  return conLock_(function () {
    const actual = buscarArticulo_(codigo);
    if (esNuevo && actual) throw new Error('Ya existe un artículo con el código ' + codigo);
    if (!esNuevo && !actual) throw new Error('No existe el artículo ' + codigo);
    const editables = ['CODIGO_RCH', 'ARTICULO', 'APLICACION', 'MEDIDAS', 'OBSERVACIONES', 'PROVEEDOR', 'CATEGORIA', 'COSTO_ACT', 'COSTO_REPOS', 'PRECIO', 'ACTIVO'];
    const cambios = {};
    editables.forEach(function (k) {
      if (datos[k] === undefined) return;
      let val = ['COSTO_ACT', 'COSTO_REPOS', 'PRECIO'].indexOf(k) >= 0 ? num_(datos[k]) : k === 'ACTIVO' ? bool_(datos[k]) : txt_(datos[k]).toUpperCase();
      if (k === 'CODIGO_RCH') val = txt_(datos[k]).toUpperCase();
      if (actual && String(actual[k]) === String(val)) return;
      cambios[k] = val;
    });
    if (actual) {
      if (cambios.PRECIO !== undefined) cambios.PRECIO_ANT = num_(actual.PRECIO);
      if (cambios.COSTO_ACT !== undefined) cambios.COSTO_ANT = num_(actual.COSTO_ACT);
      if (!Object.keys(cambios).length) return { codigo: codigo, sinCambios: true };
      cambios.ACTUALIZADO = new Date(); cambios.ACTUALIZADO_POR = ses.usuario;
      actualizarFila_('ARTICULOS', actual._fila, cambios);
      const antes = {}; Object.keys(cambios).forEach(function (k) { antes[k] = actual[k]; });
      auditar_(ses, 'INVENTARIO', 'EDITAR_ARTICULO', codigo, { antes: antes, despues: cambios });
    } else {
      const nuevo = { CODIGO: codigo, ACTIVO: true, ACTUALIZADO: new Date(), ACTUALIZADO_POR: ses.usuario };
      Object.keys(cambios).forEach(function (k) { nuevo[k] = cambios[k]; });
      agregar_('ARTICULOS', [nuevo]);
      const sedes = encabezados_(hoja_('EXISTENCIAS')).slice(1);
      const ex = { CODIGO: codigo }; sedes.forEach(function (s) { ex[s] = 0; });
      agregar_('EXISTENCIAS', [ex]);
      auditar_(ses, 'INVENTARIO', 'CREAR_ARTICULO', codigo, nuevo);
    }
    tocarCatalogo_();
    return { codigo: codigo };
  });
}

/* ───────────────────────── Movimientos de stock (único punto de escritura) ───────────────────────── */

/**
 * Aplica movimientos y escribe el kárdex. Llamar SIEMPRE dentro de conLock_.
 * movs: [{codigo, sede, cantidad (+entrada / -salida), tipo, documento, costo, obs}]
 */
function moverStock_(movs, ses) {
  if (!movs.length) return [];
  const sh = hoja_('EXISTENCIAS');
  const h = encabezados_(sh);
  const codigos = sh.getRange(2, 1, Math.max(1, sh.getLastRow() - 1), 1).getValues().map(function (r) { return txt_(r[0]); });
  const fila = {};
  codigos.forEach(function (c, i) { if (c && fila[c] === undefined) fila[c] = i + 2; });
  const permitirNeg = config_('PERMITIR_STOCK_NEGATIVO', 'NO') === 'SI';

  // Acumula por celda para validar el saldo final antes de escribir.
  const celdas = {};
  movs.forEach(function (m) {
    const col = h.indexOf(m.sede);
    if (col < 0) throw new Error('La sede ' + m.sede + ' no existe en EXISTENCIAS.');
    if (fila[m.codigo] === undefined) throw new Error('El artículo ' + m.codigo + ' no tiene registro de existencias.');
    const k = m.codigo + '|' + m.sede;
    if (!celdas[k]) {
      const r = sh.getRange(fila[m.codigo], col + 1);
      celdas[k] = { rango: r, saldo: num_(r.getValue()) };
    }
    celdas[k].saldo += num_(m.cantidad);
    m._saldo = celdas[k].saldo;
    // Solo las salidas pueden dejar el saldo en negativo (las entradas sobre un saldo negativo heredado se permiten).
    if (!permitirNeg && num_(m.cantidad) < 0 && celdas[k].saldo < 0) {
      throw new Error('Existencia insuficiente de ' + m.codigo + ' en ' + m.sede + ' (quedaría en ' + celdas[k].saldo + ').');
    }
  });
  Object.keys(celdas).forEach(function (k) { celdas[k].rango.setValue(celdas[k].saldo); });

  const ahora = new Date();
  const base = siguiente_('KARDEX') - 1;
  PropertiesService.getScriptProperties().setProperty('SEQ_KARDEX', String(base + movs.length));
  agregar_('KARDEX', movs.map(function (m, i) {
    const q = num_(m.cantidad);
    return {
      ID: base + i + 1, FECHA: ahora, CODIGO: m.codigo, SEDE: m.sede, TIPO: m.tipo, DOCUMENTO: m.documento || '',
      ENTRADA: q > 0 ? q : 0, SALIDA: q < 0 ? -q : 0, SALDO: m._saldo, COSTO: num_(m.costo),
      USUARIO: ses.usuario, OBSERVACION: m.obs || '',
    };
  }));
  return movs;
}

/** Kárdex de un artículo (opcionalmente de una sede). */
function getKardex(token, codigo, sede) {
  const ses = sesion_(token);
  exigir_(ses, 'kardex');
  codigo = txt_(codigo);
  const sh = hoja_('KARDEX');
  if (sh.getLastRow() < 2) return [];
  const h = encabezados_(sh);
  const col = h.indexOf('CODIGO') + 1;
  const celdas = sh.getRange(2, col, sh.getLastRow() - 1, 1).createTextFinder(codigo).matchEntireCell(true).findAll();
  const verCosto = puede_(ses, 'ver_costos');
  return celdas.map(function (c) {
    const r = sh.getRange(c.getRow(), 1, 1, h.length).getValues()[0];
    const o = {}; h.forEach(function (k, i) { o[k] = r[i] instanceof Date ? fechaTxt_(r[i]) : r[i]; });
    if (!verCosto) delete o.COSTO;
    return o;
  }).filter(function (o) {
    if (sede && o.SEDE !== sede) return false;
    return ses.verOtras || tieneSede_(ses, o.SEDE);
  });
}

function listarProveedores(token) {
  sesion_(token);
  return objetos_('PROVEEDORES').filter(function (p) { return p.ACTIVO !== false; })
    .map(function (p) { return txt_(p.NOMBRE); }).sort();
}

function listarCategorias(token) {
  sesion_(token);
  return objetos_('CATEGORIAS').map(function (c) { return txt_(c.NOMBRE); }).filter(String).sort();
}
