/**
 * ERP Repuestos Chinos — Membrete, pie de página y logo de los documentos (Entrega 19).
 * Tabla IMPRESION, una fila por tienda y documento:
 *   DOC '' = la tienda: su logo y su membrete para todos sus documentos.
 *   DOC = 'NOTA', 'PRESUPUESTO', … (DOCS_IMPRESION): membrete propio (si se deja vacío usa el de la tienda) y pie de página.
 * Sin membrete configurado, el documento muestra el de siempre (empresa, razón social, RIF y dirección de la tienda).
 * Sin pie configurado, el documento muestra su texto de siempre. Los avisos automáticos (VISTA PREVIA, apartado hasta…) salen igual.
 * El logo es un archivo en Supabase Storage (carpeta pública «fotos», ruta logos/<tienda>/…).
 */

const DOCS_IMPRESION = ['NOTA', 'PRESUPUESTO', 'ESPERA', 'POSTVENTA', 'EDO_CLIENTE', 'COMPRA', 'PEDIDO_PROV', 'PAGO_PROV', 'EDO_PROV', 'TRASLADO', 'CIERRE'];
const LOGO_MAX_BYTES = 1024 * 1024;
const LOGO_TIPOS = { 'image/jpeg': 'jpg', 'image/png': 'png' };

function asegurarImpresion_() {
  if (!Repo.existe('IMPRESION')) crearTabla_(Repo.libro(), 'IMPRESION', TABLAS.IMPRESION, COLUMNAS_TEXTO.IMPRESION);
}

/** { AV: { logo: url, membrete, docs: { NOTA: { membrete, pie } } } } — va en los datos iniciales. */
function impresion_() {
  if (!Repo.existe('IMPRESION')) return {};
  const r = {};
  Repo.filas('IMPRESION').forEach(function (f) {
    const s = txt_(f.SEDE).toUpperCase(), doc = txt_(f.DOC).toUpperCase();
    if (!s) return;
    const x = r[s] = r[s] || { logo: '', membrete: '', docs: {} };
    if (!doc) { x.membrete = txt_(f.MEMBRETE); x.logo = txt_(f.LOGO) ? FotosApp.url(txt_(f.LOGO)) : ''; }
    else x.docs[doc] = { membrete: txt_(f.MEMBRETE), pie: txt_(f.PIE) };
  });
  return r;
}

function filaImpresion_(sede, doc) {
  if (!Repo.existe('IMPRESION')) return null;
  return Repo.filas('IMPRESION').find(function (f) { return txt_(f.SEDE).toUpperCase() === sede && txt_(f.DOC).toUpperCase() === doc; }) || null;
}

function sedeImpresion_(sede) {
  sede = txt_(sede).toUpperCase();
  if (!sedes_().some(function (s) { return s.codigo === sede; })) throw new Error('No existe la tienda ' + sede + '.');
  return sede;
}

function ponerImpresion_(ses, sede, doc, cambios) {
  asegurarImpresion_();
  const f = filaImpresion_(sede, doc);
  cambios.FECHA = new Date(); cambios.USUARIO = ses.usuario;
  if (f) Repo.actualizar('IMPRESION', f._fila, cambios);
  else Repo.insertar('IMPRESION', [Object.assign({ SEDE: sede, DOC: doc, MEMBRETE: '', PIE: '', LOGO: '' }, cambios)]);
}

/** Guarda el membrete y el pie de una tienda (doc '') o de un documento. d {sede, doc, membrete, pie}. */
function guardarImpresion(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  d = d || {};
  const sede = sedeImpresion_(d.sede), doc = txt_(d.doc).toUpperCase();
  if (doc && DOCS_IMPRESION.indexOf(doc) < 0) throw new Error('Documento desconocido: ' + doc + '.');
  const limpiar = function (t, max) { return txt_(t).replace(/\r/g, '').split('\n').map(function (l) { return l.trim(); }).join('\n').trim().slice(0, max); };
  const cambios = { MEMBRETE: limpiar(d.membrete, 600) };
  if (doc) cambios.PIE = limpiar(d.pie, 800);
  return conLock_(function () {
    ponerImpresion_(ses, sede, doc, cambios);
    auditar_(ses, 'CONFIG', 'IMPRESION', sede + (doc ? ' ' + doc : ''), cambios);
    return impresion_();
  });
}

/** Sube el logo de una tienda (PNG o JPG en base64, hasta 1 MB) y reemplaza el anterior. */
function subirLogoSede(token, sede, base64, tipo) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  sede = sedeImpresion_(sede);
  tipo = txt_(tipo).toLowerCase();
  if (!LOGO_TIPOS[tipo]) throw new Error('El logo debe ser PNG o JPG.');
  base64 = txt_(base64).replace(/^data:[^,]*,/, '').replace(/\s/g, '');
  if (!base64 || !/^[A-Za-z0-9+/=]+$/.test(base64)) throw new Error('El logo llegó vacío o dañado. Intenta de nuevo.');
  if (base64.length * 3 / 4 > LOGO_MAX_BYTES) throw new Error('El logo pesa más de 1 MB.');
  return conLock_(function () {
    asegurarImpresion_();
    const f = filaImpresion_(sede, '');
    const ant = f ? txt_(f.LOGO) : '';
    const ruta = 'logos/' + sede + '/' + Repo.siguiente('LOGO') + '-' + base64.length + '.' + LOGO_TIPOS[tipo];
    FotosApp.subir(ruta, base64, tipo);
    ponerImpresion_(ses, sede, '', { LOGO: ruta });
    if (ant) FotosApp.borrar(ant);
    auditar_(ses, 'CONFIG', 'LOGO', sede, { ruta: ruta });
    return impresion_();
  });
}

function borrarLogoSede(token, sede) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  sede = sedeImpresion_(sede);
  return conLock_(function () {
    const f = filaImpresion_(sede, '');
    if (f && txt_(f.LOGO)) {
      FotosApp.borrar(txt_(f.LOGO));
      ponerImpresion_(ses, sede, '', { LOGO: '' });
      auditar_(ses, 'CONFIG', 'LOGO_BORRADO', sede, {});
    }
    return impresion_();
  });
}
