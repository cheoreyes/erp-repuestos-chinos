/**
 * ERP Repuestos Chinos — Consulta de cédulas (cedula.com.ve) y validación del RIF.
 * La consulta se hace desde el servidor: el APP-ID y el token nunca llegan al navegador.
 * Solo se consulta una cédula V o E que no es cliente; si ya es cliente, se devuelve el cliente (no gasta consulta).
 */

const CEDULA_API_URL = 'https://api.cedula.com.ve/api/v1';
/** Parámetros cuyo valor no se muestra en Configuración ni se guarda en la auditoría. */
const PARAMETROS_SECRETOS = ['CEDULA_TOKEN'];

/**
 * Dígito verificador del RIF (SENIAT): letra (V=1, E=2, J=3, P=4, G=5) × 4 y los 8 dígitos por 3,2,7,6,5,4,3,2;
 * dígito = 11 − (suma mod 11), y 0 si da 10 u 11. Devuelve null si no aplica (otro tipo o no son 9 dígitos).
 */
function rifDigito_(tipoDoc, documento) {
  const valor = { V: 1, E: 2, J: 3, P: 4, G: 5 }[txt_(tipoDoc).toUpperCase()];
  const n = limpiarDoc_(documento).replace(/^[VEJGP]/, '');
  if (!valor || !/^\d{9}$/.test(n)) return null;
  const pesos = [3, 2, 7, 6, 5, 4, 3, 2];
  let suma = valor * 4;
  for (let i = 0; i < 8; i++) suma += Number(n.charAt(i)) * pesos[i];
  const d = 11 - (suma % 11);
  return d >= 10 ? 0 : d;
}

/** ¿El RIF de 9 dígitos tiene bien su dígito verificador? Si no es un RIF de 9 dígitos (V, E, J, G), no se revisa. */
function rifValido_(tipoDoc, documento) {
  const tipo = txt_(tipoDoc).toUpperCase();
  if (['V', 'E', 'J', 'G'].indexOf(tipo) < 0) return true;
  const d = rifDigito_(tipo, documento);
  return d === null || d === Number(limpiarDoc_(documento).slice(-1));
}

/**
 * Consulta una cédula V o E. Respuestas (estado):
 *  EXISTE (ya es cliente: { cliente }), ENCONTRADA ({ nombre, documento, rif }), NO_ENCONTRADA, SIN_CONFIGURAR, NO_APLICA, ERROR ({ mensaje }).
 */
function consultarCedula(token, tipoDoc, documento) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['clientes', 'venta_crear']);
  const tipo = txt_(tipoDoc).toUpperCase() || 'V';
  let ced = limpiarDoc_(documento).replace(/^[VE]/, '').replace(/\D/g, '');
  if (ced.length === 9) ced = ced.slice(0, 8);
  ced = ced.replace(/^0+/, '');
  if (['V', 'E'].indexOf(tipo) < 0 || ced.length < 5 || ced.length > 8) return { estado: 'NO_APLICA' };

  const existe = clientePorDoc_(tipo, ced);
  if (existe) return { estado: 'EXISTE', cliente: clienteObj_(existe, deudasClientes_()) };

  const appId = config_('CEDULA_APP_ID', ''), clave = config_('CEDULA_TOKEN', '');
  if (!appId || !clave) return { estado: 'SIN_CONFIGURAR' };

  const url = CEDULA_API_URL + '?app_id=' + encodeURIComponent(appId) + '&token=' + encodeURIComponent(clave) +
    '&nacionalidad=' + tipo + '&cedula=' + ced;
  // Sin try/catch: el servidor de Supabase hace la consulta entre dos pasadas de esta función.
  const resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  const codigo = resp.getResponseCode();
  let j = null;
  try { j = JSON.parse(resp.getContentText()); } catch (e) { j = null; }
  if (!j) return { estado: 'ERROR', mensaje: codigo ? 'El servicio de cédulas respondió ' + codigo + '.' : 'No se pudo conectar con el servicio de cédulas.' };
  const d = j.data || {};
  if (j.error || !d.primer_nombre && !d.primer_apellido) {
    const msj = txt_(j.error_str);
    const noExiste = !msj || /no\s+(se\s+)?(encontr|existe|registr)|not\s+found/i.test(msj);
    return noExiste ? { estado: 'NO_ENCONTRADA' } : { estado: 'ERROR', mensaje: 'Servicio de cédulas: ' + msj };
  }
  const nombre = [d.primer_nombre, d.segundo_nombre, d.primer_apellido, d.segundo_apellido]
    .map(function (s) { return txt_(s).trim(); }).filter(String).join(' ').toUpperCase().replace(/\s+/g, ' ');
  // Con el RIF completo (8 dígitos + verificador) el cliente queda listo para facturar.
  const rif = limpiarDoc_(d.rif).replace(/^[VE]/, '');
  const cedula8 = ('00000000' + ced).slice(-8);
  const documentoFinal = /^\d{9}$/.test(rif) && rif.slice(0, 8) === cedula8 && rifValido_(tipo, rif) ? rif : ced;
  return { estado: 'ENCONTRADA', nombre: nombre, tipoDoc: tipo, documento: documentoFinal, rif: documentoFinal.length === 9 };
}
