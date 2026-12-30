/**
 * ERP Repuestos Chinos — Fotos de los artículos (Entrega 17).
 * Cada foto es un archivo en Supabase Storage (carpeta pública «fotos») y una fila de FOTOS con su ruta.
 * Se ven desde la búsqueda y el punto de venta (botón verde «Fotos») y se copian como imagen para WhatsApp.
 * Suben y borran quienes editan artículos. La pantalla reduce cada foto antes de enviarla (máx. 1600 px).
 */

const FOTOS_MAX_POR_ITEM = 10;
const FOTOS_MAX_BYTES = 3 * 1024 * 1024;
const FOTOS_TIPOS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

function asegurarFotos_() {
  if (!Repo.existe('FOTOS')) crearTabla_(Repo.libro(), 'FOTOS', TABLAS.FOTOS, COLUMNAS_TEXTO.FOTOS);
}

/** Cuántas fotos tiene cada ítem: { itemId: n }. Va en los datos iniciales para pintar el botón «Fotos». */
function fotosPorItem_() {
  if (!Repo.existe('FOTOS')) return {};
  const m = {};
  Repo.filas('FOTOS').forEach(function (f) {
    if (f.ACTIVO === false || !num_(f.ITEM_ID)) return;
    m[num_(f.ITEM_ID)] = (m[num_(f.ITEM_ID)] || 0) + 1;
  });
  return m;
}

function fotosDeItem_(itemId) {
  if (!Repo.existe('FOTOS')) return [];
  return Repo.filas('FOTOS').filter(function (f) { return num_(f.ITEM_ID) === itemId && f.ACTIVO !== false; })
    .sort(function (a, b) { return num_(a.ID) - num_(b.ID); })
    .map(function (f) { return { id: num_(f.ID), url: FotosApp.url(txt_(f.RUTA)), fecha: fechaTxt_(f.FECHA), usuario: txt_(f.USUARIO) }; });
}

function itemParaFotos_(itemId) {
  const it = itemsPorId_([itemId])[String(itemId)];
  if (!it) throw new Error('No existe el artículo ' + itemId + '.');
  return it;
}

/** Fotos de un artículo, para la galería. */
function fotosItem(token, itemId) {
  const ses = sesion_(token);
  exigir_(ses, 'buscar');
  itemId = num_(itemId);
  const it = itemParaFotos_(itemId);
  return { itemId: itemId, etiqueta: etiquetaItem_(it), descripcion: txt_(it.art.DESCRIPCION), fotos: fotosDeItem_(itemId), puedeEditar: puede_(ses, 'articulo_editar') };
}

/** Sube una foto (en base64, ya reducida por la pantalla). Devuelve la galería actualizada. */
function subirFotoItem(token, itemId, base64, tipo) {
  const ses = sesion_(token);
  exigir_(ses, 'articulo_editar');
  itemId = num_(itemId);
  const it = itemParaFotos_(itemId);
  tipo = txt_(tipo).toLowerCase();
  if (!FOTOS_TIPOS[tipo]) throw new Error('La foto debe ser JPG, PNG o WEBP.');
  base64 = txt_(base64).replace(/^data:[^,]*,/, '');
  if (!base64 || !/^[A-Za-z0-9+/=\s]+$/.test(base64)) throw new Error('La foto llegó vacía o dañada. Intenta de nuevo.');
  if (base64.length * 3 / 4 > FOTOS_MAX_BYTES) throw new Error('La foto pesa más de 3 MB.');
  asegurarFotos_();
  return conLock_(function () {
    if (fotosDeItem_(itemId).length >= FOTOS_MAX_POR_ITEM) throw new Error(etiquetaItem_(it) + ' ya tiene ' + FOTOS_MAX_POR_ITEM + ' fotos: borra alguna antes de subir otra.');
    const id = Repo.siguiente('FOTO');
    const ruta = 'items/' + itemId + '/' + id + '-' + base64.length + '.' + FOTOS_TIPOS[tipo];
    FotosApp.subir(ruta, base64.replace(/\s/g, ''), tipo);
    Repo.insertar('FOTOS', [{ ID: id, ITEM_ID: itemId, RUTA: ruta, FECHA: new Date(), USUARIO: ses.usuario, ACTIVO: true }]);
    auditar_(ses, 'CATALOGO', 'FOTO_SUBIDA', etiquetaItem_(it), { foto: id });
    return fotosItem(token, itemId);
  });
}

/** Borra una foto (el archivo de Storage y la marca en FOTOS). */
function borrarFotoItem(token, fotoId) {
  const ses = sesion_(token);
  exigir_(ses, 'articulo_editar');
  if (!Repo.existe('FOTOS')) throw new Error('La foto no existe.');
  return conLock_(function () {
    const f = Repo.buscar('FOTOS', 'ID', num_(fotoId));
    if (!f || f.ACTIVO === false) throw new Error('La foto ya no existe.');
    FotosApp.borrar(txt_(f.RUTA));
    Repo.actualizar('FOTOS', f._fila, { ACTIVO: false });
    const itemId = num_(f.ITEM_ID);
    auditar_(ses, 'CATALOGO', 'FOTO_BORRADA', etiquetaItem_(itemParaFotos_(itemId)), { foto: num_(fotoId) });
    return fotosItem(token, itemId);
  });
}
