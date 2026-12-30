/**
 * ERP Repuestos Chinos v2 — Catálogo: proveedores, artículos, ítems por proveedor, costos y precios dobles.
 *
 *  ARTÍCULO (código interno RCH…): descripción, aplicación, medida, categoría, observación.
 *  ÍTEM = artículo + proveedor: código del proveedor, Costo 1/2, Precio 1/2 y existencias propias.
 *
 *  Costo 1  = costo de la factura en $ (con descuento e IVA prorrateados).
 *  Costo 2  = Costo 1 × implícito del proveedor (si se le aplica; si no, igual a Costo 1).
 *  Precio 1 = se cobra cuando el cliente paga en divisas · sugerido = Costo 1 × reposición × margen 1 × IVA venta.
 *  Precio 2 = se cobra cuando paga en bolívares        · sugerido = Costo 2 × reposición × margen 2 × IVA venta.
 */

/* ───────────────────────── Proveedores ───────────────────────── */

function proveedorObj_(p) {
  return {
    nombre: txt_(p.NOMBRE), razon: txt_(p.RAZON_SOCIAL), rif: txt_(p.RIF), color: txt_(p.COLOR) || '#475569',
    reposicion: num_(p.REPOSICION) || 1, aplicaImplicito: bool_(p.APLICA_IMPLICITO), implicito: num_(p.IMPLICITO) || 1,
    margen1: num_(p.MARGEN_1) || 1, margen2: num_(p.MARGEN_2) || 1, ivaVenta: num_(p.IVA_VENTA) || 1,
    ivaCompras: num_(p.IVA_COMPRAS), descuentoCompras: num_(p.DESCUENTO_COMPRAS), diasCredito: num_(p.DIAS_CREDITO),
    descuentoCompras2: num_(p.DESCUENTO_COMPRAS_2), docCompra: txt_(p.DOC_COMPRA).toUpperCase() === 'NOTA' ? 'NOTA' : 'FACTURA',
    activo: p.ACTIVO === '' ? true : bool_(p.ACTIVO), observacion: txt_(p.OBSERVACION), telefono: txt_(p.TELEFONO),
  };
}

function proveedores_() {
  const c = CacheService.getScriptCache();
  const r = c.get('PROVEEDORES');
  if (r) return JSON.parse(r);
  const lista = Repo.filas('PROVEEDORES').filter(function (p) { return txt_(p.NOMBRE); }).map(proveedorObj_)
    .sort(function (a, b) { return a.nombre.localeCompare(b.nombre); });
  c.put('PROVEEDORES', JSON.stringify(lista), 600);
  return lista;
}

function proveedor_(nombre) {
  nombre = txt_(nombre).toUpperCase().replace(/\s+/g, ' ');
  return proveedores_().find(function (p) { return p.nombre === nombre; }) || null;
}

/** Lista para pantallas. Los factores de precio solo se envían a quien ve costos o configura proveedores. */
function listarProveedores(token) {
  const ses = sesion_(token);
  const ver = puede_(ses, 'ver_costos') || puede_(ses, 'proveedores');
  return proveedores_().map(function (p) {
    if (ver) return p;
    return { nombre: p.nombre, color: p.color, activo: p.activo, ivaCompras: p.ivaCompras, descuentoCompras: p.descuentoCompras, diasCredito: p.diasCredito,
      descuentoCompras2: p.descuentoCompras2, docCompra: p.docCompra, telefono: p.telefono };
  });
}

function guardarProveedor(token, d, esNuevo) {
  const ses = sesion_(token);
  exigir_(ses, 'proveedores');
  const nombre = txt_(d.nombre).toUpperCase().replace(/\s+/g, ' ');
  if (!nombre) throw new Error('El nombre del proveedor es obligatorio.');
  const color = txt_(d.color) || COLORES_PROVEEDOR[proveedores_().length % COLORES_PROVEEDOR.length];
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error('Color inválido (usa el formato #RRGGBB).');
  const pos = function (k, v) { const n = num_(v); if (!(n > 0)) throw new Error(k + ' debe ser mayor a cero.'); return n; };
  const cambios = {
    RAZON_SOCIAL: txt_(d.razon), RIF: txt_(d.rif).toUpperCase(), COLOR: color.toLowerCase(),
    REPOSICION: pos('Reposición', d.reposicion === undefined ? 1 : d.reposicion),
    APLICA_IMPLICITO: bool_(d.aplicaImplicito), IMPLICITO: pos('Implícito', d.implicito === undefined ? 1 : d.implicito),
    MARGEN_1: pos('Margen 1', d.margen1 === undefined ? 1 : d.margen1), MARGEN_2: pos('Margen 2', d.margen2 === undefined ? 1 : d.margen2),
    IVA_VENTA: pos('IVA de venta', d.ivaVenta === undefined ? 1 : d.ivaVenta),
    IVA_COMPRAS: Math.max(0, num_(d.ivaCompras)), DESCUENTO_COMPRAS: Math.max(0, num_(d.descuentoCompras)),
    DESCUENTO_COMPRAS_2: Math.max(0, num_(d.descuentoCompras2)), DOC_COMPRA: txt_(d.docCompra).toUpperCase() === 'NOTA' ? 'NOTA' : 'FACTURA',
    DIAS_CREDITO: Math.max(0, Math.floor(num_(d.diasCredito))), ACTIVO: d.activo === undefined ? true : bool_(d.activo), OBSERVACION: txt_(d.observacion),
  };
  if (d.telefono !== undefined) {
    if (txt_(d.telefono) && !telefonoWa_(d.telefono)) throw new Error('El teléfono de WhatsApp no es válido. Ejemplo: 0414-1234567.');
    asegurarWhatsapp_();
    cambios.TELEFONO = txt_(d.telefono);
  }
  if (cambios.DESCUENTO_COMPRAS >= 100 || cambios.DESCUENTO_COMPRAS_2 >= 100) throw new Error('El descuento debe ser menor a 100 %.');
  return conLock_(function () {
    const p = Repo.buscar('PROVEEDORES', 'NOMBRE', nombre);
    if (esNuevo && p) throw new Error('Ya existe el proveedor ' + nombre + '.');
    if (!esNuevo && !p) throw new Error('No existe el proveedor ' + nombre + '.');
    if (p) Repo.actualizar('PROVEEDORES', p._fila, cambios);
    else { cambios.NOMBRE = nombre; Repo.insertar('PROVEEDORES', [cambios]); }
    limpiarCaches_();
    tocarCatalogo_();
    auditar_(ses, 'CATALOGO', esNuevo ? 'CREAR_PROVEEDOR' : 'EDITAR_PROVEEDOR', nombre, cambios);
    return proveedor_(nombre);
  });
}

/* ───────────────────────── Cálculo de costos y precios ───────────────────────── */

/** Costo 2, reposición y precios sugeridos a partir del Costo 1 y la configuración del proveedor. */
function calcularPrecios_(prov, costo1) {
  prov = prov || { reposicion: 1, aplicaImplicito: false, implicito: 1, margen1: 1, margen2: 1, ivaVenta: 1 };
  const imp = prov.aplicaImplicito ? prov.implicito : 1;
  const c2 = costo1 * imp;
  return {
    costo1: redondear_(costo1, 4), costo2: redondear_(c2, 4), costoRepos: redondear_(costo1 * prov.reposicion, 4), implicito: imp,
    sugerido1: redondear_(costo1 * prov.reposicion * prov.margen1 * prov.ivaVenta),
    sugerido2: redondear_(c2 * prov.reposicion * prov.margen2 * prov.ivaVenta),
  };
}

/** Precios sugeridos para un costo con las condiciones del proveedor (al crear un artículo o cambiar su costo a mano). */
function sugeridosPrecio(token, proveedor, costo1) {
  const ses = sesion_(token);
  exigir_(ses, 'ver_costos');
  const prov = proveedor_(proveedor);
  if (!prov) throw new Error('El proveedor ' + txt_(proveedor) + ' no existe.');
  const c = num_(costo1);
  if (!(c > 0)) throw new Error('Indica el Costo 1.');
  const r = calcularPrecios_(prov, c);
  r.proveedor = prov.nombre;
  return r;
}

/* ───────────────────────── Catálogo para el navegador ───────────────────────── */

function versionCatalogo_() { return PropertiesService.getScriptProperties().getProperty('CATALOGO_VERSION') || '0'; }
function tocarCatalogo_() { PropertiesService.getScriptProperties().setProperty('CATALOGO_VERSION', String(Date.now())); }

const CAMPOS_CATALOGO = ['ID', 'CI', 'CP', 'PROV', 'DESC', 'APL', 'MED', 'CAT', 'OBS', 'P1', 'P2'];
const CAMPOS_COSTO = ['C1', 'C2'];

/**
 * Catálogo compacto de ítems activos: {version, campos, filas:[[...]]}.
 * El navegador lo guarda y solo lo vuelve a pedir cuando cambia la versión.
 */
function getCatalogo(token, versionCliente) {
  const ses = sesion_(token);
  exigir_(ses, 'buscar');
  const costos = puede_(ses, 'ver_costos');
  const version = versionCatalogo_() + (costos ? 'c' : '');
  if (versionCliente && versionCliente === version) return { version: version, sinCambios: true };
  const arts = {};
  Repo.filas('ARTICULOS').forEach(function (a) { if (a.ACTIVO !== false && txt_(a.CODIGO_INTERNO)) arts[txt_(a.CODIGO_INTERNO)] = a; });
  const filas = [];
  Repo.filas('ITEMS').forEach(function (i) {
    const a = arts[txt_(i.CODIGO_INTERNO)];
    if (!a || i.ACTIVO === false) return;
    const f = [num_(i.ID), txt_(i.CODIGO_INTERNO), txt_(i.CODIGO_PROVEEDOR), txt_(i.PROVEEDOR), txt_(a.DESCRIPCION), txt_(a.APLICACION),
      txt_(a.MEDIDA), txt_(a.CATEGORIA), txt_(a.OBSERVACION), redondear_(num_(i.PRECIO_1)), redondear_(num_(i.PRECIO_2))];
    if (costos) f.push(redondear_(num_(i.COSTO_1), 4), redondear_(num_(i.COSTO_2), 4));
    filas.push(f);
  });
  filas.sort(function (a, b) { return a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[3] < b[3] ? -1 : 1; });
  return { version: version, campos: CAMPOS_CATALOGO.concat(costos ? CAMPOS_COSTO : []), filas: filas };
}

/** Ítems por ID con los datos de su artículo: {id: {...fila ITEMS, art: {...}}}. */
function itemsPorId_(ids) {
  const buscados = {};
  (ids || []).forEach(function (x) { buscados[String(num_(x))] = true; });
  const res = {};
  Repo.filas('ITEMS').forEach(function (i) { if (buscados[String(num_(i.ID))]) res[String(num_(i.ID))] = i; });
  const cis = {};
  Object.keys(res).forEach(function (k) { cis[txt_(res[k].CODIGO_INTERNO)] = true; });
  const arts = {};
  Repo.filas('ARTICULOS').forEach(function (a) { if (cis[txt_(a.CODIGO_INTERNO)]) arts[txt_(a.CODIGO_INTERNO)] = a; });
  Object.keys(res).forEach(function (k) { res[k].art = arts[txt_(res[k].CODIGO_INTERNO)] || {}; });
  return res;
}

function itemResumen_(i, verCostos) {
  const r = {
    id: num_(i.ID), codigoInterno: txt_(i.CODIGO_INTERNO), proveedor: txt_(i.PROVEEDOR), codigoProveedor: txt_(i.CODIGO_PROVEEDOR),
    descripcion: txt_((i.art || {}).DESCRIPCION), aplicacion: txt_((i.art || {}).APLICACION),
    precio1: num_(i.PRECIO_1), precio2: num_(i.PRECIO_2), activo: i.ACTIVO !== false,
  };
  if (verCostos) Object.assign(r, { costo1: num_(i.COSTO_1), costo2: num_(i.COSTO_2), costoRepos: num_(i.COSTO_REPOS), costoAnterior: num_(i.COSTO_ANT), fechaCosto: diaTxt_(i.FECHA_COSTO) });
  return r;
}

/** Ficha completa: artículo, sus ítems (uno por proveedor) con sugeridos e histórico de precios. */
function getArticulo(token, codigoInterno) {
  const ses = sesion_(token);
  exigir_(ses, 'buscar');
  const ci = txt_(codigoInterno).toUpperCase();
  const a = Repo.buscar('ARTICULOS', 'CODIGO_INTERNO', ci);
  if (!a) throw new Error('No existe el artículo ' + ci + '.');
  const verCostos = puede_(ses, 'ver_costos');
  const items = Repo.buscarTodos('ITEMS', 'CODIGO_INTERNO', ci).map(function (i) {
    i.art = a;
    const r = itemResumen_(i, verCostos);
    const p = proveedor_(r.proveedor);
    r.color = p ? p.color : '#475569';
    if (verCostos) r.sugerido = calcularPrecios_(p, r.costo1);
    return r;
  });
  const ids = {}; items.forEach(function (i) { ids[i.id] = i; });
  const historial = Repo.filas('HIST_PRECIOS').filter(function (h) {
    return ids[num_(h.ITEM_ID)] && (verCostos || txt_(h.CAMPO) !== 'COSTO_1');
  }).slice(-40).reverse().map(function (h) {
    const it = ids[num_(h.ITEM_ID)];
    return { fecha: fechaTxt_(h.FECHA), itemId: num_(h.ITEM_ID), proveedor: it.proveedor, campo: txt_(h.CAMPO), anterior: num_(h.ANTERIOR),
      nuevo: num_(h.NUEVO), variacion: h.VARIACION_PCT === '' ? null : num_(h.VARIACION_PCT), documento: txt_(h.DOCUMENTO), usuario: txt_(h.USUARIO) };
  });
  return {
    codigoInterno: ci, descripcion: txt_(a.DESCRIPCION), aplicacion: txt_(a.APLICACION), medida: txt_(a.MEDIDA), categoria: txt_(a.CATEGORIA),
    observacion: txt_(a.OBSERVACION), activo: a.ACTIVO !== false, actualizado: fechaTxt_(a.ACTUALIZADO), actualizadoPor: txt_(a.ACTUALIZADO_POR),
    items: items, historial: historial, verCostos: verCostos,
  };
}

/* ───────────────────────── Altas y cambios ───────────────────────── */

/** Crear exige «crea productos» (o modificar); cambiar uno existente exige «modifica productos». */
function exigirProducto_(ses, esNuevo) {
  if (esNuevo) exigirAlguno_(ses, ['articulo_crear', 'articulo_editar']);
  else exigir_(ses, 'articulo_editar');
}

function nuevoCodigoInterno_() { return 'RCH' + ('000000' + Repo.siguiente('CODIGO_INTERNO')).slice(-6); }

/** Crea o edita un artículo. Al crearlo se puede incluir su primer ítem: d.item = {proveedor, codigoProveedor, costo1, precio1, precio2}. */
function guardarArticulo(token, d, esNuevo) {
  const ses = sesion_(token);
  exigirProducto_(ses, esNuevo);
  const datos = {
    DESCRIPCION: txt_(d.descripcion).toUpperCase(), APLICACION: txt_(d.aplicacion).toUpperCase(), MEDIDA: txt_(d.medida),
    CATEGORIA: txt_(d.categoria).toUpperCase(), OBSERVACION: txt_(d.observacion), ACTIVO: d.activo === undefined ? true : bool_(d.activo),
  };
  if (!datos.DESCRIPCION) throw new Error('La descripción es obligatoria.');
  return conLock_(function () {
    let ci = txt_(d.codigoInterno).toUpperCase();
    if (esNuevo) {
      if (!ci) ci = nuevoCodigoInterno_();
      if (Repo.buscar('ARTICULOS', 'CODIGO_INTERNO', ci)) throw new Error('Ya existe el artículo ' + ci + '.');
      if (d.item) validarItem_(d.item, null);
      Repo.insertar('ARTICULOS', [Object.assign({ CODIGO_INTERNO: ci, CREADO: new Date(), ACTUALIZADO: new Date(), ACTUALIZADO_POR: ses.usuario }, datos)]);
      if (datos.CATEGORIA) asegurarCategoria_(datos.CATEGORIA);
      auditar_(ses, 'CATALOGO', 'CREAR_ARTICULO', ci, datos);
      let item = null;
      if (d.item) item = crearItem_(ses, Object.assign({}, d.item, { codigoInterno: ci }));
      tocarCatalogo_();
      return { codigoInterno: ci, itemId: item ? item.id : null };
    }
    const a = Repo.buscar('ARTICULOS', 'CODIGO_INTERNO', ci);
    if (!a) throw new Error('No existe el artículo ' + ci + '.');
    const cambios = {}, antes = {};
    Object.keys(datos).forEach(function (k) { if (String(a[k]) !== String(datos[k])) { cambios[k] = datos[k]; antes[k] = a[k]; } });
    if (!Object.keys(cambios).length) return { codigoInterno: ci, sinCambios: true };
    cambios.ACTUALIZADO = new Date(); cambios.ACTUALIZADO_POR = ses.usuario;
    Repo.actualizar('ARTICULOS', a._fila, cambios);
    if (datos.CATEGORIA) asegurarCategoria_(datos.CATEGORIA);
    auditar_(ses, 'CATALOGO', 'EDITAR_ARTICULO', ci, { antes: antes, despues: cambios });
    tocarCatalogo_();
    return { codigoInterno: ci };
  });
}

function asegurarCategoria_(nombre) {
  if (!Repo.buscar('CATEGORIAS', 'NOMBRE', nombre)) Repo.insertar('CATEGORIAS', [{ NOMBRE: nombre }]);
}

function validarItem_(d, idActual) {
  const prov = proveedor_(d.proveedor);
  if (!prov) throw new Error('El proveedor ' + txt_(d.proveedor) + ' no existe. Créalo en Configuración → Proveedores.');
  const cp = txt_(d.codigoProveedor).toUpperCase();
  if (!cp) throw new Error('El código del proveedor es obligatorio.');
  const dup = Repo.buscarTodos('ITEMS', 'CODIGO_PROVEEDOR', cp).find(function (i) {
    return txt_(i.PROVEEDOR) === prov.nombre && String(num_(i.ID)) !== String(idActual);
  });
  if (dup) throw new Error('El código ' + cp + ' de ' + prov.nombre + ' ya está registrado en el artículo ' + dup.CODIGO_INTERNO + '.');
  ['costo1', 'precio1', 'precio2'].forEach(function (k) { if (d[k] !== undefined && d[k] !== '' && num_(d[k]) < 0) throw new Error('Los costos y precios no pueden ser negativos.'); });
  return { prov: prov, cp: cp };
}

/** Crea el ítem (artículo + proveedor) con existencia 0 en todos los almacenes. Llamar dentro de conLock_. */
function crearItem_(ses, d) {
  const v = validarItem_(d, null);
  const calc = calcularPrecios_(v.prov, num_(d.costo1));
  const id = Repo.siguiente('ITEM');
  const p1 = d.precio1 === undefined || d.precio1 === '' ? calc.sugerido1 : redondear_(num_(d.precio1));
  const p2 = d.precio2 === undefined || d.precio2 === '' ? calc.sugerido2 : redondear_(num_(d.precio2));
  Repo.insertar('ITEMS', [{
    ID: id, CODIGO_INTERNO: txt_(d.codigoInterno).toUpperCase(), PROVEEDOR: v.prov.nombre, CODIGO_PROVEEDOR: v.cp,
    COSTO_1: calc.costo1, COSTO_2: calc.costo2, COSTO_REPOS: calc.costoRepos, PRECIO_1: p1, PRECIO_2: p2, COSTO_ANT: 0,
    FECHA_COSTO: calc.costo1 ? new Date() : '', ACTIVO: true, ACTUALIZADO: new Date(), ACTUALIZADO_POR: ses.usuario,
  }]);
  const ex = { ITEM_ID: id };
  almacenes_().forEach(function (a) { ex[a] = 0; });
  Repo.insertar('EXISTENCIAS', [ex]);
  auditar_(ses, 'CATALOGO', 'CREAR_ITEM', txt_(d.codigoInterno) + '/' + v.prov.nombre, { id: id, codigo: v.cp, costo1: calc.costo1, precio1: p1, precio2: p2 });
  return { id: id };
}

/** Crea o edita un ítem. Editar el costo recalcula Costo 2 y reposición y deja histórico; los precios son manuales. */
function guardarItem(token, d, esNuevo) {
  const ses = sesion_(token);
  exigirProducto_(ses, esNuevo);
  return conLock_(function () {
    if (esNuevo) {
      if (!Repo.buscar('ARTICULOS', 'CODIGO_INTERNO', txt_(d.codigoInterno).toUpperCase())) throw new Error('No existe el artículo ' + d.codigoInterno + '.');
      const r = crearItem_(ses, d);
      tocarCatalogo_();
      return r;
    }
    const i = Repo.buscar('ITEMS', 'ID', num_(d.id));
    if (!i) throw new Error('No existe el ítem ' + d.id + '.');
    const v = validarItem_({ proveedor: i.PROVEEDOR, codigoProveedor: d.codigoProveedor === undefined ? i.CODIGO_PROVEEDOR : d.codigoProveedor,
      costo1: d.costo1, precio1: d.precio1, precio2: d.precio2 }, i.ID);
    const cambios = {};
    if (v.cp !== txt_(i.CODIGO_PROVEEDOR)) cambios.CODIGO_PROVEEDOR = v.cp;
    if (d.activo !== undefined && bool_(d.activo) !== (i.ACTIVO !== false)) cambios.ACTIVO = bool_(d.activo);
    const hist = [];
    if (d.costo1 !== undefined && d.costo1 !== '' && puede_(ses, 'ver_costos')) {
      const c1 = redondear_(num_(d.costo1), 4);
      if (Math.abs(c1 - num_(i.COSTO_1)) > 0.00001) {
        const calc = calcularPrecios_(v.prov, c1);
        Object.assign(cambios, { COSTO_ANT: num_(i.COSTO_1), COSTO_1: calc.costo1, COSTO_2: calc.costo2, COSTO_REPOS: calc.costoRepos, FECHA_COSTO: new Date() });
        hist.push({ campo: 'COSTO_1', anterior: num_(i.COSTO_1), nuevo: c1 });
      }
    }
    ['1', '2'].forEach(function (n) {
      const k = 'precio' + n, col = 'PRECIO_' + n;
      if (d[k] === undefined || d[k] === '') return;
      const p = redondear_(num_(d[k]));
      if (Math.abs(p - num_(i[col])) > 0.001) { cambios[col] = p; hist.push({ campo: col, anterior: num_(i[col]), nuevo: p }); }
    });
    if (!Object.keys(cambios).length) return { id: num_(i.ID), sinCambios: true };
    cambios.ACTUALIZADO = new Date(); cambios.ACTUALIZADO_POR = ses.usuario;
    Repo.actualizar('ITEMS', i._fila, cambios);
    registrarHistorial_(ses, hist.map(function (h) { return Object.assign(h, { itemId: num_(i.ID), documento: 'EDICION' }); }));
    auditar_(ses, 'CATALOGO', 'EDITAR_ITEM', txt_(i.CODIGO_INTERNO) + '/' + txt_(i.PROVEEDOR), cambios);
    tocarCatalogo_();
    return { id: num_(i.ID) };
  });
}

/** Lleva Precio 1 y Precio 2 al sugerido según el costo actual (p. ej. después de una compra). */
function aplicarPreciosSugeridos(token, ids) {
  const ses = sesion_(token);
  exigir_(ses, 'articulo_editar');
  return conLock_(function () {
    const items = itemsPorId_(ids);
    const hist = [];
    let n = 0;
    Object.keys(items).forEach(function (k) {
      const i = items[k];
      const calc = calcularPrecios_(proveedor_(i.PROVEEDOR), num_(i.COSTO_1));
      const cambios = {};
      if (Math.abs(calc.sugerido1 - num_(i.PRECIO_1)) > 0.001) { cambios.PRECIO_1 = calc.sugerido1; hist.push({ itemId: num_(i.ID), campo: 'PRECIO_1', anterior: num_(i.PRECIO_1), nuevo: calc.sugerido1, documento: 'SUGERIDO' }); }
      if (Math.abs(calc.sugerido2 - num_(i.PRECIO_2)) > 0.001) { cambios.PRECIO_2 = calc.sugerido2; hist.push({ itemId: num_(i.ID), campo: 'PRECIO_2', anterior: num_(i.PRECIO_2), nuevo: calc.sugerido2, documento: 'SUGERIDO' }); }
      if (!Object.keys(cambios).length) return;
      cambios.ACTUALIZADO = new Date(); cambios.ACTUALIZADO_POR = ses.usuario;
      Repo.actualizar('ITEMS', i._fila, cambios);
      n++;
    });
    registrarHistorial_(ses, hist);
    if (n) { tocarCatalogo_(); auditar_(ses, 'CATALOGO', 'PRECIOS_SUGERIDOS', '', { items: ids, cambiados: n }); }
    return { actualizados: n };
  });
}

/* ───────────────────────── Histórico de precios y alertas de costo ───────────────────────── */

/** hist: [{itemId, campo (COSTO_1|PRECIO_1|PRECIO_2), anterior, nuevo, documento}]. Los cambios de costo quedan como alerta pendiente. */
function registrarHistorial_(ses, hist) {
  if (!hist.length) return;
  const umbral = num_(config_('ALERTA_COSTO_PCT', '0'));
  const base = Repo.reservar('HIST_PRECIOS', hist.length);
  Repo.insertar('HIST_PRECIOS', hist.map(function (h, n) {
    const v = porcentaje_(h.nuevo, h.anterior);
    const alerta = h.campo === 'COSTO_1' && h.anterior > 0 && Math.abs(v || 0) >= umbral;
    return { ID: base + n + 1, FECHA: new Date(), ITEM_ID: h.itemId, CAMPO: h.campo, ANTERIOR: h.anterior, NUEVO: h.nuevo,
      VARIACION_PCT: v === null ? '' : v, DOCUMENTO: h.documento || '', USUARIO: ses.usuario, REVISADA: !alerta, REVISADA_POR: '' };
  }));
}

/** Alertas de costo (subió o bajó). filtro: {pendientes: true|false, limite} */
function listarAlertasCosto(token, filtro) {
  const ses = sesion_(token);
  exigir_(ses, 'alertas_costo');
  filtro = filtro || {};
  const filas = Repo.filas('HIST_PRECIOS').filter(function (h) {
    if (txt_(h.CAMPO) !== 'COSTO_1' || !(num_(h.ANTERIOR) > 0)) return false;
    return filtro.pendientes === false ? true : !bool_(h.REVISADA);
  }).reverse().slice(0, filtro.limite || 300);
  const items = itemsPorId_(filas.map(function (h) { return h.ITEM_ID; }));
  return filas.map(function (h) {
    const i = items[String(num_(h.ITEM_ID))] || { art: {} };
    const calc = calcularPrecios_(proveedor_(i.PROVEEDOR), num_(i.COSTO_1));
    return {
      id: num_(h.ID), fecha: fechaTxt_(h.FECHA), itemId: num_(h.ITEM_ID), codigoInterno: txt_(i.CODIGO_INTERNO), codigoProveedor: txt_(i.CODIGO_PROVEEDOR),
      proveedor: txt_(i.PROVEEDOR), descripcion: txt_(i.art.DESCRIPCION), anterior: num_(h.ANTERIOR), nuevo: num_(h.NUEVO),
      variacion: num_(h.VARIACION_PCT), documento: txt_(h.DOCUMENTO), usuario: txt_(h.USUARIO), revisada: bool_(h.REVISADA), revisadaPor: txt_(h.REVISADA_POR),
      precio1: num_(i.PRECIO_1), precio2: num_(i.PRECIO_2), sugerido1: calc.sugerido1, sugerido2: calc.sugerido2,
      bajoSugerido: num_(i.PRECIO_1) + 0.009 < calc.sugerido1 || num_(i.PRECIO_2) + 0.009 < calc.sugerido2,
    };
  });
}

function marcarAlertasRevisadas(token, ids) {
  const ses = sesion_(token);
  exigir_(ses, 'alertas_costo');
  const buscados = {}; (ids || []).forEach(function (x) { buscados[String(num_(x))] = true; });
  return conLock_(function () {
    let n = 0;
    Repo.filas('HIST_PRECIOS').forEach(function (h) {
      if (buscados[String(num_(h.ID))] && !bool_(h.REVISADA)) { Repo.actualizar('HIST_PRECIOS', h._fila, { REVISADA: true, REVISADA_POR: ses.usuario }); n++; }
    });
    auditar_(ses, 'CATALOGO', 'ALERTAS_REVISADAS', '', { ids: ids });
    return { revisadas: n };
  });
}

function listarCategorias(token) {
  sesion_(token);
  return Repo.filas('CATEGORIAS').map(function (c) { return txt_(c.NOMBRE); }).filter(String).sort();
}
