/**
 * ERP Repuestos Chinos — versión con Supabase: lo que une Google con el servidor de Supabase.
 *
 * Las pantallas llaman a Supabase (Edge Function «erp»). Solo dos cosas siguen corriendo en Google porque necesitan
 * Drive: el PDF para WhatsApp y la lectura de facturas desde foto o PDF. Como las sesiones viven en Supabase,
 * esas dos funciones le preguntan a Supabase si la sesión es válida (sesionRemota_).
 *
 * Al pasar a otro proyecto de Supabase (producción) hay que cambiar esta dirección y la de App.html (ERP_SERVIDOR).
 */
const SUPABASE_ERP = 'https://mpmuukivziyovqqfqxmz.supabase.co/functions/v1/erp';

/** true cuando el código corre en Google (Apps Script); false dentro del servidor de Supabase. */
function esGoogle_() { return Repo.libro().getId() !== 'SUPABASE'; }

/** Desde Google: valida la sesión (y un permiso) contra Supabase. Devuelve { usuario, diasWa }. */
function sesionRemota_(token, permiso) {
  const resp = UrlFetchApp.fetch(SUPABASE_ERP, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ fn: 'sesionGoogle', args: [token, permiso || ''] }),
  });
  let r;
  try { r = JSON.parse(resp.getContentText()); } catch (e) { throw new Error('No hay conexión con el servidor. Intenta de nuevo.'); }
  if (!r.ok) throw new Error(r.error);
  return r.valor;
}

/** En Supabase: lo que Google necesita saber de una sesión. */
function sesionGoogle(token, permiso) {
  const ses = sesion_(token);
  if (permiso) exigir_(ses, permiso);
  return { usuario: ses.usuario, diasWa: num_(config_('DOCS_WA_DIAS', '30')) };
}

/** En Supabase: anota el PDF que Google acaba de crear para WhatsApp y marca como borrados los vencidos. */
function registrarDocWhatsapp(token, d) {
  const ses = sesion_(token);
  asegurarWhatsapp_();
  d = d || {};
  if (!txt_(d.archivoId)) throw new Error('Falta el archivo.');
  Repo.insertar('DOCS_WHATSAPP', [{ ID: Repo.siguiente('DOC_WHATSAPP'), FECHA: new Date(), TIPO: txt_(d.tipo), DOCUMENTO: txt_(d.documento), ARCHIVO_ID: txt_(d.archivoId),
    TELEFONO: txt_(d.telefono), USUARIO: ses.usuario, ESTADO: 'ACTIVO' }]);
  // Los PDF vencidos los manda a la papelera Google (carpeta de Drive); aquí solo se marcan.
  const limite = sumarDias_(new Date(), -num_(config_('DOCS_WA_DIAS', '30')));
  Repo.filas('DOCS_WHATSAPP').forEach(function (x) {
    if (txt_(x.ESTADO) === 'ACTIVO' && fecha_(x.FECHA) < limite) Repo.actualizar('DOCS_WHATSAPP', x._fila, { ESTADO: 'BORRADO' });
  });
  return true;
}

/** Desde Google: manda a la papelera los PDF de la carpeta de WhatsApp con más de «dias» días (una vez al día). */
function limpiarCarpetaWa_(dias) {
  const props = PropertiesService.getScriptProperties();
  const hoy = Utilities.formatDate(new Date(), 'America/Caracas', 'yyyy-MM-dd');
  if (props.getProperty('WA_LIMPIEZA') === hoy) return 0;
  props.setProperty('WA_LIMPIEZA', hoy);
  const limite = new Date(Date.now() - (num_(dias) || 30) * 86400000);
  let n = 0;
  const it = carpetaWa_().getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (f.getDateCreated() < limite) { try { f.setTrashed(true); n++; } catch (e) { /* sin permiso: se deja */ } }
  }
  return n;
}

/**
 * En Supabase: la tasa BCV automática del día. La llama la tarea programada de Supabase (Cron) cada mañana.
 * No pide sesión; si ese día ya hay tasa automática no hace nada, así que llamarla de más no cambia nada.
 */
function tasaDiariaAutomatica() {
  return conLock_(function () {
    const hoy = diaISO_(new Date());
    const ya = Repo.filas('TASAS').some(function (t) { return txt_(t.FUENTE) === 'BCV AUTOMATICA' && diaISO_(t.FECHA) === hoy; });
    if (ya) return { cargada: false, motivo: 'Ya hay tasa automática hoy.' };
    return { cargada: true, bcv: comoSistema_(function () { return actualizarTasaDiaria(); }) };
  });
}
