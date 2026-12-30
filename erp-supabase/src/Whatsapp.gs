/**
 * ERP Repuestos Chinos v3.7 — Entrega 7: documentos por WhatsApp y teléfonos.
 *
 * El botón «WhatsApp» de cada documento abre el chat (wa.me) con un mensaje listo y el enlace a un PDF del documento.
 * El PDF se guarda en la carpeta «RCH Documentos WhatsApp» del Drive de quien publicó el sistema, con acceso
 * «cualquiera con el enlace», y se manda a la papelera a los DOCS_WA_DIAS días (30). El enlace es largo y no se adivina.
 */

const CARPETA_WA = 'RCH Documentos WhatsApp';

/** Crea las hojas y columnas de esta entrega si faltan (por si no se ejecutó instalar después de publicar). */
function asegurarWhatsapp_() {
  const cache = CacheService.getScriptCache();
  if (cache.get('WA_OK')) return;
  const ss = Repo.libro();
  if (!ss.getSheetByName('DOCS_WHATSAPP')) crearTabla_(ss, 'DOCS_WHATSAPP', TABLAS.DOCS_WHATSAPP, COLUMNAS_TEXTO.DOCS_WHATSAPP);
  [['PROVEEDORES', 'TELEFONO'], ['VENTAS_PERDIDAS', 'REFERENCIA']].forEach(function (x) {
    if (Repo.encabezados(x[0]).indexOf(x[1]) < 0) crearTabla_(ss, x[0], TABLAS[x[0]], COLUMNAS_TEXTO[x[0]]);
  });
  cache.put('WA_OK', '1', 21600);
}

/** Teléfono venezolano a formato internacional sin signos: 0414-123.45.67 → 584141234567. */
function telefonoWa_(t) {
  let d = txt_(t).replace(/\D/g, '');
  if (!d) return '';
  if (d.indexOf('00') === 0) d = d.slice(2);
  if (d.indexOf('58') === 0 && d.length >= 12) return d;
  if (d.charAt(0) === '0' && d.length === 11) return '58' + d.slice(1);
  if (d.length === 10 && /^[24]/.test(d)) return '58' + d;
  return d.length >= 8 ? d : '';
}

/** Guarda el teléfono de WhatsApp en la ficha del cliente. */
function guardarTelefonoCliente(token, clienteId, telefono) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['clientes', 'cxc', 'venta_crear']);
  const tel = txt_(telefono);
  if (!telefonoWa_(tel)) throw new Error('Escribe un teléfono válido, por ejemplo 0414-1234567.');
  return conLock_(function () {
    const c = Repo.buscar('CLIENTES', 'ID', num_(clienteId));
    if (!c) throw new Error('El cliente no existe.');
    Repo.actualizar('CLIENTES', c._fila, { TELEFONO: tel });
    auditar_(ses, 'CLIENTES', 'TELEFONO', txt_(c.NOMBRE), { anterior: txt_(c.TELEFONO), nuevo: tel });
    return true;
  });
}

/** Guarda el teléfono de WhatsApp en la ficha del proveedor. */
function guardarTelefonoProveedor(token, proveedor, telefono) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['proveedores', 'config', 'cxp', 'compra_registrar', 'pedido_proveedor']);
  asegurarWhatsapp_();
  const tel = txt_(telefono);
  if (!telefonoWa_(tel)) throw new Error('Escribe un teléfono válido, por ejemplo 0414-1234567.');
  return conLock_(function () {
    const p = Repo.buscar('PROVEEDORES', 'NOMBRE', txt_(proveedor));
    if (!p) throw new Error('El proveedor no existe.');
    Repo.actualizar('PROVEEDORES', p._fila, { TELEFONO: tel });
    CacheService.getScriptCache().remove('PROVEEDORES');
    auditar_(ses, 'CONFIG', 'TELEFONO_PROVEEDOR', txt_(p.NOMBRE), { anterior: txt_(p.TELEFONO), nuevo: tel });
    return true;
  });
}

function carpetaWa_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('CARPETA_WA');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { /* se crea de nuevo */ } }
  const it = DriveApp.getFoldersByName(CARPETA_WA);
  const f = it.hasNext() ? it.next() : DriveApp.createFolder(CARPETA_WA);
  props.setProperty('CARPETA_WA', f.getId());
  return f;
}

/** Manda a la papelera los PDF con más de DOCS_WA_DIAS días. Corre como mucho una vez al día. */
function limpiarDocsWhatsapp_() {
  const props = PropertiesService.getScriptProperties();
  const hoy = diaISO_(new Date());
  if (props.getProperty('WA_LIMPIEZA') === hoy) return 0;
  props.setProperty('WA_LIMPIEZA', hoy);
  const limite = sumarDias_(new Date(), -num_(config_('DOCS_WA_DIAS', '30')));
  let n = 0;
  Repo.filas('DOCS_WHATSAPP').forEach(function (x) {
    if (txt_(x.ESTADO) !== 'ACTIVO' || !(fecha_(x.FECHA) < limite)) return;
    try { DriveApp.getFileById(txt_(x.ARCHIVO_ID)).setTrashed(true); } catch (e) { /* ya no existe */ }
    Repo.actualizar('DOCS_WHATSAPP', x._fila, { ESTADO: 'BORRADO' });
    n++;
  });
  return n;
}

/**
 * Convierte el documento (HTML completo) en PDF, lo guarda en Drive con enlace público y devuelve la dirección.
 * d: {html, nombre, tipo, documento, telefono}
 */
function pdfWhatsapp(token, d) {
  // Versión Supabase: en Google la sesión se valida contra Supabase y el registro lo hace la pantalla (registrarDocWhatsapp).
  const google = esGoogle_();
  const ses = google ? sesionRemota_(token) : sesion_(token);
  if (!google) asegurarWhatsapp_();
  d = d || {};
  const html = txt_(d.html);
  if (html.length < 50) throw new Error('No hay documento para enviar.');
  if (html.length > 1500000) throw new Error('El documento es demasiado grande para enviarlo como PDF.');
  const nombre = (txt_(d.nombre) || 'Documento').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) + '.pdf';
  const pdf = Utilities.newBlob(html, 'text/html', 'doc.html').getAs('application/pdf').setName(nombre);
  const f = carpetaWa_().createFile(pdf);
  f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  if (google) {
    try { limpiarCarpetaWa_(ses.diasWa); } catch (e) { /* la limpieza no debe impedir el envío */ }
    return { url: 'https://drive.google.com/file/d/' + f.getId() + '/view', dias: num_(ses.diasWa) || 30, archivoId: f.getId() };
  }
  Repo.insertar('DOCS_WHATSAPP', [{ ID: Repo.siguiente('DOC_WHATSAPP'), FECHA: new Date(), TIPO: txt_(d.tipo), DOCUMENTO: txt_(d.documento), ARCHIVO_ID: f.getId(),
    TELEFONO: txt_(d.telefono), USUARIO: ses.usuario, ESTADO: 'ACTIVO' }]);
  try { limpiarDocsWhatsapp_(); } catch (e) { /* la limpieza no debe impedir el envío */ }
  return { url: 'https://drive.google.com/file/d/' + f.getId() + '/view', dias: num_(config_('DOCS_WA_DIAS', '30')) };
}

/** Ejecútala una vez en el editor de Apps Script para autorizar el permiso de Drive (PDF de WhatsApp). */
function autorizarWhatsapp() {
  const f = carpetaWa_();
  Logger.log('Carpeta lista: ' + f.getName() + ' (' + f.getUrl() + ')');
  return f.getUrl();
}

/** Estado de cuenta de un cliente: notas a crédito pendientes (todas las tiendas que el usuario ve) y saldo a favor. */
function estadoCuentaCliente(token, clienteId) {
  const ses = sesion_(token);
  exigir_(ses, 'cxc');
  const c = Repo.buscar('CLIENTES', 'ID', num_(clienteId));
  if (!c) throw new Error('El cliente no existe.');
  const notas = Repo.filas('NOTAS').filter(function (n) {
    return n.ESTADO === 'CREDITO' && num_(n.CLIENTE_ID) === num_(clienteId) && visibleSede_(ses, txt_(n.SEDE));
  }).map(function (n) { return notaResumen_(n, false); })
    .sort(function (a, b) { return a.id - b.id; });
  return { empresa: config_('EMPRESA_NOMBRE', 'Repuestos Chinos'), fecha: fechaTxt_(new Date()),
    cliente: { id: num_(c.ID), nombre: txt_(c.NOMBRE), documento: (txt_(c.TIPO_DOC) || 'V') + '-' + txt_(c.DOCUMENTO), telefono: txt_(c.TELEFONO) },
    notas: notas, total: redondear_(notas.reduce(function (s, n) { return s + n.saldo; }, 0)),
    vencido: redondear_(notas.filter(function (n) { return n.diasVencida > 0; }).reduce(function (s, n) { return s + n.saldo; }, 0)),
    saldoFavor: redondear_(num_(c.SALDO_FAVOR)) };
}

/** Teléfono y nombre del destinatario: d {clienteId} o {proveedor}. */
function telefonoWhatsapp(token, d) {
  const ses = sesion_(token);
  d = d || {};
  if (num_(d.clienteId)) {
    exigirAlguno_(ses, ['venta_crear', 'venta_ver', 'cxc', 'clientes', 'devolucion']);
    const c = Repo.buscar('CLIENTES', 'ID', num_(d.clienteId));
    return c ? { tipo: 'CLIENTE', id: num_(c.ID), nombre: txt_(c.NOMBRE), telefono: txt_(c.TELEFONO) } : { tipo: '', nombre: '', telefono: '' };
  }
  if (txt_(d.proveedor)) {
    const p = proveedor_(d.proveedor);
    return p ? { tipo: 'PROVEEDOR', id: p.nombre, nombre: p.razon || p.nombre, telefono: p.telefono || '' } : { tipo: '', nombre: '', telefono: '' };
  }
  return { tipo: '', nombre: '', telefono: '' };
}

/** Comprobante de un pago (abono) a proveedor, con las facturas o notas a las que se aplicó. */
function comprobantePagoProveedor(token, abonoId) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['cxp', 'compra_ver', 'compra_registrar']);
  const a = Repo.buscar('CXP_ABONOS', 'ID', num_(abonoId));
  if (!a) throw new Error('El pago no existe.');
  const o = abonoObj_(a);
  if (!visibleZona_(ses, o.zona)) throw new Error('No tienes acceso a la zona ' + nombreZona_(o.zona) + '.');
  const docs = {};
  const aplic = Repo.buscarTodos('CXP_APLICA', 'ABONO_ID', o.id).filter(function (x) { return txt_(x.ESTADO) !== 'ANULADO'; });
  aplic.forEach(function (x) { docs[num_(x.DOC_ID)] = docs[num_(x.DOC_ID)] || Repo.buscar('CXP_DOCS', 'ID', num_(x.DOC_ID)); });
  o.aplicaciones = aplic.map(function (x) {
    const dc = docs[num_(x.DOC_ID)] || {};
    return { documento: txt_(dc.DOCUMENTO) || txt_(dc.NUMERO), tipo: txt_(dc.TIPO), fecha: diaTxt_(dc.FECHA), monto: num_(x.MONTO) };
  });
  const prov = proveedor_(o.proveedor) || {};
  o.empresa = config_('EMPRESA_NOMBRE', 'Repuestos Chinos');
  o.zonaNombre = nombreZona_(o.zona);
  o.razon = prov.razon || ''; o.rif = prov.rif || '';
  return o;
}
