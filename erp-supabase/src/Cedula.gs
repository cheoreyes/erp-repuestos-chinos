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
  // El cliente se guarda con su cédula; el RIF se toma al facturar (rifParaFactura_).
  return { estado: 'ENCONTRADA', nombre: nombre, tipoDoc: tipo, documento: ced, rif: rifDeServicio_(tipo, ced, d.rif) };
}

/** RIF (9 dígitos) que devolvió el servicio, solo si corresponde a la cédula y su dígito es válido; si no, ''. */
function rifDeServicio_(tipo, ced, rifTxt) {
  const rif = limpiarDoc_(rifTxt).replace(/^[VE]/, '');
  return /^\d{9}$/.test(rif) && rif.slice(0, 8) === ('00000000' + ced).slice(-8) && rifValido_(tipo, rif) ? rif : '';
}

/**
 * RIF propuesto para la factura: { rif: 'V-123456789' o '', fuente: FICHA | SERVICIO | CALCULADO | FALTA }.
 * Si el cliente (V o E) solo tiene la cédula, se verifica en cedula.com.ve y se toma su RIF; si el servicio no está
 * configurado o no responde, se calcula (cédula + dígito del SENIAT). Empresas (J, G) y pasaportes: el de la ficha.
 */
function rifPropuesto_(cliente) {
  const tipo = txt_(cliente.TIPO_DOC).toUpperCase() || 'V';
  const n = limpiarDoc_(cliente.DOCUMENTO).replace(/^[VEJGP]/, '').replace(/\D/g, '');
  if (n.length === 9) return { rif: tipo + '-' + n, fuente: 'FICHA' };
  const ced = n.replace(/^0+/, '');
  if (['V', 'E'].indexOf(tipo) < 0 || ced.length < 5 || ced.length > 8) return { rif: '', fuente: 'FALTA' };
  const appId = config_('CEDULA_APP_ID', ''), clave = config_('CEDULA_TOKEN', '');
  if (appId && clave) {
    const resp = UrlFetchApp.fetch(CEDULA_API_URL + '?app_id=' + encodeURIComponent(appId) + '&token=' + encodeURIComponent(clave) +
      '&nacionalidad=' + tipo + '&cedula=' + ced, { muteHttpExceptions: true });
    let j = null;
    try { j = JSON.parse(resp.getContentText()); } catch (e) { j = null; }
    const rif = j && !j.error && j.data ? rifDeServicio_(tipo, ced, j.data.rif) : '';
    if (rif) return { rif: tipo + '-' + rif, fuente: 'SERVICIO' };
  }
  const ocho = ('00000000' + ced).slice(-8);
  return { rif: tipo + '-' + ocho + rifDigito_(tipo, ocho + '0'), fuente: 'CALCULADO' };
}

/** RIF que se propone en la pantalla de facturar (se puede cambiar si la factura va con otro RIF). */
function rifFactura(token, clienteId) {
  const ses = sesion_(token);
  exigir_(ses, 'facturar');
  return rifPropuesto_(clienteFila_(clienteId));
}

/**
 * Documento (TIPO-RIF de 9 dígitos) con que sale la factura. rifEscrito: el que se dejó o cambió en la pantalla;
 * se revisa su dígito verificador. Sin él, el propuesto.
 */
function rifParaFactura_(cliente, rifEscrito) {
  const esc = limpiarDoc_(rifEscrito);
  if (esc) {
    const m = /^([VEJGP])?(\d{9})$/.exec(esc);
    if (!m) throw new Error('El RIF de la factura debe tener la letra y 9 dígitos (ej. V-12345678-9).');
    const tipo = m[1] || txt_(cliente.TIPO_DOC).toUpperCase() || 'V';
    if (!rifValido_(tipo, m[2])) throw new Error('El RIF ' + tipo + '-' + m[2].slice(0, 8) + '-' + m[2].slice(8) + ' no es válido: el dígito verificador no corresponde. Revísalo.');
    return tipo + '-' + m[2];
  }
  const p = rifPropuesto_(cliente);
  if (!p.rif) throw new Error('Para facturar, el cliente ' + txt_(cliente.NOMBRE) + ' necesita el RIF completo (9 dígitos, ej. J-12345678-9): escríbelo en la factura o en su ficha.');
  return p.rif;
}
