/**
 * ERP Repuestos Chinos — Esquema de la base de datos (Google Sheets).
 * Cada hoja es una tabla; la fila 1 son los encabezados.
 * Ejecuta instalar() una vez desde el editor de Apps Script.
 */

const TABLAS = {
  CONFIG:         ['CLAVE', 'VALOR', 'DESCRIPCION'],
  SEDES:          ['CODIGO', 'NOMBRE', 'RAZON_SOCIAL', 'RIF', 'ACTIVA', 'ORDEN'],
  ROLES:          ['ROL', 'DESCRIPCION', 'PERMISOS'],
  USUARIOS:       ['USUARIO', 'NOMBRE', 'ROL', 'SEDES', 'VER_OTRAS_SEDES', 'ACTIVO', 'CLAVE_HASH', 'DEBE_CAMBIAR', 'CREADO', 'ULTIMO_ACCESO'],
  PROVEEDORES:    ['ID', 'NOMBRE', 'RAZON_SOCIAL', 'ACTIVO'],
  CONFIG_PRECIO:  ['PROVEEDOR_ID', 'MODALIDAD', 'REPOSICION', 'IMPLICITO', 'MARGEN', 'IVA'],
  CATEGORIAS:     ['ID', 'NOMBRE'],
  ARTICULOS:      ['CODIGO', 'CODIGO_RCH', 'ARTICULO', 'APLICACION', 'MEDIDAS', 'OBSERVACIONES', 'PROVEEDOR', 'CATEGORIA',
                   'COSTO_ANT', 'COSTO_ACT', 'COSTO_REPOS', 'PRECIO', 'PRECIO_ANT', 'ACTIVO', 'ACTUALIZADO', 'ACTUALIZADO_POR'],
  EXISTENCIAS:    ['CODIGO'],               // + una columna por sede (se crea desde SEDES)
  KARDEX:         ['ID', 'FECHA', 'CODIGO', 'SEDE', 'TIPO', 'DOCUMENTO', 'ENTRADA', 'SALIDA', 'SALDO', 'COSTO', 'USUARIO', 'OBSERVACION'],
  MOTIVOS_AJUSTE: ['MOTIVO', 'TIPO'],
  AJUSTES:        ['ID', 'FECHA', 'SEDE', 'TIPO', 'MOTIVO', 'JUSTIFICACION', 'ESTADO', 'SOLICITADO_POR', 'RESUELTO_POR', 'FECHA_RESUELTO', 'COMENTARIO', 'TOTAL_COSTO'],
  AJUSTES_DET:    ['AJUSTE_ID', 'CODIGO', 'CANTIDAD', 'COSTO'],
  TRASLADOS:      ['ID', 'NUMERO', 'FECHA', 'ORIGEN', 'DESTINO', 'ESTADO', 'EMITIDO_POR', 'RECIBIDO_POR', 'FECHA_RECIBIDO', 'OBSERVACION', 'OBS_RECEPCION', 'TOTAL_COSTO'],
  TRASLADOS_DET:  ['TRASLADO_ID', 'CODIGO', 'CANT_ENVIADA', 'CANT_RECIBIDA', 'COSTO'],
  INTEREMPRESA:   ['ID', 'FECHA', 'ORIGEN_DOC', 'DOCUMENTO', 'SEDE_DEUDORA', 'SEDE_ACREEDORA', 'MONTO_USD', 'ESTADO', 'OBSERVACION'],
  TASAS:          ['FECHA', 'TASA_BCV', 'TASA_USADA', 'FUENTE', 'USUARIO'],
  METODOS_PAGO:   ['CODIGO', 'NOMBRE', 'MONEDA', 'ACTIVO', 'ORDEN'],
  CLIENTES:       ['ID', 'TIPO_DOC', 'DOCUMENTO', 'NOMBRE', 'TELEFONO', 'DIRECCION', 'CONTRIBUYENTE', 'LIMITE_CREDITO', 'DIAS_CREDITO',
                   'ACTIVO', 'CREADO', 'CREADO_POR', 'OBSERVACION'],
  NOTAS:          ['ID', 'NUMERO', 'SEDE', 'FECHA', 'CLIENTE_ID', 'CLIENTE_DOC', 'CLIENTE_NOMBRE', 'VEHICULO', 'SUBTOTAL_USD', 'DESCUENTO_PCT',
                   'DESCUENTO_USD', 'TOTAL_USD', 'TASA', 'TOTAL_BS', 'PAGADO_USD', 'VUELTO_USD', 'SALDO_USD', 'CONDICION', 'VENCE', 'ESTADO',
                   'FACTURA', 'VENDEDOR', 'OBSERVACION', 'COSTO_TOTAL', 'TRAZA', 'MODIFICADO_POR', 'FECHA_MOD', 'MOTIVO_ANULACION'],
  NOTAS_DET:      ['NOTA_ID', 'CODIGO', 'ARTICULO', 'PROVEEDOR', 'CANTIDAD', 'PRECIO', 'DESCUENTO_PCT', 'TOTAL', 'COSTO'],
  PAGOS:          ['ID', 'FECHA', 'NOTA_ID', 'NUMERO', 'SEDE', 'TIPO', 'METODO', 'MONEDA', 'MONTO', 'TASA', 'MONTO_USD', 'REFERENCIA', 'ESTADO', 'USUARIO'],
  COMPRAS:        ['ID', 'NUMERO', 'SEDE', 'FECHA', 'PROVEEDOR', 'FACTURA', 'FECHA_FACTURA', 'CONDICION', 'DIAS', 'VENCE', 'TOTAL_USD', 'PAGADO_USD',
                   'SALDO_USD', 'ESTADO', 'REGISTRADO_POR', 'OBSERVACION', 'TRAZA', 'MODIFICADO_POR', 'FECHA_MOD', 'MOTIVO_ANULACION'],
  COMPRAS_DET:    ['COMPRA_ID', 'CODIGO', 'CANTIDAD', 'COSTO', 'COSTO_ANTERIOR', 'TOTAL'],
  PAGOS_PROVEEDOR:['ID', 'FECHA', 'COMPRA_ID', 'NUMERO', 'SEDE', 'PROVEEDOR', 'METODO', 'MONTO_USD', 'REFERENCIA', 'USUARIO'],
  AUDITORIA:      ['FECHA', 'USUARIO', 'SEDE', 'MODULO', 'ACCION', 'REFERENCIA', 'DETALLE'],
};

// Columnas que deben guardarse como texto (códigos con ceros o espacios).
const COLUMNAS_TEXTO = {
  ARTICULOS: ['CODIGO', 'CODIGO_RCH'],
  EXISTENCIAS: ['CODIGO'],
  KARDEX: ['CODIGO', 'DOCUMENTO'],
  AJUSTES_DET: ['CODIGO'],
  TRASLADOS_DET: ['CODIGO'],
  USUARIOS: ['USUARIO', 'SEDES'],
  CLIENTES: ['DOCUMENTO', 'TELEFONO'],
  NOTAS: ['NUMERO', 'CLIENTE_DOC', 'FACTURA'],
  NOTAS_DET: ['CODIGO'],
  PAGOS: ['NUMERO', 'REFERENCIA'],
  COMPRAS: ['NUMERO', 'FACTURA'],
  COMPRAS_DET: ['CODIGO'],
  PAGOS_PROVEEDOR: ['NUMERO', 'REFERENCIA'],
};

const SEDES_INICIALES = [
  ['AV',  'Aviadores',          '', '', true, 1],
  ['SJ',  'San Jacinto',        '', '', true, 2],
  ['BQ',  'Barquisimeto Este',  '', '', true, 3],
  ['BQO', 'Barquisimeto Oeste', '', '', true, 4],
];

const PERMISOS_DISPONIBLES = {
  buscar:           'Buscar artículos y ver existencias',
  ver_costos:       'Ver costos y costo de reposición',
  kardex:           'Ver kárdex de movimientos',
  articulo_editar:  'Crear y editar artículos y precios',
  ajuste_solicitar: 'Solicitar ajustes de inventario',
  ajuste_aprobar:   'Aprobar o rechazar ajustes',
  traslado_emitir:  'Emitir traslados',
  traslado_recibir: 'Recibir traslados',
  traslado_anular:  'Anular traslados en tránsito',
  interempresa:     'Ver cuentas entre empresas',
  tasa_editar:      'Ajustar la tasa del día',
  auditoria:        'Ver auditoría',
  config:           'Configuración (usuarios, sedes, roles, precios)',
  indicadores:      'Ver indicadores de ventas y utilidad en el inicio',
  venta_crear:      'Vender: crear notas de entrega',
  venta_ver:        'Consultar notas de entrega',
  venta_modificar:  'Modificar notas: factura, cliente y pagos (firma MODIFICADO)',
  venta_anular:     'Anular notas de entrega (devuelve la mercancía)',
  descuento_libre:  'Dar descuentos por encima del máximo configurado',
  clientes:         'Crear y editar clientes',
  credito_limite:   'Asignar límite y días de crédito a clientes',
  cxc:              'Cuentas por cobrar: ver saldos y registrar abonos',
  compra_registrar: 'Registrar compras (entra la mercancía y se actualiza el costo)',
  compra_ver:       'Consultar compras',
  compra_modificar: 'Modificar datos de una compra (firma MODIFICADO)',
  compra_anular:    'Anular compras (retira la mercancía)',
  cxp:              'Cuentas por pagar y pagos a proveedores',
};

const ROLES_INICIALES = [
  ['VENDEDOR', 'Vendedor / Cajero', 'buscar,venta_crear,venta_ver,clientes,cxc'],
  ['ALMACEN',  'Almacén',           'buscar,kardex,ajuste_solicitar,traslado_emitir,traslado_recibir,compra_registrar,compra_ver'],
  ['GERENTE',  'Gerente de tienda', 'buscar,ver_costos,kardex,articulo_editar,ajuste_solicitar,ajuste_aprobar,traslado_emitir,traslado_recibir,traslado_anular,interempresa,tasa_editar,auditoria,' +
                                    'indicadores,venta_crear,venta_ver,venta_modificar,venta_anular,descuento_libre,clientes,credito_limite,cxc,compra_registrar,compra_ver,compra_modificar,compra_anular,cxp'],
  ['ADMIN',    'Dueño / Administrador', '*'],
];

const CONFIG_INICIAL = [
  ['EMPRESA_NOMBRE', 'Repuestos Chinos', 'Nombre que aparece en la barra y reportes'],
  ['TASA_API_URL', 'https://ve.dolarapi.com/v1/dolares/oficial', 'Servicio para obtener la tasa BCV automáticamente'],
  ['AJUSTE_AUTOAPROBAR', 'NO', 'SI = quien tiene permiso de aprobar puede aprobar sus propios ajustes'],
  ['PERMITIR_STOCK_NEGATIVO', 'NO', 'SI = permite dejar existencias en negativo'],
  ['MODALIDADES_PRECIO', 'NORMAL,USDT,DOLAR', 'NORMAL = Bs. · USDT = cripto · DOLAR = efectivo $'],
  ['DIAS_CREDITO', '15', 'Días de crédito por defecto para clientes sin días asignados'],
  ['DESCUENTO_MAX_PCT', '10', 'Descuento máximo (%) por línea o por nota sin el permiso de descuento libre'],
  ['DIAS_CREDITO_PROVEEDOR', '30', 'Días de crédito por defecto en compras a crédito'],
  ['NOTA_PIE', 'Nota de entrega · Documento sin valor fiscal', 'Texto al pie de la nota de entrega impresa'],
  ['BD_ORIGEN_ID', '1tg6V3tXeUZyXs80a1cZmUrzCiOZ0_zRJttOBDxSlNWM', 'Libro "BD RCH Automatizado" para la migración'],
];

// Métodos de pago (las columnas de pago de NOTAS del sistema anterior).
// MONEDA BS: el monto se convierte a $ con la tasa de la nota. Editables en la hoja METODOS_PAGO.
const METODOS_INICIALES = [
  ['BSS', 'Efectivo Bs', 'BS', true, 1],
  ['PM', 'Pago móvil', 'BS', true, 2],
  ['TRANS', 'Transferencia Bs', 'BS', true, 3],
  ['DEBITO', 'Punto de venta (débito)', 'BS', true, 4],
  ['CREDITO', 'Punto de venta (crédito)', 'BS', true, 5],
  ['DOLAR', 'Efectivo $', 'USD', true, 6],
  ['ZELLE', 'Zelle', 'USD', true, 7],
  ['USDT', 'USDT (cripto)', 'USD', true, 8],
  ['PANAMA', 'Banco Panamá', 'USD', true, 9],
  ['PAYPAL', 'PayPal', 'USD', true, 10],
  ['BANRCH', 'Cuenta BANRCH', 'BS', true, 11],
  ['PROVRCH', 'Cuenta PROVRCH', 'BS', true, 12],
  ['PROVERM', 'Cuenta PROVERM', 'BS', true, 13],
];

const MOTIVOS_INICIALES = [
  ['Conteo físico (sobrante)', 'POSITIVO'],
  ['Devolución de cliente', 'POSITIVO'],
  ['Mercancía sin registrar', 'POSITIVO'],
  ['Conteo físico (faltante)', 'NEGATIVO'],
  ['Pieza dañada', 'NEGATIVO'],
  ['Garantía a proveedor', 'NEGATIVO'],
  ['Consumo interno', 'NEGATIVO'],
  ['Pérdida / robo', 'NEGATIVO'],
  ['Corrección de error de carga', 'AMBOS'],
];

/**
 * Crea (o completa) todas las hojas, datos iniciales y el usuario administrador.
 * Es seguro ejecutarla varias veces: no borra datos.
 */
function instalar() {
  const ss = ss_();
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', ss.getId());

  Object.keys(TABLAS).forEach(function (nombre) {
    let sh = ss.getSheetByName(nombre);
    if (!sh) sh = ss.insertSheet(nombre);
    const enc = TABLAS[nombre];
    const actual = sh.getLastColumn() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0] : [];
    enc.forEach(function (c) { if (actual.indexOf(c) < 0) actual.push(c); });
    if (actual.length > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), actual.length - sh.getMaxColumns());
    sh.getRange(1, 1, 1, actual.length).setValues([actual]).setFontWeight('bold').setBackground('#1e3a5f').setFontColor('#ffffff');
    sh.setFrozenRows(1);
    (COLUMNAS_TEXTO[nombre] || []).forEach(function (c) {
      const i = actual.indexOf(c);
      if (i >= 0) sh.getRange(1, i + 1, sh.getMaxRows(), 1).setNumberFormat('@');
    });
  });

  sembrar_('SEDES', SEDES_INICIALES);
  sembrar_('ROLES', ROLES_INICIALES);
  sembrar_('CONFIG', CONFIG_INICIAL);
  sembrar_('MOTIVOS_AJUSTE', MOTIVOS_INICIALES);
  sembrar_('METODOS_PAGO', METODOS_INICIALES);
  completarConfig_();
  asegurarColumnasSedes_();

  if (!objetos_('USUARIOS').some(function (u) { return u.ROL === 'ADMIN'; })) {
    agregar_('USUARIOS', [{
      USUARIO: 'admin', NOMBRE: 'Administrador', ROL: 'ADMIN', SEDES: '*', VER_OTRAS_SEDES: true,
      ACTIVO: true, CLAVE_HASH: hashClave_('admin', 'cambiar123'), DEBE_CAMBIAR: true, CREADO: new Date(),
    }]);
  }

  const hoja1 = ss.getSheetByName('Hoja 1') || ss.getSheetByName('Sheet1');
  if (hoja1 && hoja1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(hoja1);

  instalarDisparadores_();
  limpiarCaches_();
  return 'Instalación completa. Usuario inicial: admin (debe cambiar la clave al entrar).';
}

/** Agrega a CONFIG los parámetros de versiones nuevas sin tocar los existentes. */
function completarConfig_() {
  const claves = objetos_('CONFIG').map(function (c) { return txt_(c.CLAVE); });
  const faltan = CONFIG_INICIAL.filter(function (c) { return claves.indexOf(c[0]) < 0; });
  if (faltan.length) agregar_('CONFIG', faltan.map(function (c) { return { CLAVE: c[0], VALOR: c[1], DESCRIPCION: c[2] }; }));
}

function sembrar_(tabla, filas) {
  const sh = hoja_(tabla);
  if (sh.getLastRow() > 1) return;
  const ancho = TABLAS[tabla].length;
  sh.getRange(2, 1, filas.length, ancho).setValues(filas.map(function (f) { return f.slice(0, ancho); }));
}

/** EXISTENCIAS tiene una columna por cada sede activa o inactiva registrada en SEDES. */
function asegurarColumnasSedes_() {
  const sh = hoja_('EXISTENCIAS');
  const enc = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0];
  const faltan = objetos_('SEDES').map(function (s) { return String(s.CODIGO); })
    .filter(function (c) { return c && enc.indexOf(c) < 0; });
  if (!faltan.length) return;
  const extra = enc.length + faltan.length - sh.getMaxColumns();
  if (extra > 0) sh.insertColumnsAfter(sh.getMaxColumns(), extra);
  sh.getRange(1, enc.length + 1, 1, faltan.length).setValues([faltan])
    .setFontWeight('bold').setBackground('#1e3a5f').setFontColor('#ffffff');
  if (sh.getLastRow() > 1) {
    const ceros = [];
    for (let i = 0; i < sh.getLastRow() - 1; i++) ceros.push(faltan.map(function () { return 0; }));
    sh.getRange(2, enc.length + 1, ceros.length, faltan.length).setValues(ceros);
  }
}

function instalarDisparadores_() {
  const existe = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'actualizarTasaDiaria'; });
  if (!existe) ScriptApp.newTrigger('actualizarTasaDiaria').timeBased().everyDays(1).atHour(7).create();
}
