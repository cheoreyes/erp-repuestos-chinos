// Entrega 16: consulta de cédula (cedula.com.ve) para clientes nuevos y validación del dígito verificador del RIF.
{
  console.log('\n— Entrega 16: consulta de cédula y validación del RIF —');
  // RIF con dígito conocido: G-20009997-6 y J-50280036-0.
  ok(R(`rifDigito_('G', '200099976')`) === 6 && R(`rifDigito_('J', 'J502800360')`) === 0, 'dígito verificador del RIF según el SENIAT');
  ok(R(`rifValido_('G', '200099976')`) && !R(`rifValido_('G', '200099975')`) && R(`rifValido_('V', '12345678')`) && R(`rifValido_('P', '123456789')`),
    'solo se revisa el RIF de 9 dígitos V, E, J o G');
  falla(() => R(`guardarCliente(__A, ${J({ tipoDoc: 'J', documento: '50280036-5', nombre: 'EMPRESA RIF MALO' })})`), 'no es válido', 'no se guarda un cliente con el RIF mal escrito');

  // Servicio simulado: 23456789 existe (con RIF), 23456780 no aparece, 23456781 hace fallar el servicio.
  const dv = R(`rifDigito_('V', '234567890')`);
  R(`UrlFetchApp.fetch = function (url, o) {
    var ced = /[?&]cedula=(\\d+)/.exec(url)[1];
    __urlsCedula = (typeof __urlsCedula === 'undefined' ? 0 : __urlsCedula) + 1;
    var r = ced === '23456789' ? { error: false, error_str: false, data: { nacionalidad: 'V', cedula: 23456789, rif: 'V23456789${dv}', primer_apellido: 'perez', segundo_apellido: 'gil',
      primer_nombre: 'ana', segundo_nombre: 'maria', cne: {} } } : ced === '23456780' ? { error: true, error_str: 'Cédula no encontrada', data: false } : null;
    return { getResponseCode: function () { return r ? 200 : 503; }, getContentText: function () { return r ? JSON.stringify(r) : 'Service Unavailable'; } };
  }; true`);
  // Un sistema ya instalado no tiene los parámetros nuevos: se agregan al abrir Configuración.
  R(`(function(){ Repo.filas('CONFIG').filter(function (c) { return /^CEDULA_/.test(txt_(c.CLAVE)); })
    .forEach(function (c) { Repo.actualizar('CONFIG', c._fila, { CLAVE: 'PRUEBA_' + txt_(c.CLAVE) }); }); limpiarCaches_(); return true; })()`);
  ok(!R(`Repo.filas('CONFIG').some(function (c) { return txt_(c.CLAVE) === 'CEDULA_TOKEN'; })`), 'un sistema instalado antes no tiene los parámetros de cédula');
  ok(R('getConfiguracion(__A)').parametros.filter(p => /^CEDULA_/.test(p.clave)).length === 2, 'al abrir Configuración aparecen CEDULA_APP_ID y CEDULA_TOKEN');
  ok(R(`consultarCedula(__A, 'V', '23456789')`).estado === 'SIN_CONFIGURAR', 'sin APP-ID y token no se consulta');
  R('guardarParametro(__A, "CEDULA_APP_ID", "app-prueba")');
  R('guardarParametro(__A, "CEDULA_TOKEN", "token-secreto-prueba")');
  const par = R('getConfiguracion(__A)').parametros.find(p => p.clave === 'CEDULA_TOKEN');
  ok(par && par.secreto && par.guardado && par.valor === '', 'el token no se muestra en Configuración');
  const aud = R(`JSON.stringify(Repo.filas('AUDITORIA').filter(function (a) { return txt_(a.REFERENCIA || a.DOCUMENTO || '').indexOf('CEDULA_TOKEN') >= 0 || JSON.stringify(a).indexOf('CEDULA_TOKEN') >= 0; }))`);
  ok(aud.indexOf('token-secreto-prueba') < 0, 'el token no queda en la auditoría');

  const enc = R(`consultarCedula(__A, 'V', '23.456.789')`);
  ok(enc.estado === 'ENCONTRADA' && enc.nombre === 'ANA MARIA PEREZ GIL' && enc.documento === '23456789' && enc.rif === '23456789' + dv, `trae nombres y apellidos; el cliente queda con su cédula (${enc.nombre} V-${enc.documento})`);
  ok(R(`consultarCedula(__A, 'V', '23456780')`).estado === 'NO_ENCONTRADA', 'cédula que no aparece en el servicio');
  const err = R(`consultarCedula(__A, 'V', '23456781')`);
  ok(err.estado === 'ERROR' && /503/.test(err.mensaje) && err.mensaje.indexOf('token') < 0, 'si el servicio falla, avisa sin mostrar el token');
  ok(R(`consultarCedula(__A, 'J', '502800360')`).estado === 'NO_APLICA' && R(`consultarCedula(__A, 'V', '123')`).estado === 'NO_APLICA', 'empresas (J, G) y números cortos no se consultan');

  const nuevo = R(`guardarCliente(__A, ${J({ tipoDoc: 'V', documento: enc.documento, nombre: enc.nombre })})`);
  const antes = R('__urlsCedula');
  const ex = R(`consultarCedula(__A, 'V', '23456789')`);
  ok(ex.estado === 'EXISTE' && ex.cliente.id === nuevo.id && R('__urlsCedula') === antes, 'si ya es cliente (por cédula o RIF), lo devuelve sin gastar consulta');
  // Al facturar, el RIF sale del servicio; sin servicio se calcula (cédula + dígito). Empresas sin RIF completo no se facturan.
  const antesF = R('__urlsCedula');
  ok(R(`rifParaFactura_({ TIPO_DOC: 'V', DOCUMENTO: '23456789', NOMBRE: 'ANA' })`) === 'V-23456789' + dv && R('__urlsCedula') === antesF + 1, 'al facturar, el RIF se verifica en cedula.com.ve');
  ok(R(`rifParaFactura_({ TIPO_DOC: 'V', DOCUMENTO: '23456781', NOMBRE: 'X' })`) === 'V-23456781' + R(`rifDigito_('V', '234567810')`), 'si el servicio falla, el RIF se calcula con el dígito del SENIAT');
  ok(R(`rifParaFactura_({ TIPO_DOC: 'V', DOCUMENTO: 'V-29678610', NOMBRE: 'X' })`) === 'V-296786108', 'ejemplo real: V-29678610 → V-29678610-8');
  ok(R(`rifParaFactura_({ TIPO_DOC: 'J', DOCUMENTO: '502800360', NOMBRE: 'X' })`) === 'J-502800360', 'quien ya tiene el RIF completo no gasta consulta');
  falla(() => R(`rifParaFactura_({ TIPO_DOC: 'J', DOCUMENTO: '5028003', NOMBRE: 'EMPRESA X' })`), 'RIF completo', 'una empresa sin RIF completo no se factura');
  ok(R(`rifFactura(__A, ${nuevo.id})`).fuente === 'SERVICIO' && R(`rifFactura(__A, ${nuevo.id})`).rif === 'V-23456789' + dv, 'la pantalla de facturar propone el RIF verificado');
  ok(R(`rifParaFactura_({ TIPO_DOC: 'V', DOCUMENTO: '23456789', NOMBRE: 'ANA' }, 'J-50280036-0')`) === 'J-502800360', 'se puede facturar con otro RIF escrito en la factura');
  falla(() => R(`rifParaFactura_({ TIPO_DOC: 'V', DOCUMENTO: '23456789', NOMBRE: 'ANA' }, 'J-50280036-5')`), 'no es válido', 'el RIF escrito se revisa con su dígito verificador');
  falla(() => R(`rifParaFactura_({ TIPO_DOC: 'V', DOCUMENTO: '23456789', NOMBRE: 'ANA' }, 'V-2345678')`), '9 dígitos', 'el RIF escrito debe tener 9 dígitos');
  R('guardarParametro(__A, "CEDULA_TOKEN", "")');
  ok(R(`rifParaFactura_({ TIPO_DOC: 'V', DOCUMENTO: '7654321', NOMBRE: 'X' })`) === 'V-07654321' + R(`rifDigito_('V', '076543210')`), 'sin servicio configurado, el RIF se calcula (cédula de 7 dígitos con cero)');
  R('guardarParametro(__A, "CEDULA_APP_ID", "")');
}
