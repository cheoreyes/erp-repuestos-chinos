/**
 * ERP Repuestos Chinos v3.1 — Listas de precios de proveedores y pedidos a proveedores.
 *
 * Listas: llegan en Excel/CSV, desde las plataformas de los proveedores, en PDF o por WhatsApp. Se cargan
 * pegando lo copiado (Excel/PDF/WhatsApp) o subiendo un CSV; se elige una vez qué columna es código,
 * descripción y precio y el sistema recuerda ese formato por proveedor. Los códigos se emparejan con los
 * ítems del proveedor. La última lista de cada proveedor queda VIGENTE (se guarda también la anterior).
 *
 * Pedidos: se arman desde la existencia, las ventas de los últimos 90 días, las ventas perdidas y la lista
 * del proveedor. Al llegar la mercancía la compra se registra desde el pedido y este marca lo recibido.
 */

/* ───────────── Listas de precios ───────────── */

function claveCodigo_(s) { return txt_(s).toUpperCase().replace(/[\s\-.\/_]/g, ''); }

/** Texto pegado o CSV → matriz de celdas. Una sola columna = texto libre (PDF/WhatsApp). */
function matrizLista_(texto) {
  texto = String(texto || '').replace(/^\uFEFF/, '').replace(/\r/g, '');
  const lineas = texto.split('\n').filter(function (l) { return l.trim(); });
  if (!lineas.length) throw new Error('No hay datos: pega la lista o sube el archivo.');
  const muestra = lineas.slice(0, 20).join('\n');
  if ((muestra.match(/\t/g) || []).length >= lineas.slice(0, 20).length) return lineas.map(function (l) { return l.split('\t').map(function (x) { return x.trim(); }); });
  if ((muestra.match(/[;,]/g) || []).length >= lineas.slice(0, 20).length && /("|;|,\S)/.test(muestra)) return parsearCsv_(texto).map(function (f) { return f.map(function (x) { return txt_(x); }); });
  return lineas.map(function (l) { return [l.trim()]; });
}

/** Línea de texto libre: "COD-123  Pastilla de freno Chery  12,50" → [codigo, descripcion, precio]. */
function lineaLibre_(l) {
  const m = /^\s*([A-Za-z0-9][\w\-.\/]*)\s+[-–:·]?\s*(.+?)\s*[-–:·=]?\s*\$?\s*(\d[\d.,]*)\s*(\$|USD|US\$)?\s*$/i.exec(l);
  return m ? [m[1], m[2], m[3]] : null;
}

/** Adivina el formato: fila de encabezados y columnas de código, descripción y precio. */
function adivinarFormato_(m) {
  if (m.every(function (f) { return f.length === 1; })) return { libre: true, codigo: 0, descripcion: 1, precio: 2, desde: 0 };
  const busca = function (fila, re) { return fila.findIndex(function (x) { return re.test(txt_(x).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')); }); };
  for (let i = 0; i < Math.min(15, m.length); i++) {
    const c = busca(m[i], /^(COD|CODIGO|REF|REFERENCIA|N° PARTE|PARTE|SKU|ITEM)/), p = busca(m[i], /(PRECIO|COSTO|P\.?V|PVP|\$|USD|NETO)/);
    if (c >= 0 && p >= 0) return { codigo: c, descripcion: Math.max(0, busca(m[i], /(DESC|PRODUCTO|ARTICULO|NOMBRE|DETALLE)/)), precio: p, desde: i + 1 };
  }
  return { codigo: 0, descripcion: 1, precio: Math.max(0, m[0].length - 1), desde: 0 };
}

/** Convierte la matriz en filas {codigo, descripcion, precio} con el formato dado. */
function filasLista_(m, f) {
  const r = [], vistos = {};
  m.slice(num_(f.desde)).forEach(function (fila) {
    const x = f.libre ? lineaLibre_(fila[0]) : [fila[num_(f.codigo)], f.descripcion === '' || f.descripcion === null ? '' : fila[num_(f.descripcion)], fila[num_(f.precio)]];
    if (!x) return;
    const codigo = txt_(x[0]).toUpperCase(), precio = numeroTexto_(x[2]);
    if (!codigo || !(precio > 0)) return;
    const clave = claveCodigo_(codigo);
    if (vistos[clave]) return;
    vistos[clave] = 1;
    r.push({ codigo: codigo, clave: clave, descripcion: txt_(x[1]).slice(0, 200), precio: redondear_(precio, 4) });
  });
  return r;
}

/** Vista previa: cómo se leyó la lista, con el formato recordado del proveedor o uno adivinado. d: {proveedor, texto, formato?} */
function analizarListaProveedor(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'listas_proveedor');
  d = d || {};
  const prov = proveedor_(d.proveedor);
  if (!prov) throw new Error('Elige el proveedor.');
  const m = matrizLista_(d.texto);
  const fila = Repo.buscar('PROVEEDORES', 'NOMBRE', prov.nombre);
  let recordado = null;
  try { recordado = fila && txt_(fila.FORMATO_LISTA) ? JSON.parse(fila.FORMATO_LISTA) : null; } catch (e) { recordado = null; }
  const libre = m.every(function (f) { return f.length === 1; });
  const formato = d.formato || (recordado && !!recordado.libre === libre ? recordado : adivinarFormato_(m));
  const filas = filasLista_(m, formato);
  const items = itemsDeProveedor_(prov.nombre);
  return {
    proveedor: prov.nombre, columnas: Math.max.apply(null, m.slice(0, 50).map(function (f) { return f.length; })), lineas: m.length,
    muestraCruda: m.slice(0, 12), formato: formato, recordado: !!recordado, libre: libre,
    filas: filas.length, emparejadas: filas.filter(function (x) { return items[x.clave]; }).length, muestra: filas.slice(0, 15),
  };
}

/** {CLAVE de código de proveedor: fila de ITEMS} de un proveedor. */
function itemsDeProveedor_(proveedor) {
  const r = {};
  Repo.filas('ITEMS').forEach(function (i) { if (txt_(i.PROVEEDOR) === proveedor && txt_(i.CODIGO_PROVEEDOR)) r[claveCodigo_(i.CODIGO_PROVEEDOR)] = i; });
  return r;
}

/** Guarda la lista como vigente del proveedor. d: {proveedor, texto, formato, origen, observacion} */
function cargarListaProveedor(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'listas_proveedor');
  d = d || {};
  const prov = proveedor_(d.proveedor);
  if (!prov) throw new Error('Elige el proveedor.');
  const f = d.formato || {};
  const filas = filasLista_(matrizLista_(d.texto), f);
  if (!filas.length) throw new Error('No se encontró ninguna línea con código y precio. Revisa qué columna es cada dato.');
  const items = itemsDeProveedor_(prov.nombre);
  return conLock_(function () {
    const listas = Repo.filas('LISTAS_PROV').filter(function (l) { return txt_(l.PROVEEDOR) === prov.nombre; }).sort(function (a, b) { return num_(b.ID) - num_(a.ID); });
    // Se conservan la lista nueva y la anterior; las más viejas se borran para no llenar el libro.
    const borrar = listas.slice(1).map(function (l) { return num_(l.ID); });
    if (borrar.length) reescribirSin_('LISTAS_PROV_DET', Repo.filas('LISTAS_PROV_DET'), function (x) { return borrar.indexOf(num_(x.LISTA_ID)) >= 0; });
    listas.forEach(function (l) { if (bool_(l.VIGENTE)) Repo.actualizar('LISTAS_PROV', l._fila, { VIGENTE: false }); });
    const id = Repo.siguiente('LISTA_PROV');
    const det = filas.map(function (x) {
      const it = items[x.clave];
      return { LISTA_ID: id, PROVEEDOR: prov.nombre, CODIGO: x.codigo, CLAVE: x.clave, DESCRIPCION: x.descripcion, PRECIO: x.precio, ITEM_ID: it ? num_(it.ID) : '' };
    });
    const emp = det.filter(function (x) { return x.ITEM_ID; }).length;
    Repo.insertarLotes('LISTAS_PROV_DET', det);
    Repo.insertar('LISTAS_PROV', [{ ID: id, FECHA: new Date(), PROVEEDOR: prov.nombre, ORIGEN: txt_(d.origen) || 'PEGADO', FILAS: det.length, EMPAREJADAS: emp,
      USUARIO: ses.usuario, VIGENTE: true, OBSERVACION: txt_(d.observacion) }]);
    const fp = Repo.buscar('PROVEEDORES', 'NOMBRE', prov.nombre);
    if (fp) Repo.actualizar('PROVEEDORES', fp._fila, { FORMATO_LISTA: JSON.stringify({ libre: !!f.libre, codigo: num_(f.codigo), descripcion: f.descripcion === '' ? '' : num_(f.descripcion), precio: num_(f.precio), desde: num_(f.desde) }) });
    limpiarCaches_();
    // Ítems cuyo costo de lista difiere del Costo 1 actual (para revisar precios).
    const cambios = puede_(ses, 'ver_costos') ? det.filter(function (x) {
      const it = items[x.CLAVE];
      return it && num_(it.COSTO_1) > 0 && Math.abs(x.PRECIO - num_(it.COSTO_1)) / num_(it.COSTO_1) > 0.005;
    }).slice(0, 50).map(function (x) {
      const it = items[x.CLAVE];
      return { codigo: x.CODIGO, codigoInterno: txt_(it.CODIGO_INTERNO), costo1: num_(it.COSTO_1), lista: x.PRECIO, variacion: porcentaje_(x.PRECIO, num_(it.COSTO_1)) };
    }) : [];
    auditar_(ses, 'COMPRAS', 'LISTA_PROVEEDOR', prov.nombre, { filas: det.length, emparejadas: emp, origen: txt_(d.origen) });
    return { id: id, filas: det.length, emparejadas: emp, sinEmparejar: det.length - emp, cambios: cambios };
  });
}

/** Lista vigente por proveedor. */
function listasProveedores(token) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['listas_proveedor', 'pedido_proveedor', 'buscar']);
  const colores = {};
  proveedores_().forEach(function (p) { colores[p.nombre] = p.color; });
  const verNombre = puede_(ses, 'ver_proveedor');
  return Repo.filas('LISTAS_PROV').filter(function (l) { return bool_(l.VIGENTE); }).map(function (l) {
    return { id: num_(l.ID), proveedor: verNombre ? txt_(l.PROVEEDOR) : '', color: colores[txt_(l.PROVEEDOR)] || '#475569', fecha: diaTxt_(l.FECHA),
      dias: Math.floor((hoy0_() - new Date(fecha_(l.FECHA)).setHours(0, 0, 0, 0)) / 86400000), filas: num_(l.FILAS), emparejadas: num_(l.EMPAREJADAS),
      origen: txt_(l.ORIGEN), usuario: txt_(l.USUARIO), observacion: txt_(l.OBSERVACION) };
  }).sort(function (a, b) { return a.proveedor.localeCompare(b.proveedor); });
}

/**
 * Busca en las listas vigentes (código o palabras de la descripción; * separa términos).
 * Devuelve el precio sugerido de venta con la configuración del proveedor. El costo de lista solo con ver_costos.
 */
function buscarEnListas(token, texto, proveedor) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['buscar', 'listas_proveedor', 'pedido_proveedor']);
  const terminos = txt_(texto).toLowerCase().split(/[*\s]+/).filter(String);
  if (!terminos.length && !proveedor) return [];
  const vigentes = {};
  Repo.filas('LISTAS_PROV').forEach(function (l) { if (bool_(l.VIGENTE)) vigentes[num_(l.ID)] = l; });
  const costos = puede_(ses, 'ver_costos') || puede_(ses, 'pedido_proveedor'), verNombre = puede_(ses, 'ver_proveedor');
  const clave = claveCodigo_(texto).toLowerCase();
  const r = [];
  Repo.filas('LISTAS_PROV_DET').some(function (x) {
    const l = vigentes[num_(x.LISTA_ID)];
    if (!l || (proveedor && txt_(x.PROVEEDOR) !== proveedor)) return false;
    const t = (txt_(x.CODIGO) + ' ' + txt_(x.DESCRIPCION)).toLowerCase();
    if (terminos.length && !(clave.length >= 3 && txt_(x.CLAVE).toLowerCase().indexOf(clave) >= 0) && !terminos.every(function (w) { return t.indexOf(w) >= 0; })) return false;
    const prov = proveedor_(x.PROVEEDOR);
    const p = prov ? calcularPrecios_(prov, num_(x.PRECIO)) : { sugerido1: 0, sugerido2: 0 };
    const o = { proveedor: verNombre ? txt_(x.PROVEEDOR) : '', color: prov ? prov.color : '#475569', codigo: txt_(x.CODIGO), descripcion: txt_(x.DESCRIPCION),
      itemId: num_(x.ITEM_ID), sugerido1: p.sugerido1, sugerido2: p.sugerido2, fechaLista: diaTxt_(l.FECHA) };
    if (costos) o.precioLista = num_(x.PRECIO);
    r.push(o);
    return r.length >= 80;
  });
  return r;
}

/* ───────────── Pedidos a proveedores ───────────── */

const ESTADOS_PEDIDO = { BORRADOR: 'Borrador', ENVIADO: 'Enviado', RECIBIDO_PARCIAL: 'Recibido en parte', RECIBIDO: 'Recibido', CERRADO: 'Cerrado con faltantes', ANULADO: 'Anulado' };

/** v3.7 Entrega 9: columnas nuevas de pedidos (se crean solas si no se ejecutó instalar). */
function asegurarPedidos39_() {
  const c = CacheService.getScriptCache();
  if (c.get('PED39_OK')) return;
  const ss = Repo.libro();
  if (Repo.encabezados('PEDIDOS_PROV').indexOf('DE_PEDIDO') < 0) crearTabla_(ss, 'PEDIDOS_PROV', TABLAS.PEDIDOS_PROV, COLUMNAS_TEXTO.PEDIDOS_PROV);
  if (Repo.encabezados('PEDIDOS_PROV_DET').indexOf('PASADA_A') < 0) crearTabla_(ss, 'PEDIDOS_PROV_DET', TABLAS.PEDIDOS_PROV_DET, COLUMNAS_TEXTO.PEDIDOS_PROV_DET);
  c.put('PED39_OK', '1', 21600);
}

/**
 * Efectividad de un pedido: % de unidades despachadas sobre las pedidas (sin contar lo que llegó de más), % de artículos que
 * llegaron completos y lo que llegó sin pedirse. det: filas de PEDIDOS_PROV_DET.
 */
function efectividadPedido_(p, det) {
  const pedidas = det.reduce(function (s, x) { return s + num_(x.CANTIDAD); }, 0);
  const llegaron = det.reduce(function (s, x) { return s + Math.min(num_(x.RECIBIDA), num_(x.CANTIDAD)); }, 0);
  const completos = det.filter(function (x) { return num_(x.RECIBIDA) >= num_(x.CANTIDAD); }).length;
  return { pedidas: pedidas, despachadas: llegaron, negadas: Math.max(0, pedidas - llegaron), articulos: det.length, completos: completos,
    pctUnidades: pedidas ? redondear_(llegaron / pedidas * 100, 1) : 0, pctCompletos: det.length ? redondear_(completos / det.length * 100, 1) : 0,
    extraUnidades: num_(p.EXTRA_UNIDADES), extraArticulos: num_(p.EXTRA_ARTICULOS) };
}

/** Unidades vendidas por ítem en una tienda en los últimos `dias` (kárdex: ventas menos anulaciones y devoluciones). */
function ventasRecientes_(sede, dias) {
  const desde = sumarDias_(hoy0_(), -dias), r = {};
  Repo.anuales('KARDEX').filter(function (h) { return Number(h.slice(-4)) >= desde.getFullYear(); }).forEach(function (h) {
    Repo.filas(h).forEach(function (k) {
      if (txt_(k.ALMACEN) !== sede || fecha_(k.FECHA) < desde) return;
      const t = txt_(k.TIPO), id = num_(k.ITEM_ID);
      if (t === 'VENTA') r[id] = (r[id] || 0) + num_(k.SALIDA);
      else if (t === 'VENTA_ANULADA' || t === 'DEVOLUCION_VENTA') r[id] = (r[id] || 0) - num_(k.ENTRADA);
    });
  });
  return r;
}

/** Existencia de una tienda por ítem. */
function existenciasSede_(sede) {
  const v = Repo.hoja('EXISTENCIAS').getDataRange().getValues();
  const h = v.shift().map(String), c = h.indexOf(sede), r = {};
  if (c < 0) return r;
  v.forEach(function (f) { if (num_(f[0])) r[num_(f[0])] = num_(f[c]); });
  return r;
}

/** Sugerencia de pedido: ítems del proveedor con poca existencia frente a lo que se vende, o pedidos estando agotados. */
function sugerirPedido(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'pedido_proveedor');
  d = d || {};
  const sede = txt_(d.sede);
  exigirSede_(ses, sede);
  const prov = proveedor_(d.proveedor);
  if (!prov) throw new Error('Elige el proveedor.');
  const meses = num_(config_('PEDIDO_MESES_COBERTURA', '2')) || 2;
  const ventas = ventasRecientes_(sede, 90), exist = existenciasSede_(sede), perdidas = {};
  const desde = sumarDias_(hoy0_(), -60);
  Repo.filas('VENTAS_PERDIDAS').forEach(function (p) {
    if (txt_(p.SEDE) === sede && fecha_(p.FECHA) >= desde) perdidas[num_(p.ITEM_ID)] = (perdidas[num_(p.ITEM_ID)] || 0) + (num_(p.CANTIDAD) || 1);
  });
  const lista = {};
  const vig = Repo.filas('LISTAS_PROV').find(function (l) { return bool_(l.VIGENTE) && txt_(l.PROVEEDOR) === prov.nombre; });
  if (vig) Repo.buscarTodos('LISTAS_PROV_DET', 'LISTA_ID', num_(vig.ID)).forEach(function (x) { if (num_(x.ITEM_ID)) lista[num_(x.ITEM_ID)] = num_(x.PRECIO); });
  const items = Repo.filas('ITEMS').filter(function (i) { return txt_(i.PROVEEDOR) === prov.nombre && (i.ACTIVO === '' || bool_(i.ACTIVO)); });
  const info = itemsPorId_(items.map(function (i) { return num_(i.ID); }));
  const r = [];
  items.forEach(function (i) {
    const id = num_(i.ID), v90 = Math.max(0, ventas[id] || 0), per = perdidas[id] || 0, ex = exist[id] || 0;
    if (!v90 && !per) return;
    const objetivo = Math.ceil(v90 / 3 * meses) + per;
    const cant = Math.max(0, objetivo - Math.max(0, ex));
    if (cant <= 0) return;
    const it = info[String(id)] || { art: {} };
    r.push({ itemId: id, codigoInterno: txt_(i.CODIGO_INTERNO), codigo: txt_(i.CODIGO_PROVEEDOR), descripcion: txt_(it.art.DESCRIPCION), aplicacion: txt_(it.art.APLICACION),
      existencia: ex, vendidas90: v90, perdidas: per, cantidad: cant, precio: lista[id] || num_(i.COSTO_1) || 0, enLista: !!lista[id],
      origen: per && !ex ? 'VENTA_PERDIDA' : 'EXISTENCIA_BAJA' });
  });
  return { proveedor: prov.nombre, sede: sede, meses: meses, lista: vig ? diaTxt_(vig.FECHA) : '', lineas: r.sort(function (a, b) { return b.perdidas - a.perdidas || b.vendidas90 - a.vendidas90; }) };
}

function pedidoObj_(p) {
  return { id: num_(p.ID), numero: txt_(p.NUMERO), fecha: fechaTxt_(p.FECHA), sede: txt_(p.SEDE), proveedor: txt_(p.PROVEEDOR), estado: txt_(p.ESTADO),
    estadoTxt: ESTADOS_PEDIDO[txt_(p.ESTADO)] || txt_(p.ESTADO), usuario: txt_(p.USUARIO), observacion: txt_(p.OBSERVACION), total: num_(p.TOTAL),
    compras: txt_(p.COMPRAS), fechaEnvio: fechaTxt_(p.FECHA_ENVIO), motivoAnulacion: txt_(p.MOTIVO_ANULACION) };
}

/** Crea o actualiza un pedido en borrador. d: {id?, sede, proveedor, observacion, items:[{itemId?, codigo, descripcion, cantidad, precio, origen}]} */
function guardarPedido(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'pedido_proveedor');
  d = d || {};
  const sede = txt_(d.sede);
  exigirSede_(ses, sede);
  ses.sede = sede;
  const prov = proveedor_(d.proveedor);
  if (!prov) throw new Error('Elige el proveedor.');
  const lineas = [];
  (d.items || []).forEach(function (x) {
    const q = Math.floor(num_(x.cantidad));
    if (!(q > 0)) return;
    if (!num_(x.itemId) && !txt_(x.codigo) && !txt_(x.descripcion)) throw new Error('Cada línea necesita un artículo, el código del proveedor o la descripción.');
    lineas.push({ itemId: num_(x.itemId), codigo: txt_(x.codigo).toUpperCase(), descripcion: txt_(x.descripcion).slice(0, 200), cantidad: q,
      precio: redondear_(Math.max(0, num_(x.precio)), 4), origen: txt_(x.origen) || 'MANUAL' });
  });
  if (!lineas.length) throw new Error('El pedido no tiene artículos.');
  const info = itemsPorId_(lineas.filter(function (l) { return l.itemId; }).map(function (l) { return l.itemId; }));
  lineas.forEach(function (l) {
    if (!l.itemId) return;
    const it = info[String(l.itemId)];
    if (!it) throw new Error('No existe el ítem ' + l.itemId + '.');
    if (txt_(it.PROVEEDOR) !== prov.nombre) throw new Error('El artículo ' + etiquetaItem_(it) + ' es de otro proveedor.');
    l.codigo = l.codigo || txt_(it.CODIGO_PROVEEDOR);
    l.descripcion = l.descripcion || txt_(it.art.DESCRIPCION);
  });
  const total = redondear_(lineas.reduce(function (s, l) { return s + l.cantidad * l.precio; }, 0));
  return conLock_(function () {
    let id = num_(d.id), numero;
    if (id) {
      const p = Repo.buscar('PEDIDOS_PROV', 'ID', id);
      if (!p) throw new Error('El pedido no existe.');
      if (p.ESTADO !== 'BORRADOR') throw new Error('El pedido ' + p.NUMERO + ' ya se envió: no se puede modificar.');
      numero = txt_(p.NUMERO);
      Repo.actualizar('PEDIDOS_PROV', p._fila, { PROVEEDOR: prov.nombre, OBSERVACION: txt_(d.observacion), TOTAL: total });
      reescribirSin_('PEDIDOS_PROV_DET', Repo.filas('PEDIDOS_PROV_DET'), function (x) { return num_(x.PEDIDO_ID) === id; });
    } else {
      id = Repo.siguiente('PEDIDO_PROV');
      numero = correlativo_('PD', sede);
      Repo.insertar('PEDIDOS_PROV', [{ ID: id, NUMERO: numero, FECHA: new Date(), SEDE: sede, PROVEEDOR: prov.nombre, ESTADO: 'BORRADOR', USUARIO: ses.usuario,
        OBSERVACION: txt_(d.observacion), TOTAL: total, COMPRAS: '' }]);
    }
    Repo.insertar('PEDIDOS_PROV_DET', lineas.map(function (l) {
      return { PEDIDO_ID: id, ITEM_ID: l.itemId || '', CODIGO: l.codigo, DESCRIPCION: l.descripcion, CANTIDAD: l.cantidad, PRECIO: l.precio, RECIBIDA: 0, ORIGEN: l.origen };
    }));
    auditar_(ses, 'COMPRAS', d.id ? 'EDITAR_PEDIDO' : 'PEDIDO', numero, { proveedor: prov.nombre, lineas: lineas.length, total: total });
    return { id: id, numero: numero, total: total };
  });
}

function pedido_(id) {
  const p = Repo.buscar('PEDIDOS_PROV', 'ID', num_(id));
  if (!p) throw new Error('El pedido no existe.');
  return p;
}

/** Marca el pedido como enviado al proveedor (ya no se edita). */
function enviarPedido(token, id) {
  const ses = sesion_(token);
  exigir_(ses, 'pedido_proveedor');
  return conLock_(function () {
    const p = pedido_(id);
    exigirSede_(ses, txt_(p.SEDE));
    ses.sede = txt_(p.SEDE);
    if (p.ESTADO !== 'BORRADOR') throw new Error('El pedido ya fue enviado.');
    Repo.actualizar('PEDIDOS_PROV', p._fila, { ESTADO: 'ENVIADO', FECHA_ENVIO: new Date() });
    auditar_(ses, 'COMPRAS', 'ENVIAR_PEDIDO', txt_(p.NUMERO), {});
    return true;
  });
}

function anularPedido(token, id, motivo) {
  const ses = sesion_(token);
  exigir_(ses, 'pedido_proveedor');
  if (txt_(motivo).length < 5) throw new Error('Indica el motivo.');
  return conLock_(function () {
    const p = pedido_(id);
    exigirSede_(ses, txt_(p.SEDE));
    ses.sede = txt_(p.SEDE);
    if (['RECIBIDO', 'ANULADO', 'CERRADO'].indexOf(p.ESTADO) >= 0) throw new Error('El pedido está ' + ESTADOS_PEDIDO[p.ESTADO].toLowerCase() + '.');
    Repo.actualizar('PEDIDOS_PROV', p._fila, { ESTADO: 'ANULADO', ANULADO_POR: ses.usuario, MOTIVO_ANULACION: txt_(motivo) });
    auditar_(ses, 'COMPRAS', 'ANULAR_PEDIDO', txt_(p.NUMERO), { motivo: txt_(motivo) });
    return true;
  });
}

/** filtro: {sede, estado, proveedor, abiertos} */
function listarPedidos(token, filtro) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['pedido_proveedor', 'compra_registrar']);
  filtro = filtro || {};
  return Repo.filas('PEDIDOS_PROV').filter(function (p) {
    if (!visibleSede_(ses, txt_(p.SEDE))) return false;
    if (filtro.sede && p.SEDE !== filtro.sede) return false;
    if (filtro.estado && p.ESTADO !== filtro.estado) return false;
    if (filtro.proveedor && p.PROVEEDOR !== filtro.proveedor) return false;
    if (filtro.abiertos && ['ENVIADO', 'RECIBIDO_PARCIAL', 'BORRADOR'].indexOf(p.ESTADO) < 0) return false;
    return true;
  }).sort(function (a, b) { return num_(b.ID) - num_(a.ID); }).slice(0, 200).map(pedidoObj_);
}

function getPedido(token, id) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['pedido_proveedor', 'compra_registrar']);
  const p = pedido_(id);
  if (!visibleSede_(ses, txt_(p.SEDE))) throw new Error('No tienes acceso a los pedidos de ' + p.SEDE + '.');
  const r = pedidoObj_(p);
  const det = Repo.buscarTodos('PEDIDOS_PROV_DET', 'PEDIDO_ID', num_(id));
  const info = itemsPorId_(det.filter(function (x) { return num_(x.ITEM_ID); }).map(function (x) { return num_(x.ITEM_ID); }));
  r.items = det.map(function (x) {
    const it = info[String(num_(x.ITEM_ID))];
    const q = num_(x.CANTIDAD), rec = num_(x.RECIBIDA);
    return { itemId: num_(x.ITEM_ID), codigoInterno: it ? txt_(it.CODIGO_INTERNO) : '', codigo: txt_(x.CODIGO), descripcion: txt_(x.DESCRIPCION),
      aplicacion: it ? txt_(it.art.APLICACION) : '', cantidad: q, precio: num_(x.PRECIO), recibida: rec, faltante: Math.max(0, q - rec - num_(x.NEGADA)), origen: txt_(x.ORIGEN),
      negada: num_(x.NEGADA), pasadaA: txt_(x.PASADA_A) };
  });
  if (['RECIBIDO_PARCIAL', 'RECIBIDO', 'CERRADO'].indexOf(r.estado) >= 0) r.efectividad = efectividadPedido_(p, det);
  r.fechaRecepcion = fechaTxt_(p.FECHA_RECEPCION); r.pasadoA = txt_(p.PASADO_A); r.dePedido = txt_(p.DE_PEDIDO); r.motivoCierre = txt_(p.MOTIVO_CIERRE);
  const prov = proveedor_(r.proveedor);
  r.color = prov ? prov.color : '#475569';
  r.diasCredito = prov ? prov.diasCredito : 0;
  r.ivaCompras = prov ? prov.ivaCompras : 0;
  r.descuentoCompras = prov ? prov.descuentoCompras : 0;
  r.descuentoCompras2 = prov ? prov.descuentoCompras2 : 0;
  r.docCompra = prov ? prov.docCompra : 'FACTURA';
  const s = sedes_().find(function (x) { return x.codigo === r.sede; }) || {};
  r.sedeNombre = s.nombre || ''; r.sedeRazon = s.razon || ''; r.sedeRif = s.rif || '';
  r.empresa = config_('EMPRESA_NOMBRE', 'Repuestos Chinos');
  return r;
}

/** Antes de registrar una compra desde un pedido: mismo proveedor y tienda, y pedido abierto. */
function validarPedidoCompra_(pedidoId, proveedor, sede) {
  const p = pedido_(pedidoId);
  if (txt_(p.PROVEEDOR) !== proveedor) throw new Error('El pedido ' + p.NUMERO + ' es de ' + p.PROVEEDOR + '.');
  if (txt_(p.SEDE) !== sede) throw new Error('El pedido ' + p.NUMERO + ' es de la tienda ' + p.SEDE + '.');
  if (['ANULADO', 'RECIBIDO', 'CERRADO'].indexOf(p.ESTADO) >= 0) throw new Error('El pedido ' + p.NUMERO + ' está ' + ESTADOS_PEDIDO[p.ESTADO].toLowerCase() + '.');
}

/** La compra registrada desde un pedido marca lo recibido (dentro de conLock_). */
function recibirPedido_(ses, pedidoId, compraId, numeroCompra, lineas) {
  asegurarPedidos39_();
  const p = pedido_(pedidoId);
  const llego = {};
  lineas.forEach(function (l) { llego[l.itemId] = (llego[l.itemId] || 0) + l.cantidad; });
  const det = Repo.buscarTodos('PEDIDOS_PROV_DET', 'PEDIDO_ID', num_(pedidoId));
  det.forEach(function (x) {
    const id = num_(x.ITEM_ID);
    if (!id || !llego[id]) return;
    const toma = Math.min(llego[id], Math.max(0, num_(x.CANTIDAD) - num_(x.RECIBIDA))) || llego[id];
    x.RECIBIDA = num_(x.RECIBIDA) + toma;
    llego[id] -= toma;
    Repo.actualizar('PEDIDOS_PROV_DET', x._fila, { RECIBIDA: x.RECIBIDA });
  });
  // v3.7: lo que llegó sin estar en el pedido (artículos enviados que no se pidieron).
  const pedidos = {};
  det.forEach(function (x) { if (num_(x.ITEM_ID)) pedidos[num_(x.ITEM_ID)] = true; });
  const extra = Object.keys(llego).filter(function (k) { return !pedidos[k] && llego[k] > 0; });
  const completo = det.every(function (x) { return num_(x.RECIBIDA) + num_(x.NEGADA) >= num_(x.CANTIDAD); });
  Repo.actualizar('PEDIDOS_PROV', p._fila, { ESTADO: completo ? 'RECIBIDO' : 'RECIBIDO_PARCIAL', COMPRAS: [txt_(p.COMPRAS), numeroCompra].filter(String).join(', '),
    FECHA_ENVIO: p.FECHA_ENVIO || new Date(), FECHA_RECEPCION: new Date(),
    EXTRA_UNIDADES: num_(p.EXTRA_UNIDADES) + extra.reduce(function (s, k) { return s + llego[k]; }, 0), EXTRA_ARTICULOS: num_(p.EXTRA_ARTICULOS) + extra.length });
}

/** Ítems del pedido pendientes de recibir, listos para cargar la compra. */
function pedidoParaCompra(token, id) {
  const r = getPedido(token, id);
  r.pendientes = r.items.filter(function (x) { return x.faltante > 0; });
  return r;
}


/* ───────────── v3.7 Entrega 9: lo negado y la efectividad de los pedidos ───────────── */

function faltantesPedido_(id) {
  const p = pedido_(id);
  if (['ENVIADO', 'RECIBIDO_PARCIAL'].indexOf(txt_(p.ESTADO)) < 0) throw new Error('El pedido ' + p.NUMERO + ' está ' + (ESTADOS_PEDIDO[p.ESTADO] || p.ESTADO).toLowerCase() + ': no tiene faltantes abiertos.');
  const det = Repo.buscarTodos('PEDIDOS_PROV_DET', 'PEDIDO_ID', num_(id));
  const falt = det.filter(function (x) { return num_(x.CANTIDAD) - num_(x.RECIBIDA) - num_(x.NEGADA) > 0; });
  if (!falt.length) throw new Error('El pedido ' + p.NUMERO + ' no tiene faltantes.');
  return { p: p, det: det, falt: falt };
}

/** Lo que el proveedor no despachó queda negado y el pedido se cierra. */
function cerrarFaltantesPedido(token, id, motivo) {
  const ses = sesion_(token);
  exigir_(ses, 'pedido_proveedor');
  if (txt_(motivo).length < 5) throw new Error('Indica el motivo (ej. el proveedor no lo tiene).');
  asegurarPedidos39_();
  return conLock_(function () {
    const f = faltantesPedido_(id);
    exigirSede_(ses, txt_(f.p.SEDE)); ses.sede = txt_(f.p.SEDE);
    let n = 0;
    f.falt.forEach(function (x) { const q = num_(x.CANTIDAD) - num_(x.RECIBIDA) - num_(x.NEGADA); n += q; Repo.actualizar('PEDIDOS_PROV_DET', x._fila, { NEGADA: num_(x.NEGADA) + q }); });
    Repo.actualizar('PEDIDOS_PROV', f.p._fila, { ESTADO: 'CERRADO', CERRADO_POR: ses.usuario, MOTIVO_CIERRE: txt_(motivo) });
    auditar_(ses, 'COMPRAS', 'CERRAR_FALTANTES', txt_(f.p.NUMERO), { unidades: n, motivo: txt_(motivo) });
    return { numero: txt_(f.p.NUMERO), unidades: n };
  });
}

/**
 * Pasa lo negado a un pedido nuevo en borrador, al mismo proveedor o a otro. Con otro proveedor se busca el artículo equivalente
 * (mismo código RCH): si lo tiene, va ese ítem con su código y costo; si no, pasa con la descripción para completarlo a mano.
 * d: {id, proveedor}
 */
function pasarFaltantesPedido(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'pedido_proveedor');
  d = d || {};
  asegurarPedidos39_();
  const f = faltantesPedido_(d.id);
  const prov = proveedor_(d.proveedor || f.p.PROVEEDOR);
  if (!prov) throw new Error('Elige el proveedor.');
  const mismo = prov.nombre === txt_(f.p.PROVEEDOR);
  const info = itemsPorId_(f.falt.filter(function (x) { return num_(x.ITEM_ID); }).map(function (x) { return num_(x.ITEM_ID); }));
  const delProv = {};
  if (!mismo) Repo.filas('ITEMS').forEach(function (i) { if (txt_(i.PROVEEDOR) === prov.nombre && (i.ACTIVO === '' || bool_(i.ACTIVO))) delProv[txt_(i.CODIGO_INTERNO)] = i; });
  let sinEquivalente = 0;
  const items = f.falt.map(function (x) {
    const q = num_(x.CANTIDAD) - num_(x.RECIBIDA) - num_(x.NEGADA);
    if (mismo) return { itemId: num_(x.ITEM_ID), codigo: txt_(x.CODIGO), descripcion: txt_(x.DESCRIPCION), cantidad: q, precio: num_(x.PRECIO), origen: 'FALTANTE' };
    const it = info[String(num_(x.ITEM_ID))];
    const eq = it ? delProv[txt_(it.CODIGO_INTERNO)] : null;
    if (eq) return { itemId: num_(eq.ID), codigo: txt_(eq.CODIGO_PROVEEDOR), descripcion: txt_(x.DESCRIPCION), cantidad: q, precio: num_(eq.COSTO_1), origen: 'FALTANTE' };
    sinEquivalente++;
    return { itemId: 0, codigo: '', descripcion: txt_(x.DESCRIPCION) + (txt_(x.CODIGO) ? ' (ref. ' + txt_(f.p.PROVEEDOR) + ' ' + txt_(x.CODIGO) + ')' : ''), cantidad: q, precio: 0, origen: 'FALTANTE' };
  });
  const nuevo = guardarPedido(token, { sede: txt_(f.p.SEDE), proveedor: prov.nombre, observacion: 'Faltantes del pedido ' + txt_(f.p.NUMERO), items: items });
  return conLock_(function () {
    const g = faltantesPedido_(d.id);
    g.falt.forEach(function (x) {
      const q = num_(x.CANTIDAD) - num_(x.RECIBIDA) - num_(x.NEGADA);
      Repo.actualizar('PEDIDOS_PROV_DET', x._fila, { NEGADA: num_(x.NEGADA) + q, PASADA_A: nuevo.numero });
    });
    Repo.actualizar('PEDIDOS_PROV', g.p._fila, { ESTADO: 'CERRADO', CERRADO_POR: ses.usuario, MOTIVO_CIERRE: 'Faltantes pasados al pedido ' + nuevo.numero, PASADO_A: nuevo.numero });
    const pn = Repo.buscar('PEDIDOS_PROV', 'ID', nuevo.id);
    Repo.actualizar('PEDIDOS_PROV', pn._fila, { DE_PEDIDO: txt_(g.p.NUMERO) });
    auditar_(ses, 'COMPRAS', 'PASAR_FALTANTES', txt_(g.p.NUMERO), { a: nuevo.numero, proveedor: prov.nombre, lineas: items.length, sinEquivalente: sinEquivalente });
    return { id: nuevo.id, numero: nuevo.numero, lineas: items.length, sinEquivalente: sinEquivalente };
  });
}

/** Efectividad de los pedidos recibidos o cerrados, por proveedor y por mes (fecha del pedido). filtro {sede, desde, hasta, proveedor} */
function reporteEfectividadPedidos(token, filtro) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['reportes', 'pedido_proveedor', 'compra_ver']);
  filtro = filtro || {};
  const R = rangoReporte_(filtro), enSede = claveSede_(ses, filtro);
  const ps = Repo.filas('PEDIDOS_PROV').filter(function (p) {
    return num_(p.ID) && ['RECIBIDO_PARCIAL', 'RECIBIDO', 'CERRADO'].indexOf(txt_(p.ESTADO)) >= 0 && enSede(p.SEDE) && R.dentro(p.FECHA)
      && (!filtro.proveedor || txt_(p.PROVEEDOR) === txt_(filtro.proveedor));
  });
  const det = {};
  Repo.filas('PEDIDOS_PROV_DET').forEach(function (x) { const k = num_(x.PEDIDO_ID); (det[k] = det[k] || []).push(x); });
  const vacio = function (k) { return { clave: k, pedidos: 0, pedidas: 0, despachadas: 0, negadas: 0, articulos: 0, completos: 0, extraUnidades: 0, extraArticulos: 0 }; };
  const sumar = function (a, e) { a.pedidos++; ['pedidas', 'despachadas', 'negadas', 'articulos', 'completos', 'extraUnidades', 'extraArticulos'].forEach(function (k) { a[k] += e[k]; }); };
  const cerrar = function (a) { a.pctUnidades = a.pedidas ? redondear_(a.despachadas / a.pedidas * 100, 1) : 0; a.pctCompletos = a.articulos ? redondear_(a.completos / a.articulos * 100, 1) : 0; return a; };
  const porProv = {}, porMes = {}, tot = vacio('TOTAL');
  const pedidos = ps.map(function (p) {
    const e = efectividadPedido_(p, det[num_(p.ID)] || []);
    const mes = diaISO_(p.FECHA).slice(0, 7);
    sumar(porProv[txt_(p.PROVEEDOR)] = porProv[txt_(p.PROVEEDOR)] || vacio(txt_(p.PROVEEDOR)), e);
    sumar(porMes[mes] = porMes[mes] || vacio(mes), e);
    sumar(tot, e);
    return Object.assign({ id: num_(p.ID), numero: txt_(p.NUMERO), fecha: diaTxt_(p.FECHA), sede: txt_(p.SEDE), proveedor: txt_(p.PROVEEDOR), estado: txt_(p.ESTADO) }, e);
  }).sort(function (a, b) { return b.id - a.id; });
  const lista = function (m) { return Object.keys(m).map(function (k) { return cerrar(m[k]); }); };
  return { desde: R.desde, hasta: R.hasta, total: cerrar(tot), porProveedor: lista(porProv).sort(function (a, b) { return a.pctUnidades - b.pctUnidades; }),
    porMes: lista(porMes).sort(function (a, b) { return a.clave < b.clave ? -1 : 1; }), pedidos: pedidos };
}
