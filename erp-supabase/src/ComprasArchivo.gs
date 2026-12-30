/**
 * ERP Repuestos Chinos v3.10 — Compras desde Excel, CSV, PDF o foto (Entrega 6).
 *
 * 1. Se lee el documento del proveedor:
 *    - Excel/CSV/texto pegado: la pantalla lo convierte en texto con tabulaciones.
 *    - PDF o foto: se convierte a texto con el lector gratuito de Google (Drive). El archivo temporal se borra enseguida.
 * 2. Se separa cada línea en código, descripción, modelo, cantidad y costo. El formato de columnas se recuerda por proveedor.
 * 3. Cada línea se empareja con un ítem del proveedor:
 *    a) por el código del proveedor (KEN/Jiamei);
 *    b) por la equivalencia recordada: los proveedores que no usan código (Kuang, Juangao) escriben siempre igual la
 *       descripción, y esa descripción hace de código (como en el sistema anterior);
 *    c) si no, se proponen los 3 artículos más parecidos (descripción y aplicación). Lo que se elija queda recordado.
 * 4. Se resaltan: costo que varía más del % de Configuración contra la última compra, descripción distinta a la del
 *    artículo y cantidades distintas a las del pedido.
 */

const STOP_COMPRA_ = { DE: 1, LA: 1, EL: 1, DEL: 1, Y: 1, CON: 1, PARA: 1, SIN: 1, LOS: 1, LAS: 1, ORIGINAL: 1, JUEGO: 1, UNIDAD: 1, C: 1, U: 1 };
const SINONIMOS_COMPRA_ = { CROCHET: 'CROCHE', EMBRAGUE: 'CROCHE', CLUTCH: 'CROCHE', RODAMIENTO: 'ROLINERA', BALINERA: 'ROLINERA', PINES: 'PIN', PATAS: 'PIN',
  IZQ: 'IZQUIERDO', DER: 'DERECHO', L: 'IZQUIERDO', R: 'DERECHO', DELANTERA: 'DELANTERO', TRASERA: 'TRASERO', IZQUIERDA: 'IZQUIERDO', DERECHA: 'DERECHO', LH: 'IZQUIERDO', RH: 'DERECHO', AMORTIGUADORES: 'AMORTIGUADOR' };
const MARCAS_COMPRA_ = /\s+(CHERY|DONG\s*FENG|DONGFENG|DFM|DFSK|ZNA|HAIMA|ZOTYE|CHANA|CHANGAN|JAC|GREAT\s*WALL|BYD|GEELY|JMC|FOTON|JINBEI|HAFEI|BAIC|SAIC|KARRY|MG)\s*$/i;

function asegurarCompraArchivo_() {
  const c = CacheService.getScriptCache();
  if (c.get('CPARCH_OK')) return;
  const ss = Repo.libro();
  if (!ss.getSheetByName('EQUIV_PROV')) crearTabla_(ss, 'EQUIV_PROV', TABLAS.EQUIV_PROV, COLUMNAS_TEXTO.EQUIV_PROV);
  if (Repo.encabezados('PROVEEDORES').indexOf('FORMATO_COMPRA') < 0) crearTabla_(ss, 'PROVEEDORES', TABLAS.PROVEEDORES, COLUMNAS_TEXTO.PROVEEDORES);
  c.put('CPARCH_OK', '1', 21600);
}

/** Texto comparable: mayúsculas, sin acentos ni signos, espacios simples. Es la "clave" de una descripción. */
function claveTexto_(s) {
  return txt_(s).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9Ñ]+/g, ' ').trim();
}

/** Palabras significativas (sin conectores, singular, sinónimos) para comparar descripciones. */
function palabrasCompra_(s) {
  const r = {};
  claveTexto_(s).split(' ').forEach(function (w) {
    if (!w || STOP_COMPRA_[w]) return;
    if (w.length > 4 && /[^S]S$/.test(w)) w = w.slice(0, -1);
    w = SINONIMOS_COMPRA_[w] || w;
    if (w.length > 1 || /\d/.test(w)) r[w] = 1;
  });
  return r;
}

/** Parecido de 0 a 1 entre dos conjuntos de palabras (Jaccard). */
function parecido_(a, b) {
  const ka = Object.keys(a), kb = Object.keys(b);
  if (!ka.length || !kb.length) return 0;
  let comun = 0;
  ka.forEach(function (w) { if (b[w]) comun++; });
  return comun / (ka.length + kb.length - comun);
}

const RE_NUM_COMPRA_ = /^\$?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,4})?$|^\$?\d+(?:[.,]\d{1,4})?$/;

/**
 * Una línea de texto libre (foto, PDF) → {codigo, descripcion, modelo, cantidad, costo, total} o null.
 * Al final van cantidad, precio y total ("… 2 6,58 13,16"). conCodigo: la primera palabra es el código del proveedor.
 */
function lineaCompraLibre_(l, conCodigo) {
  l = txt_(l).replace(/\s+/g, ' ');
  if (!l || /\b(TOTAL|SUBTOTAL|DESCUENTO|CANTIDAD:|REPUESTOS:|PIEZAS|PAGE|R\.?I\.?F|CLIENTE|DIRECCI|TEL[EÉ]FONO|FECHA|IVA)\b/i.test(l) && !/\d+\s+\d+[.,]\d{2}\s+\d+[.,]\d{2}\s*$/.test(l)) return null;
  const t = l.split(' ');
  const nums = [];
  while (t.length && RE_NUM_COMPRA_.test(t[t.length - 1]) && nums.length < 3) nums.unshift(t.pop());
  if (nums.length < 2 || !t.length) return null;
  let cantidad, costo, total = 0;
  const v = nums.map(numeroTexto_);
  if (nums.length === 3) { cantidad = v[0]; costo = v[1]; total = v[2]; }
  else if (/^\d+$/.test(nums[0]) && v[0] < 1000) { cantidad = v[0]; costo = v[1]; }
  else { costo = v[0]; total = v[1]; cantidad = costo ? Math.round(total / costo) : 0; }
  if (!(cantidad > 0) || Math.floor(cantidad) !== cantidad || !(costo > 0)) return null;
  // Notas como la de Chinautos (Juangao): "… 4X4 43,540 C2G22 2 21,770 43,540": se quitan la ubicación del almacén
  // y el total repetido que quedan pegados a la descripción.
  if (t.length > 2 && /^[A-Z]\d[A-Z](\d{1,2}|\*)$/.test(t[t.length - 1]) && RE_NUM_COMPRA_.test(t[t.length - 2])) t.pop();
  if (t.length > 1 && RE_NUM_COMPRA_.test(t[t.length - 1]) && Math.abs(numeroTexto_(t[t.length - 1]) - (total || cantidad * costo)) < 0.01) t.pop();
  let codigo = '';
  if (conCodigo && t.length > 1 && /\d/.test(t[0]) && t[0].length >= 3) codigo = t.shift().toUpperCase();
  let resto = t.join(' '), modelo = '';
  const punto = resto.indexOf('·');
  if (punto > 0) {
    const antes = resto.slice(0, punto).trim();
    const marca = MARCAS_COMPRA_.exec(' ' + antes);
    resto = antes.replace(MARCAS_COMPRA_, '').trim();
    modelo = sinMarca_(t.join(' ').slice(punto + 1).trim(), marca ? marca[1] : '');
  }
  if (!resto) return null;
  return { codigo: codigo, descripcion: resto.slice(0, 200), modelo: modelo.slice(0, 120), cantidad: cantidad, costo: redondear_(costo, 4), total: redondear_(total, 2) };
}

/**
 * Texto → matriz. Con tabulaciones (Excel) se separa en columnas; un archivo CSV se lee como CSV; lo demás (foto, PDF,
 * texto pegado de WhatsApp) va línea por línea, porque las comas decimales ("6,58") confundirían al lector de CSV.
 */
function matrizCompra_(texto, origen) {
  texto = String(texto || '').replace(/^\uFEFF/, '').replace(/\r/g, '');
  const lineas = texto.split('\n').filter(function (l) { return l.trim(); });
  if (!lineas.length) throw new Error('No hay datos: sube el archivo o pega la factura.');
  if (lineas.some(function (l) { return l.indexOf('\t') >= 0; })) return lineas.map(function (l) { return l.split('\t').map(function (x) { return x.trim(); }); });
  if (txt_(origen).toUpperCase() === 'CSV') return parsearCsv_(texto).map(function (f) { return f.map(function (x) { return txt_(x); }); }).filter(function (f) { return f.some(String); });
  return lineas.map(function (l) { return [l.trim()]; });
}

/** "CHERY ARAUCA/X1/" con marca "Chery" → "ARAUCA/X1/" (la marca repetida empata artículos de otros modelos). */
function sinMarca_(modelo, marca) {
  const m = claveTexto_(marca);
  if (!m) return modelo;
  const re = new RegExp('^\\s*' + m.split(' ').join('\\s*') + '\\b\\s*', 'i');
  return modelo.replace(re, '').trim() || modelo;
}

/** Adivina las columnas de una factura en tabla (Excel/CSV). */
function adivinarFormatoCompra_(m) {
  const libre = m.every(function (f) { return f.length === 1; });
  if (libre) {
    // ¿La primera palabra parece un código? (lleva números y no es la cantidad)
    const muestras = m.map(function (f) { return txt_(f[0]).split(/\s+/); }).filter(function (p) { return p.length > 3; });
    const conCod = muestras.filter(function (p) { return /\d/.test(p[0]) && p[0].length >= 3; }).length;
    return { libre: true, conCodigo: muestras.length ? conCod / muestras.length >= 0.5 : false };
  }
  const norm = function (x) { return claveTexto_(x); };
  for (let i = 0; i < Math.min(20, m.length); i++) {
    const h = m[i].map(norm);
    const col = function (re, excluir) { return h.findIndex(function (x, n) { return re.test(x) && (excluir || []).indexOf(n) < 0; }); };
    const cant = col(/^(CANT|CANTIDAD|CANTIDA|UNID|QTY|PIEZAS)/);
    const total = col(/^(SUB ?TOTAL|TOTAL|IMPORTE|MONTO)/);
    const precio = col(/(PRECIO|COSTO|P UNIT|UNITARIO|PVP|NETO)/, [total]);
    if (cant >= 0 && precio >= 0) {
      return { libre: false, desde: i + 1, cantidad: cant, costo: precio, total: total,
        codigo: col(/^(COD|CODIGO|REF|REFERENCIA|N PARTE|PARTE|SKU|ITEM)/), descripcion: col(/(DESC|PRODUCTO|ARTICULO|NOMBRE|DETALLE|CONCEPTO)/),
        modelo: col(/(MODELO|APLICACION|VEHICULO|MARCA)/) };
    }
  }
  return { libre: false, desde: 0, codigo: -1, descripcion: 0, modelo: -1, cantidad: 1, costo: 2, total: 3 };
}

/** Matriz + formato → líneas {codigo, descripcion, modelo, cantidad, costo, total}. También devuelve el total leído del documento. */
function lineasCompra_(m, f) {
  const lineas = [];
  let totalDoc = 0, esperaTotal = false;
  m.forEach(function (fila, n) {
    const texto = fila.join(' ');
    const mt = /TOTAL[^0-9]{0,25}(\d[\d.,]*)\s*$/i.exec(texto);
    if (mt && !/SUB\s*TOTAL/i.test(texto)) totalDoc = numeroTexto_(mt[1]) || totalDoc;
    // El total en la línea siguiente ("TOTAL SIN IVA USD$ :" y abajo "370,610"), como en las notas de Juangao.
    if (f.libre && !mt && /TOTAL/i.test(texto)) esperaTotal = true;
    else if (esperaTotal && /^\s*\$?\d[\d.,]*\s*$/.test(texto)) { if (!totalDoc) totalDoc = numeroTexto_(texto); esperaTotal = false; }
    if (f.libre) {
      const x = lineaCompraLibre_(fila[0], f.conCodigo);
      if (x) lineas.push(x);
      return;
    }
    if (n < num_(f.desde)) return;
    const c = function (k) { const i = f[k]; return i === undefined || i === null || i === '' || num_(i) < 0 ? '' : txt_(fila[num_(i)]); };
    const cantidad = numeroTexto_(c('cantidad')), costo = numeroTexto_(c('costo'));
    const desc = c('descripcion'), codigo = c('codigo').toUpperCase();
    if (!(cantidad > 0) || !(costo > 0) || (!desc && !codigo)) return;
    let modelo = c('modelo');
    if (/·/.test(modelo)) { const p = modelo.split('·'); modelo = sinMarca_(p.slice(1).join('·').trim(), p[0]); }
    lineas.push({ codigo: codigo, descripcion: desc.slice(0, 200), modelo: modelo.slice(0, 120), cantidad: cantidad, costo: redondear_(costo, 4), total: redondear_(numeroTexto_(c('total')) || 0, 2) });
  });
  return { lineas: lineas, totalDoc: totalDoc };
}

/** Último costo de factura por ítem (de COMPRAS_DET, compra más reciente no anulada). */
function ultimosCostosCompra_() {
  const anuladas = {};
  Repo.filas('COMPRAS').forEach(function (c) { if (txt_(c.ESTADO) === 'ANULADA') anuladas[num_(c.ID)] = 1; });
  const r = {};
  Repo.filas('COMPRAS_DET').forEach(function (d) {
    const id = num_(d.ITEM_ID), cid = num_(d.COMPRA_ID);
    if (anuladas[cid] || !(num_(d.COSTO_FACTURA) > 0)) return;
    if (!r[id] || r[id].compra <= cid) r[id] = { compra: cid, costo: num_(d.COSTO_FACTURA) };
  });
  return r;
}

/** Equivalencias recordadas de un proveedor: {CLAVE: [{itemId, modelo}]}. */
function equivalenciasProv_(proveedor) {
  asegurarCompraArchivo_();
  const r = {};
  Repo.filas('EQUIV_PROV').forEach(function (e) {
    if (txt_(e.PROVEEDOR) !== proveedor) return;
    const k = txt_(e.CLAVE);
    (r[k] = r[k] || []).push({ itemId: num_(e.ITEM_ID), modelo: claveTexto_(e.MODELO) });
  });
  return r;
}

/**
 * Lee una factura y empareja sus líneas. d: {proveedor, texto, origen ('EXCEL'|'CSV'|'LECTOR'|'PEGADO'), formato?, pedidoId?}
 * Devuelve {formato, libre, columnas, muestraCruda, lineas:[{codigo, descripcion, modelo, cantidad, costo, total, itemId, via, candidatos, ultimoCosto,
 *          descDistinta, pedida}], totalDoc, faltanPedido:[{itemId, descripcion, cantidad}], variacionPct}
 */
function analizarCompraArchivo(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'compra_registrar');
  d = d || {};
  const prov = proveedor_(d.proveedor);
  if (!prov) throw new Error('Elige el proveedor.');
  const m = matrizCompra_(d.texto, d.origen);
  const fp = Repo.buscar('PROVEEDORES', 'NOMBRE', prov.nombre);
  let recordado = null;
  try { recordado = fp && txt_(fp.FORMATO_COMPRA) ? JSON.parse(fp.FORMATO_COMPRA) : null; } catch (e) { recordado = null; }
  const libre = m.every(function (f) { return f.length === 1; });
  const formato = d.formato || (recordado && !!recordado.libre === libre ? recordado : adivinarFormatoCompra_(m));
  const leido = lineasCompra_(m, formato);
  if (!leido.lineas.length) {
    return { formato: formato, libre: libre, recordado: !!recordado, columnas: Math.max.apply(null, m.slice(0, 50).map(function (f) { return f.length; })),
      muestraCruda: m.slice(0, 15), lineas: [], totalDoc: leido.totalDoc, faltanPedido: [], variacionPct: num_(config_('VARIACION_COSTO_COMPRA', '5')) };
  }

  // Catálogo del proveedor: por código, por descripción usada como código y palabras para sugerir.
  const arts = {};
  Repo.filas('ARTICULOS').forEach(function (a) { arts[txt_(a.CODIGO_INTERNO)] = a; });
  const porCodigo = {}, propios = [];
  Repo.filas('ITEMS').forEach(function (i) {
    if (txt_(i.PROVEEDOR) !== prov.nombre || i.ACTIVO === false) return;
    const a = arts[txt_(i.CODIGO_INTERNO)] || {};
    const it = { id: num_(i.ID), cp: txt_(i.CODIGO_PROVEEDOR), desc: txt_(a.DESCRIPCION), apl: txt_(a.APLICACION) };
    it.palabras = palabrasCompra_(it.desc + ' ' + it.apl);
    it.palabrasDesc = palabrasCompra_(it.desc);
    porCodigo[claveCodigo_(it.cp)] = it;
    propios.push(it);
  });
  const porId = {};
  propios.forEach(function (it) { porId[it.id] = it; });
  const equiv = equivalenciasProv_(prov.nombre);
  const ultimos = ultimosCostosCompra_();

  // Pedido: lo que falta por recibir de cada ítem.
  const pedido = {};
  const pid = num_(d.pedidoId);
  if (pid) {
    Repo.filas('PEDIDOS_PROV_DET').forEach(function (x) {
      if (num_(x.PEDIDO_ID) !== pid || !num_(x.ITEM_ID)) return;
      const pend = num_(x.CANTIDAD) - num_(x.RECIBIDA) - num_(x.NEGADA);
      if (pend > 0) pedido[num_(x.ITEM_ID)] = (pedido[num_(x.ITEM_ID)] || 0) + pend;
    });
  }

  const elegirEquiv = function (lista, modelo) {
    if (!lista || !lista.length) return 0;
    const vivos = lista.filter(function (e) { return porId[e.itemId]; });
    if (!vivos.length) return 0;
    const mo = claveTexto_(modelo);
    const igual = mo && vivos.find(function (e) { return e.modelo === mo; });
    return (igual || vivos[vivos.length - 1]).itemId;
  };

  const lineas = leido.lineas.map(function (l) {
    let itemId = 0, via = '';
    if (l.codigo && porCodigo[claveCodigo_(l.codigo)]) { itemId = porCodigo[claveCodigo_(l.codigo)].id; via = 'CODIGO'; }
    if (!itemId && l.codigo) { itemId = elegirEquiv(equiv['COD:' + claveCodigo_(l.codigo)], l.modelo); if (itemId) via = 'RECORDADO'; }
    if (!itemId && l.descripcion) { itemId = elegirEquiv(equiv[claveTexto_(l.descripcion)], l.modelo); if (itemId) via = 'RECORDADO'; }
    // Artículos creados con la descripción como código (como hacía el sistema anterior con Kuang y Juangao).
    if (!itemId && l.descripcion && porCodigo[claveCodigo_(l.descripcion)]) { itemId = porCodigo[claveCodigo_(l.descripcion)].id; via = 'CODIGO'; }
    let candidatos = [];
    if (!itemId) {
      const q = palabrasCompra_(l.descripcion + ' ' + l.modelo);
      candidatos = propios.map(function (it) { return { itemId: it.id, score: parecido_(q, it.palabras) }; })
        .filter(function (x) { return x.score >= 0.15; }).sort(function (a, b) { return b.score - a.score; }).slice(0, 3)
        .map(function (x) { return { itemId: x.itemId, score: Math.round(x.score * 100) }; });
      // Sugerencia clara (parecido alto y sin empate): queda preseleccionada en amarillo para revisarla.
      if (candidatos.length && candidatos[0].score >= 50 && (candidatos.length < 2 || candidatos[0].score - candidatos[1].score >= 10)) {
        itemId = candidatos[0].itemId; via = 'SUGERIDO';
      }
    }
    const it = porId[itemId];
    const descDistinta = !!(it && via === 'CODIGO' && l.descripcion && it.desc && parecido_(palabrasCompra_(l.descripcion), it.palabrasDesc) < 0.15);
    const ult = {};
    [itemId].concat(candidatos.map(function (c) { return c.itemId; })).forEach(function (id) { if (id && ultimos[id]) ult[id] = ultimos[id].costo; });
    return Object.assign({}, l, { itemId: itemId, via: via, candidatos: candidatos, ultimos: ult, descDistinta: descDistinta,
      pedida: pid ? (itemId ? pedido[itemId] || 0 : null) : null });
  });
  const vistos = {};
  lineas.forEach(function (l) { if (l.itemId) vistos[l.itemId] = 1; });
  const faltanPedido = Object.keys(pedido).filter(function (id) { return !vistos[id]; }).map(function (id) {
    const it = porId[num_(id)];
    return { itemId: num_(id), descripcion: it ? it.desc : '', cantidad: pedido[id] };
  });
  return { formato: formato, libre: libre, recordado: !!recordado, columnas: Math.max.apply(null, m.slice(0, 50).map(function (f) { return f.length; })),
    muestraCruda: m.slice(0, 15), lineas: lineas, totalDoc: leido.totalDoc, faltanPedido: faltanPedido,
    variacionPct: num_(config_('VARIACION_COSTO_COMPRA', '5')) };
}

/**
 * Recuerda cómo escribe el proveedor cada artículo y el formato de su factura. Se llama al pasar las líneas a la compra.
 * d: {proveedor, formato, filas:[{codigo, descripcion, modelo, itemId}]}
 */
function recordarEquivalencias(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'compra_registrar');
  asegurarCompraArchivo_();
  const prov = proveedor_(d && d.proveedor);
  if (!prov) throw new Error('Elige el proveedor.');
  return conLock_(function () {
    const info = itemsPorId_((d.filas || []).map(function (f) { return num_(f.itemId); }).filter(Boolean));
    const actuales = Repo.filas('EQUIV_PROV').filter(function (e) { return txt_(e.PROVEEDOR) === prov.nombre; });
    const nuevas = [];
    (d.filas || []).forEach(function (f) {
      const itemId = num_(f.itemId), it = info[String(itemId)];
      if (!it || txt_(it.PROVEEDOR) !== prov.nombre) return;
      const clave = f.codigo ? 'COD:' + claveCodigo_(f.codigo) : claveTexto_(f.descripcion);
      if (!clave || clave === 'COD:') return;
      if (f.codigo && claveCodigo_(f.codigo) === claveCodigo_(it.CODIGO_PROVEEDOR)) return;
      const modelo = txt_(f.modelo).toUpperCase();
      // Misma descripción y mismo modelo: si ya apunta a ese artículo no se hace nada; si apunta a otro, se corrige.
      const pisar = actuales.concat(nuevas).find(function (e) { return txt_(e.CLAVE) === clave && claveTexto_(e.MODELO) === claveTexto_(modelo); });
      if (pisar && num_(pisar.ITEM_ID) === itemId) return;
      if (pisar && pisar._fila) { Repo.actualizar('EQUIV_PROV', pisar._fila, { ITEM_ID: itemId, USUARIO: ses.usuario, FECHA: new Date() }); pisar.ITEM_ID = itemId; return; }
      if (pisar) { pisar.ITEM_ID = itemId; return; }
      const e = { ID: 0, PROVEEDOR: prov.nombre, CLAVE: clave, TEXTO: txt_(f.codigo || f.descripcion).slice(0, 200), MODELO: modelo.slice(0, 120),
        ITEM_ID: itemId, USUARIO: ses.usuario, FECHA: new Date() };
      nuevas.push(e);
    });
    if (nuevas.length) {
      const base = Repo.reservar('EQUIV_PROV', nuevas.length);
      nuevas.forEach(function (e, n) { e.ID = base + n + 1; });
      Repo.insertar('EQUIV_PROV', nuevas);
    }
    if (d.formato) {
      const fp = Repo.buscar('PROVEEDORES', 'NOMBRE', prov.nombre);
      if (fp) Repo.actualizar('PROVEEDORES', fp._fila, { FORMATO_COMPRA: JSON.stringify(d.formato) });
    }
    if (nuevas.length) auditar_(ses, 'COMPRAS', 'EQUIVALENCIAS', prov.nombre, { nuevas: nuevas.length });
    return { nuevas: nuevas.length };
  });
}

/**
 * PDF o foto de la factura → texto, con el lector gratuito de Google (Drive). d: {nombre, tipo, base64}
 * El documento temporal se borra al terminar.
 */
function leerDocumentoCompra(token, d) {
  // Versión Supabase: corre en Google (necesita Drive) y valida la sesión contra Supabase.
  if (esGoogle_()) sesionRemota_(token, 'compra_registrar');
  else exigir_(sesion_(token), 'compra_registrar');
  d = d || {};
  const tipo = txt_(d.tipo).toLowerCase();
  if (!/^image\/(jpeg|png|gif|webp|bmp)$|^application\/pdf$/.test(tipo)) throw new Error('Formato no admitido: sube una foto (JPG o PNG) o un PDF.');
  if (!d.base64) throw new Error('El archivo está vacío.');
  if (typeof Drive === 'undefined') throw new Error('Falta activar el lector de Google. Pide al administrador que ejecute autorizarLectura en el editor de Apps Script.');
  const blob = Utilities.newBlob(Utilities.base64Decode(d.base64), tipo, txt_(d.nombre) || 'factura');
  let id = '';
  try {
    const f = Drive.Files.create({ name: 'RCH lectura temporal ' + new Date().getTime(), mimeType: 'application/vnd.google-apps.document' }, blob, { ocrLanguage: 'es', fields: 'id' });
    id = f.id;
    const texto = DocumentApp.openById(id).getBody().getText();
    return { texto: texto };
  } finally {
    if (id) {
      try { Drive.Files.remove(id); } catch (e) { try { DriveApp.getFileById(id).setTrashed(true); } catch (e2) { /* se limpia solo de la papelera */ } }
    }
  }
}

/** Ejecutar UNA vez en el editor de Apps Script para dar el permiso de leer PDF y fotos con Google Drive y Documentos. */
function autorizarLectura() {
  const f = Drive.Files.create({ name: 'RCH prueba de lectura', mimeType: 'application/vnd.google-apps.document' }, Utilities.newBlob('RCH', 'text/plain', 'prueba.txt'), { fields: 'id' });
  const t = DocumentApp.openById(f.id).getBody().getText();
  Drive.Files.remove(f.id);
  Logger.log('Lector de facturas listo: ' + t.trim());
  return 'OK';
}
