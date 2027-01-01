/**
 * ERP Repuestos Chinos v2 — Esquema de la base de datos (Google Sheets).
 * Cada hoja es una tabla; la fila 1 son los encabezados.
 * Ejecuta instalar() una vez desde el editor de Apps Script (es seguro repetirlo).
 */

const TABLAS = {
  CONFIG:          ['CLAVE', 'VALOR', 'DESCRIPCION'],
  SEDES:           ['CODIGO', 'NOMBRE', 'RAZON_SOCIAL', 'RIF', 'DIRECCION', 'ACTIVA', 'ORDEN', 'ZONA', 'PCT_GASTOS'],
  ROLES:           ['ROL', 'DESCRIPCION', 'PERMISOS', 'TOPE_DESCUENTO'],
  USUARIOS:        ['USUARIO', 'NOMBRE', 'ROL', 'SEDES', 'VER_OTRAS_SEDES', 'ACTIVO', 'CLAVE_HASH', 'DEBE_CAMBIAR', 'CREADO', 'ULTIMO_ACCESO',
                    'CREA_PRODUCTOS', 'MODIFICA_PRODUCTOS'],
  TASAS:           ['FECHA', 'TASA_BCV', 'TASA_USADA', 'FUENTE', 'USUARIO', 'TASA_IMPLICITA', 'TASA_EURO', 'TASA_USDT'],
  AUDITORIA:       ['FECHA', 'USUARIO', 'SEDE', 'MODULO', 'ACCION', 'REFERENCIA', 'DETALLE', 'NOMBRE'],

  // Catálogo: un ARTÍCULO (código interno) puede venir de varios proveedores; cada combinación es un ÍTEM
  // con su propio código de proveedor, costos, precios y existencias.
  PROVEEDORES:     ['NOMBRE', 'RAZON_SOCIAL', 'RIF', 'COLOR', 'REPOSICION', 'APLICA_IMPLICITO', 'IMPLICITO', 'MARGEN_1', 'MARGEN_2',
                    'IVA_VENTA', 'IVA_COMPRAS', 'DESCUENTO_COMPRAS', 'DIAS_CREDITO', 'ACTIVO', 'OBSERVACION', 'FORMATO_LISTA',
                    'DOC_COMPRA', 'DESCUENTO_COMPRAS_2', 'TELEFONO', 'FORMATO_COMPRA'],
  CATEGORIAS:      ['NOMBRE'],
  ARTICULOS:       ['CODIGO_INTERNO', 'DESCRIPCION', 'APLICACION', 'MEDIDA', 'CATEGORIA', 'OBSERVACION', 'ACTIVO', 'CREADO', 'ACTUALIZADO', 'ACTUALIZADO_POR'],
  ITEMS:           ['ID', 'CODIGO_INTERNO', 'PROVEEDOR', 'CODIGO_PROVEEDOR', 'COSTO_1', 'COSTO_2', 'COSTO_REPOS', 'PRECIO_1', 'PRECIO_2',
                    'COSTO_ANT', 'FECHA_COSTO', 'ACTIVO', 'ACTUALIZADO', 'ACTUALIZADO_POR'],
  HIST_PRECIOS:    ['ID', 'FECHA', 'ITEM_ID', 'CAMPO', 'ANTERIOR', 'NUEVO', 'VARIACION_PCT', 'DOCUMENTO', 'USUARIO', 'REVISADA', 'REVISADA_POR'],

  // Inventario
  EXISTENCIAS:     ['ITEM_ID'],              // + una columna por almacén: cada tienda y TRANSITO
  KARDEX:          ['ID', 'FECHA', 'ITEM_ID', 'ALMACEN', 'TIPO', 'DOCUMENTO', 'ENTRADA', 'SALIDA', 'SALDO', 'COSTO', 'USUARIO', 'OBSERVACION'],
  MOTIVOS_AJUSTE:  ['MOTIVO', 'TIPO', 'CLASE'],
  AJUSTES:         ['ID', 'FECHA', 'SEDE', 'TIPO', 'MOTIVO', 'CLASE', 'JUSTIFICACION', 'ESTADO', 'SOLICITADO_POR', 'RESUELTO_POR', 'FECHA_RESUELTO', 'COMENTARIO', 'TOTAL_COSTO'],
  AJUSTES_DET:     ['AJUSTE_ID', 'ITEM_ID', 'CANTIDAD', 'COSTO'],
  TRASLADOS:       ['ID', 'NUMERO', 'FECHA', 'ORIGEN', 'DESTINO', 'ESTADO', 'EMITIDO_POR', 'RECIBIDO_POR', 'FECHA_RECIBIDO', 'OBSERVACION', 'OBS_RECEPCION',
                    'TOTAL_COSTO', 'DIFERENCIA_RESUELTA', 'RESUELTO_POR', 'FECHA_RESUELTO', 'OBS_RESOLUCION',
                    'SOLICITADO_POR', 'FECHA_SOLICITUD', 'FECHA_EMISION', 'MOTIVO_RECHAZO'],
  TRASLADOS_DET:   ['TRASLADO_ID', 'ITEM_ID', 'CANT_ENVIADA', 'CANT_RECIBIDA', 'COSTO', 'CANT_SOLICITADA'],
  INTEREMPRESA:    ['ID', 'FECHA', 'ORIGEN_DOC', 'DOCUMENTO', 'SEDE_DEUDORA', 'SEDE_ACREEDORA', 'MONTO_USD', 'ESTADO', 'OBSERVACION'],

  // Compras
  COMPRAS:         ['ID', 'NUMERO', 'SEDE', 'FECHA', 'PROVEEDOR', 'FACTURA', 'FECHA_FACTURA', 'CONDICION', 'DIAS', 'VENCE',
                    'SUBTOTAL', 'DESC_TIPO', 'DESC_VALOR', 'DESCUENTO', 'BASE', 'IVA_PCT', 'IVA', 'TOTAL', 'PAGADO', 'SALDO', 'ESTADO',
                    'REGISTRADO_POR', 'OBSERVACION', 'TRAZA', 'MODIFICADO_POR', 'FECHA_MOD', 'MOTIVO_ANULACION',
                    'TIPO_DOC', 'DESC_VALOR_2', 'DESCUENTO_2', 'AJUSTE', 'AJUSTE_OBS'],
  COMPRAS_DET:     ['COMPRA_ID', 'ITEM_ID', 'CANTIDAD', 'COSTO_FACTURA', 'IMPORTE', 'DESCUENTO', 'IVA', 'COSTO_1', 'COSTO_1_ANTERIOR', 'COSTO_2', 'AJUSTE'],
  // Hasta la versión 3.0: pagos por compra. Desde la 3.1 se usan CXP_ABONOS / CXP_APLICA (la hoja queda como histórico).
  PAGOS_PROVEEDOR: ['ID', 'FECHA', 'COMPRA_ID', 'NUMERO', 'SEDE', 'PROVEEDOR', 'METODO', 'MONTO', 'REFERENCIA', 'ORIGEN', 'USUARIO', 'PAGO_ID'],

  // Cuenta corriente del proveedor por ZONA (Maracay = AV + SJ, Barquisimeto = BQ + BQO), en dólares.
  // Cargos (CXP_DOCS): compras, notas de débito, ajustes e histórico importado; cada uno con su saldo.
  // Abonos (CXP_ABONOS): pagos en cualquier moneda, notas de crédito y ajustes. Se aplican a los cargos
  // del más antiguo al más nuevo (CXP_APLICA); lo no aplicado queda como saldo a favor de la empresa.
  CXP_DOCS:        ['ID', 'FECHA', 'ZONA', 'SEDE', 'PROVEEDOR', 'TIPO', 'DOCUMENTO', 'COMPRA_ID', 'MONTO', 'PAGADO', 'SALDO', 'DIAS', 'VENCE',
                    'ESTADO', 'CONCILIADO', 'OBSERVACION', 'ORIGEN', 'USUARIO', 'CREADO', 'ANULADO_POR', 'MOTIVO_ANULACION'],
  CXP_ABONOS:      ['ID', 'NUMERO', 'FECHA', 'ZONA', 'PROVEEDOR', 'TIPO', 'CUENTA_ID', 'CUENTA', 'MONEDA', 'MONTO_MONEDA', 'TASA', 'BCV',
                    'MONTO_USD', 'PAGO_BCV', 'DIFERENCIA', 'REFERENCIA', 'DOCUMENTO', 'APLICADO', 'SIN_APLICAR', 'ESTADO', 'CONCILIADO',
                    'OBSERVACION', 'ORIGEN', 'USUARIO', 'CREADO', 'ANULADO_POR', 'MOTIVO_ANULACION', 'PAGO_ID', 'GARANTIA_ID', 'COMPRA_ID'],
  CXP_APLICA:      ['ID', 'FECHA', 'ABONO_ID', 'DOC_ID', 'MONTO', 'USUARIO', 'ESTADO'],

  // Listas de precios que envían los proveedores (la última de cada uno queda VIGENTE) y pedidos a proveedores.
  LISTAS_PROV:     ['ID', 'FECHA', 'PROVEEDOR', 'ORIGEN', 'FILAS', 'EMPAREJADAS', 'USUARIO', 'VIGENTE', 'OBSERVACION'],
  // v3.10: cómo escribe cada proveedor un artículo en su factura (código o, si no usa código, la descripción) → ítem.
  EQUIV_PROV:      ['ID', 'PROVEEDOR', 'CLAVE', 'TEXTO', 'MODELO', 'ITEM_ID', 'USUARIO', 'FECHA'],
  LISTAS_PROV_DET: ['LISTA_ID', 'PROVEEDOR', 'CODIGO', 'CLAVE', 'DESCRIPCION', 'PRECIO', 'ITEM_ID'],
  PEDIDOS_PROV:    ['ID', 'NUMERO', 'FECHA', 'SEDE', 'PROVEEDOR', 'ESTADO', 'USUARIO', 'OBSERVACION', 'TOTAL', 'COMPRAS', 'FECHA_ENVIO',
                    'ANULADO_POR', 'MOTIVO_ANULACION', 'FECHA_RECEPCION', 'EXTRA_UNIDADES', 'EXTRA_ARTICULOS', 'CERRADO_POR', 'MOTIVO_CIERRE', 'PASADO_A', 'DE_PEDIDO'],
  // v3.7 Entrega 9: NEGADA = pedido y no despachado (al cerrar o pasar los faltantes); PASADA_A = pedido nuevo al que pasó.
  PEDIDOS_PROV_DET: ['PEDIDO_ID', 'ITEM_ID', 'CODIGO', 'DESCRIPCION', 'CANTIDAD', 'PRECIO', 'RECIBIDA', 'ORIGEN', 'NEGADA', 'PASADA_A'],

  // Métodos de pago. GRUPO: DIVISA → se cobra a Precio 1 · BS → se cobra a Precio 2.
  METODOS_PAGO:    ['CODIGO', 'NOMBRE', 'GRUPO', 'MONEDA', 'TIPO', 'PIDE', 'ACTIVO', 'ORDEN'],

  // Ventas (Fase 2)
  CLIENTES:        ['ID', 'TIPO_DOC', 'DOCUMENTO', 'NOMBRE', 'TELEFONO', 'DIRECCION', 'CONTRIBUYENTE', 'LIMITE_CREDITO', 'DIAS_CREDITO',
                    'SALDO_FAVOR', 'ACTIVO', 'CREADO', 'CREADO_POR', 'OBSERVACION', 'CORREO', 'CREDITO_ACTIVO', 'ELIMINADO'],
  MOV_SALDO_FAVOR: ['ID', 'FECHA', 'CLIENTE_ID', 'ORIGEN', 'MONTO', 'SALDO', 'DOCUMENTO', 'USUARIO', 'OBSERVACION', 'SEDE', 'AUTORIZO'],
  NOTAS:           ['ID', 'NUMERO', 'TIPO', 'SEDE', 'FECHA', 'ESTADO', 'CLIENTE_ID', 'CLIENTE_DOC', 'CLIENTE_NOMBRE', 'VEHICULO',
                    'TASA', 'DESC_PCT', 'TOTAL_P1', 'TOTAL_P2', 'COSTO_C1', 'COSTO_C2', 'FRACCION_DIVISA', 'TOTAL_USD', 'TOTAL_BS',
                    'PAGADO_USD', 'VUELTO_USD', 'VUELTO_DESTINO', 'SALDO_USD', 'CONDICION', 'VENCE', 'COSTO_REAL', 'UTILIDAD_REAL',
                    'AUTORIZO_DESCUENTO', 'RESERVA_HASTA', 'ORIGEN_ID', 'CONVERTIDA_EN', 'VENDEDOR', 'FECHA_COBRO', 'OBSERVACION',
                    'FACTURA', 'CONTROL_FISCAL', 'TRAZA', 'ANULADA_POR', 'MOTIVO_ANULACION', 'CAJA_ID', 'VUELTO_MONEDA',
                    'AJUSTE_USD', 'AJUSTE_UTILIDAD', 'TIPO_PRECIO', 'TASA_BCV', 'TASA_IMPLICITA', 'OBS_INTERNA', 'IVA_USD', 'PRECIO_BAJO_COSTO',
                    'AUTORIZO_PRECIO', 'DELIVERY_PAGA', 'DELIVERY_USD', 'DELIVERY_ORIGEN', 'DELIVERY_CUENTA', 'DELIVERY_GASTO_ID', 'AUTORIZO_FAVOR', 'ENVIADA_CAJA', 'AJUSTE_CUADRE_USD',
                    'AJUSTE_TIPO', 'AUTORIZO_AJUSTE', 'FLETE_USD', 'FLETE_DETALLE', 'VERIFICADA_POR', 'VERIFICADA_EL'],
  FACTURAS:        ['ID', 'FECHA', 'NOTA_ID', 'NOTA_NUMERO', 'SEDE', 'CLIENTE_ID', 'CLIENTE_DOC', 'CLIENTE_NOMBRE', 'NUMERO_FACTURA', 'NUMERO_CONTROL',
                    'IVA_PCT', 'TASA', 'TOTAL_USD', 'BASE_USD', 'IVA_USD', 'TOTAL_BS', 'BASE_BS', 'IVA_BS', 'ESTADO', 'USUARIO',
                    'ANULADA_POR', 'FECHA_ANULACION', 'MOTIVO_ANULACION',
                    'RIF', 'ORIGEN', 'CONDICION', 'DIAS', 'VENCE', 'NOTAS', 'COSTO_BS', 'SALDO_BS', 'OBSERVACION', 'TIPO_PAGO', 'RET_PCT', 'RET_BS'],
  NOTAS_DET:       ['NOTA_ID', 'ITEM_ID', 'CANTIDAD', 'PRECIO_1', 'PRECIO_2', 'COSTO_1', 'COSTO_2', 'DESC_PCT', 'TOTAL_P1', 'TOTAL_P2', 'DEVUELTA', 'ORIGEN', 'PRECIO_LISTA'],
  // Venta perdida: el cliente pidió un artículo agotado. Sirve para orientar las compras.
  VENTAS_PERDIDAS: ['ID', 'FECHA', 'SEDE', 'ITEM_ID', 'CANTIDAD', 'CLIENTE', 'USUARIO', 'OBSERVACION', 'DESCRIPCION', 'VEHICULO', 'REFERENCIA'],

  // Postventa (Fase 4): devoluciones, cambios de pieza y modificaciones de notas. DIFERENCIA > 0 se cobra; < 0 se devuelve.
  DEVOLUCIONES:    ['ID', 'NUMERO', 'FECHA', 'SEDE', 'TIPO', 'NOTA_ID', 'NOTA_NUMERO', 'CLIENTE_ID', 'CLIENTE_NOMBRE', 'VALOR_DEVUELTO', 'VALOR_ENTREGADO',
                    'DIFERENCIA', 'REBAJA_DEUDA', 'A_DEUDA', 'COBRADO', 'SALDO_FAVOR', 'REINTEGRO_USD', 'REINTEGRO_MONEDA', 'REINTEGRO_MONTO', 'TASA',
                    'UTILIDAD_DELTA', 'CAJA_ID', 'MOTIVO', 'USUARIO', 'AUTORIZO', 'CUENTA_ID', 'BENEFICIARIO', 'BENEFICIARIO_DOC', 'BANCO_DESTINO', 'REFERENCIA'],
  DEVOLUCIONES_DET: ['DEVOLUCION_ID', 'ITEM_ID', 'SENTIDO', 'CANTIDAD', 'DESTINO', 'VALOR_UNIT', 'COSTO_UNIT'],
  GARANTIAS:       ['ID', 'FECHA', 'SEDE', 'ITEM_ID', 'PROVEEDOR', 'CANTIDAD', 'COSTO', 'DEVOLUCION_ID', 'DOCUMENTO', 'NOTA_NUMERO', 'ESTADO',
                    'RESUELTO_POR', 'FECHA_RESUELTO', 'MONTO_RECONOCIDO', 'OBSERVACION'],
  PAGOS:           ['ID', 'FECHA', 'NOTA_ID', 'NUMERO', 'SEDE', 'TIPO', 'CLIENTE_ID', 'METODO', 'GRUPO', 'MONEDA', 'MONTO', 'TASA', 'MONTO_USD',
                    'REFERENCIA', 'BANCO', 'TERMINAL', 'REMITENTE', 'PROVEEDOR', 'ESTADO', 'USUARIO', 'CUENTA', 'CAJA_ID'],

  // Caja y bancos (Fase 3). Los conteos por billete se guardan como JSON {USD: {"20": 3, ..., otros: 0}, BS: {...}}.
  CAJAS:           ['ID', 'NUMERO', 'SEDE', 'USUARIO', 'FECHA_APERTURA', 'FONDO_USD', 'FONDO_BS', 'FONDO_DET', 'ESTADO', 'FECHA_CIERRE',
                    'CONTEO_DET', 'ESPERADO_USD', 'ESPERADO_BS', 'CONTADO_USD', 'CONTADO_BS', 'DIF_USD', 'DIF_BS', 'OBSERVACION', 'RESUMEN',
                    'REVISADA_POR', 'FECHA_REVISION', 'COMENTARIO_REVISION', 'CORRECCIONES', 'CERRADA_POR',
                    'CAJA_ANTERIOR_ID', 'APERTURA_ESPERADO_USD', 'APERTURA_ESPERADO_BS', 'APERTURA_DIF_USD', 'APERTURA_DIF_BS', 'APERTURA_OBS',
                    'AUTORIZO_APERTURA', 'AUTORIZO_CIERRE'],
  CAJA_MOV:        ['ID', 'CAJA_ID', 'FECHA', 'SEDE', 'TIPO', 'MONEDA', 'MONTO', 'MOTIVO', 'DOCUMENTO', 'USUARIO', 'ESTADO', 'GASTO_ID',
                    'DESTINO', 'PROVEEDOR', 'ABONO_ID', 'CUENTA_ID', 'CUENTA', 'BILLETES', 'AUTORIZO'],

  // Gastos (v3.2). NATURALEZA: OPERATIVO · FINANCIERO · PERSONAL (retiros de socios) · INVERSION · POR_COBRAR
  GASTO_CUENTAS:   ['ID', 'CATEGORIA', 'CUENTA', 'NATURALEZA', 'ACTIVA', 'OBSERVACION'],
  GASTOS:          ['ID', 'NUMERO', 'FECHA', 'ZONA', 'CUENTA_ID', 'CATEGORIA', 'CUENTA', 'NATURALEZA', 'DESCRIPCION', 'BENEFICIARIO', 'DOCUMENTO',
                    'MONEDA', 'MONTO_MONEDA', 'TASA', 'MONTO_USD', 'PAGADO', 'SALDO', 'VENCE', 'ESTADO', 'ORIGEN', 'FIJO_ID', 'PERIODO',
                    'CAJA_MOV_ID', 'PRESTAMO_ID', 'REPARTO', 'USUARIO', 'CREADO', 'ANULADO_POR', 'MOTIVO_ANULACION'],
  GASTOS_REPARTO:  ['GASTO_ID', 'SEDE', 'PCT', 'MONTO_USD'],
  GASTOS_PAGOS:    ['ID', 'GASTO_ID', 'FECHA', 'CUENTA_ID', 'CUENTA', 'MONEDA', 'MONTO_MONEDA', 'TASA', 'MONTO_USD', 'REFERENCIA', 'CONCILIADO',
                    'ESTADO', 'ORIGEN', 'USUARIO', 'CREADO', 'ANULADO_POR', 'MOTIVO_ANULACION'],
  GASTOS_FIJOS:    ['ID', 'CUENTA_ID', 'DESCRIPCION', 'BENEFICIARIO', 'ZONA', 'REPARTO', 'MONEDA', 'MONTO', 'DIA', 'ACTIVO', 'USUARIO', 'CREADO'],

  // Préstamos recibidos (por pagar) y dados (por cobrar). METODO: SALDO (interés mensual sobre el saldo) · CUOTA (cuota fija)
  PRESTAMOS:       ['ID', 'NUMERO', 'TIPO', 'CONTRAPARTE', 'ZONA', 'FECHA', 'MONTO', 'METODO', 'TASA_MENSUAL', 'PLAZO', 'CUOTA', 'DIA_PAGO',
                    'CUENTA_ID', 'CUENTA', 'ESTADO', 'OBSERVACION', 'USUARIO', 'CREADO', 'ANULADO_POR', 'MOTIVO_ANULACION'],
  PRESTAMOS_MOVS:  ['ID', 'PRESTAMO_ID', 'FECHA', 'TIPO', 'MONTO_USD', 'INTERES_USD', 'CAPITAL_USD', 'CUENTA_ID', 'CUENTA', 'MONEDA',
                    'MONTO_MONEDA', 'TASA', 'REFERENCIA', 'CONCILIADO', 'GASTO_ID', 'ESTADO', 'USUARIO', 'CREADO', 'OBSERVACION', 'MOTIVO_ANULACION'],
  // Operaciones (v3.3): apertura del mes por tienda (días hábiles y metas), tope de gastos por categoría y zona, y la foto del cierre.
  PERIODOS:        ['PERIODO', 'SEDE', 'DIAS_HABILES', 'VENTAS_META', 'UTILIDAD_META', 'ESTADO', 'ABIERTO_POR', 'ABIERTO_EN', 'CERRADO_POR', 'CERRADO_EN', 'OBSERVACION'],
  PRESUPUESTO_GASTOS: ['PERIODO', 'ZONA', 'CATEGORIA', 'MONTO'],
  CIERRES:         ['PERIODO', 'SEDE', 'DATOS', 'USUARIO', 'FECHA'],
  // Cuentas de la empresa: bancos, Zelle, efectivo, cripto u otras (ej. intercambio). Origen de los pagos a proveedores.
  CUENTAS_BANCO:   ['ID', 'BANCO', 'NUMERO', 'TITULAR', 'MONEDA', 'ACTIVA', 'ALIAS', 'TIPO', 'ZONA', 'RECIBE', 'SALDO_INICIAL', 'FECHA_SALDO'],
  // v3.5: traslados entre cuentas de la empresa ($ ↔ Bs) y delivery con motorizados.
  TRASLADOS_CUENTA: ['ID', 'NUMERO', 'FECHA', 'ORIGEN_ID', 'ORIGEN', 'MONEDA_ORIGEN', 'MONTO_ORIGEN', 'DESTINO_ID', 'DESTINO', 'MONEDA_DESTINO', 'MONTO_DESTINO',
                    'TASA', 'BCV', 'MONTO_USD', 'DIFERENCIA_USD', 'REFERENCIA', 'OBSERVACION', 'ESTADO', 'USUARIO', 'CREADO', 'ANULADO_POR', 'MOTIVO_ANULACION'],
  // v3.7: pagos de clientes sin notificar (llegan al banco antes de que se sepa a qué nota van) y sus cruces con notas o saldo a favor.
  PAGOS_SN:        ['ID', 'NUMERO', 'FECHA', 'ZONA', 'CUENTA_ID', 'CUENTA', 'MONEDA', 'MONTO', 'TASA', 'MONTO_USD', 'BANCO_ORIGEN', 'REFERENCIA', 'REMITENTE',
                    'OBSERVACION', 'SALDO', 'ESTADO', 'USUARIO', 'CREADO', 'ANULADO_POR', 'MOTIVO_ANULACION'],
  PAGOS_SN_USOS:   ['ID', 'PAGO_SN_ID', 'FECHA', 'DESTINO', 'NOTA_ID', 'DOCUMENTO', 'SEDE', 'CLIENTE_ID', 'MONTO', 'MONTO_USD', 'ESTADO', 'USUARIO'],
  MOTORIZADOS:     ['ID', 'NOMBRE', 'CEDULA', 'TELEFONO', 'PAGO_MOVIL', 'ZONA', 'ACTIVO', 'CREADO'],
  DELIVERIES:      ['ID', 'NUMERO', 'FECHA', 'SEDE', 'ZONA', 'MOTORIZADO_ID', 'MOTORIZADO', 'TIPO', 'DOCUMENTO', 'DESCRIPCION', 'PAGA', 'MONTO_USD',
                    'MODO', 'ESTADO', 'PAGO_ID', 'GASTO_ID', 'NOTA_ID', 'USUARIO', 'CREADO', 'ANULADO_POR', 'MOTIVO_ANULACION'],
  PAGOS_MOTORIZADO: ['ID', 'NUMERO', 'FECHA', 'ZONA', 'MOTORIZADO_ID', 'MOTORIZADO', 'HASTA', 'CANTIDAD', 'MONTO_USD', 'ORIGEN', 'CAJA_ID', 'CUENTA_ID', 'CUENTA',
                    'MONEDA', 'MONTO_MONEDA', 'TASA', 'REFERENCIA', 'GASTO_IDS', 'CAJA_MOV_IDS', 'ESTADO', 'USUARIO', 'CREADO', 'ANULADO_POR', 'MOTIVO_ANULACION'],
  PUNTOS_VENTA:    ['ID', 'TERMINAL', 'SEDE', 'CUENTA_ID', 'DESCRIPCION', 'ACTIVO', 'COMISION_PCT'],
  LIQUIDACIONES:   ['ID', 'SEDE', 'TERMINAL', 'FECHA_LOTE', 'CUENTA_ID', 'MONTO_LOTE', 'MONTO_LIQUIDADO', 'COMISION', 'FECHA_LIQUIDACION',
                    'REFERENCIA', 'USUARIO', 'ESTADO', 'ANULADA_POR', 'GASTO_ID'],
  // v3.7 Entrega 4: tildes de la conciliación bancaria (los de proveedores, gastos y préstamos van en su propia hoja) y saldos del estado de cuenta.
  CONCILIACIONES:  ['ID', 'CLAVE', 'CUENTA_ID', 'FECHA_MOV', 'MONTO', 'ESTADO', 'USUARIO', 'FECHA', 'QUITADO_POR', 'QUITADO_EL', 'MOTIVO'],
  CONCILIACION_SALDOS: ['ID', 'CUENTA_ID', 'DESDE', 'HASTA', 'SALDO_BANCO', 'USUARIO', 'FECHA'],
  // v3.7 Entrega 7: PDF enviados por WhatsApp (se mandan a la papelera a los DOCS_WA_DIAS días)
  DOCS_WHATSAPP: ['ID', 'FECHA', 'TIPO', 'DOCUMENTO', 'ARCHIVO_ID', 'TELEFONO', 'USUARIO', 'ESTADO'],
  // Entrega 12 (versión Supabase): módulo Fiscal · libro de inventario art. 177 del Reglamento de ISLR, uno por RIF.
  FISCAL_CODIGOS:  ['RIF', 'CODIGO', 'DESCRIPCION', 'ACTIVO', 'CREADO', 'USUARIO'],
  FISCAL_PERIODOS: ['RIF', 'PERIODO', 'ESTADO', 'INICIO', 'ARCHIVO', 'CERRADO_POR', 'FECHA_CIERRE', 'USUARIO', 'FECHA'],
  FISCAL_MOV:      ['ID', 'RIF', 'FECHA', 'PERIODO', 'CODIGO', 'TIPO', 'CANTIDAD', 'COSTO_BS', 'DOCUMENTO', 'COMPRA_ID', 'ITEM_ID', 'CODIGO_INTERNO',
                    'MOTIVO', 'USUARIO', 'ESTADO', 'REGISTRADO', 'ANULADO_POR', 'MOTIVO_ANULACION', 'FACTURA_ID'],
  FISCAL_EQUIV:    ['RIF', 'CODIGO_INTERNO', 'CODIGO', 'USUARIO', 'FECHA'],
  // Entrega 13: renglones 177 de cada factura y los pagos en Bs que cubre.
  FACTURAS_DET:    ['FACTURA_ID', 'CODIGO', 'DESCRIPCION', 'CANTIDAD', 'COSTO_BS', 'BASE_BS', 'IVA_BS', 'TOTAL_BS'],
  // Retenciones de IVA de contribuyentes especiales: pendientes hasta recibir el comprobante.
  RETENCIONES:     ['ID', 'FECHA', 'SEDE', 'RIF', 'CLIENTE_ID', 'CLIENTE_DOC', 'CLIENTE_NOMBRE', 'NOTA_ID', 'NOTA_NUMERO', 'PAGO_ID', 'HOJA', 'FACTURA_ID', 'FACTURA',
                    'PCT', 'IVA_BS', 'MONTO_BS', 'ESTADO', 'COMPROBANTE', 'FECHA_COMPROBANTE', 'ENTREGADA_POR', 'USUARIO', 'REGISTRADA', 'OBSERVACION'],
  FACTURA_PAGOS:   ['FACTURA_ID', 'PAGO_ID', 'HOJA', 'NOTA_ID', 'NOTA_NUMERO', 'MONTO_BS', 'ESTADO', 'TIPO', 'FECHA', 'USUARIO'],
  FISCAL_COMPRAS:  ['COMPRA_ID', 'RIF', 'NUMERO', 'PROVEEDOR', 'FACTURA', 'FECHA_FACTURA', 'PERIODO', 'BASE_USD', 'BASE_BS', 'TASA', 'ESTADO', 'MOTIVO', 'USUARIO', 'FECHA',
                    'IVA_BS', 'TOTAL_BS'],
  // Entrega 14: pagos de proveedores (abonos de CxP en Bs) cruzados con facturas de compra del libro fiscal.
  FISCAL_CXP_PAGOS: ['ID', 'FECHA', 'COMPRA_ID', 'ABONO_ID', 'PROVEEDOR', 'MONTO_BS', 'USUARIO', 'ESTADO', 'ANULADO_POR'],
  // Entrega 17: fotos de los artículos (el archivo está en Supabase Storage, carpeta «fotos»).
  FOTOS:           ['ID', 'ITEM_ID', 'RUTA', 'FECHA', 'USUARIO', 'ACTIVO'],
  IMPRESION:       ['SEDE', 'DOC', 'MEMBRETE', 'PIE', 'LOGO', 'FECHA', 'USUARIO'],
};

// Columnas que deben guardarse como texto (códigos con ceros o espacios).
const COLUMNAS_TEXTO = {
  USUARIOS: ['USUARIO', 'SEDES'],
  PROVEEDORES: ['NOMBRE', 'RIF', 'COLOR', 'TELEFONO'],
  ARTICULOS: ['CODIGO_INTERNO'],
  ITEMS: ['CODIGO_INTERNO', 'PROVEEDOR', 'CODIGO_PROVEEDOR'],
  KARDEX: ['DOCUMENTO'],
  COMPRAS: ['NUMERO', 'FACTURA'],
  PAGOS_PROVEEDOR: ['NUMERO', 'REFERENCIA'],
  CXP_DOCS: ['PROVEEDOR', 'DOCUMENTO'],
  CXP_ABONOS: ['NUMERO', 'PROVEEDOR', 'CUENTA', 'REFERENCIA', 'DOCUMENTO'],
  LISTAS_PROV: ['PROVEEDOR'],
  LISTAS_PROV_DET: ['PROVEEDOR', 'CODIGO', 'CLAVE'],
  EQUIV_PROV: ['PROVEEDOR', 'CLAVE', 'TEXTO', 'MODELO'],
  PEDIDOS_PROV: ['NUMERO', 'PROVEEDOR'],
  PEDIDOS_PROV_DET: ['CODIGO'],
  TRASLADOS: ['NUMERO'],
  CLIENTES: ['DOCUMENTO', 'TELEFONO'],
  NOTAS: ['NUMERO', 'CLIENTE_DOC', 'FACTURA', 'CONTROL_FISCAL', 'OBS_INTERNA'],
  VENTAS_PERDIDAS: ['CLIENTE', 'REFERENCIA'],
  FACTURAS: ['NOTA_NUMERO', 'CLIENTE_DOC', 'NUMERO_FACTURA', 'NUMERO_CONTROL'],
  PAGOS: ['NUMERO', 'REFERENCIA', 'TERMINAL'],
  CAJAS: ['NUMERO', 'USUARIO'],
  DEVOLUCIONES: ['NUMERO', 'NOTA_NUMERO', 'BENEFICIARIO_DOC', 'REFERENCIA'],
  GARANTIAS: ['DOCUMENTO', 'NOTA_NUMERO', 'PROVEEDOR'],
  NOTAS_DET: ['ORIGEN'],
  CAJA_MOV: ['DOCUMENTO'],
  FISCAL_CODIGOS: ['RIF', 'CODIGO'],
  FACTURAS_DET: ['CODIGO'],
  FACTURA_PAGOS: ['HOJA', 'NOTA_NUMERO'],
  RETENCIONES: ['CLIENTE_DOC', 'NOTA_NUMERO', 'HOJA', 'FACTURA', 'COMPROBANTE', 'FECHA_COMPROBANTE'],
  FISCAL_PERIODOS: ['RIF', 'PERIODO'],
  FISCAL_MOV: ['RIF', 'PERIODO', 'CODIGO', 'DOCUMENTO', 'CODIGO_INTERNO'],
  FISCAL_EQUIV: ['RIF', 'CODIGO_INTERNO', 'CODIGO'],
  FISCAL_COMPRAS: ['RIF', 'NUMERO', 'PROVEEDOR', 'FACTURA', 'PERIODO'],
  FISCAL_CXP_PAGOS: ['PROVEEDOR'],
  FOTOS: ['RUTA'],
  IMPRESION: ['SEDE', 'DOC', 'MEMBRETE', 'PIE', 'LOGO'],
  GASTOS: ['NUMERO', 'DOCUMENTO', 'PERIODO', 'VENCE'],
  GASTOS_PAGOS: ['REFERENCIA'],
  PRESTAMOS: ['NUMERO'],
  PRESTAMOS_MOVS: ['REFERENCIA'],
  PERIODOS: ['PERIODO'],
  PRESUPUESTO_GASTOS: ['PERIODO'],
  CIERRES: ['PERIODO', 'DATOS'],
  CUENTAS_BANCO: ['NUMERO', 'ALIAS', 'RECIBE', 'FECHA_SALDO'],
  TRASLADOS_CUENTA: ['NUMERO', 'REFERENCIA'],
  MOTORIZADOS: ['CEDULA', 'TELEFONO', 'PAGO_MOVIL'],
  PAGOS_SN: ['NUMERO', 'REFERENCIA'],
  PAGOS_SN_USOS: ['DOCUMENTO'],
  DELIVERIES: ['NUMERO', 'DOCUMENTO'],
  PAGOS_MOTORIZADO: ['NUMERO', 'REFERENCIA', 'HASTA', 'GASTO_IDS', 'CAJA_MOV_IDS'],
  PUNTOS_VENTA: ['TERMINAL'],
  LIQUIDACIONES: ['TERMINAL', 'FECHA_LOTE', 'REFERENCIA'],
  CONCILIACIONES: ['CLAVE', 'FECHA_MOV'],
  CONCILIACION_SALDOS: ['DESDE', 'HASTA'],
  DOCS_WHATSAPP: ['DOCUMENTO', 'ARCHIVO_ID', 'TELEFONO'],
  MOV_SALDO_FAVOR: ['DOCUMENTO'],
};

const ALMACEN_TRANSITO = 'TRANSITO';

const SEDES_INICIALES = [
  ['AV',  'Aviadores',          '', '', '', true, 1, 'MARACAY'],
  ['SJ',  'San Jacinto',        '', '', '', true, 2, 'MARACAY'],
  ['BQ',  'Barquisimeto Este',  '', '', '', true, 3, 'BARQUISIMETO'],
  ['BQO', 'Barquisimeto Oeste', '', '', '', true, 4, 'BARQUISIMETO'],
];

const PERMISOS_DISPONIBLES = {
  buscar:            'Buscar artículos y ver existencias',
  ver_costos:        'Ver costos (Costo 1, Costo 2 y reposición)',
  ver_proveedor:     'Ver el nombre del proveedor de cada artículo (sin este permiso solo se ve su color)',
  kardex:            'Ver kárdex de movimientos',
  articulo_editar:   'Crear y modificar artículos, ítems por proveedor y precios',
  articulo_crear:    'Crear artículos e ítems nuevos (sin modificar los existentes)',
  proveedores:       'Crear y configurar proveedores (color, implícito, márgenes)',
  alertas_costo:     'Ver y marcar como revisadas las alertas de costo',
  ajuste_solicitar:  'Solicitar ajustes de inventario',
  ajuste_aprobar:    'Aprobar ajustes y resolver diferencias de traslados',
  traslado_solicitar: 'Solicitar mercancía a otra tienda (la aprueba el almacén de la tienda que la tiene)',
  traslado_emitir:   'Emitir traslados y aprobar las solicitudes que otras tiendas le hacen a la suya',
  traslado_recibir:  'Recibir traslados',
  traslado_anular:   'Anular traslados en tránsito',
  interempresa:      'Ver cuentas entre empresas',
  tasa_editar:       'Ajustar la tasa del día',
  auditoria:         'Ver auditoría',
  config:            'Configuración (usuarios, tiendas, roles, parámetros)',
  indicadores:       'Ver montos e indicadores en el inicio',
  compra_registrar:  'Registrar compras (entra la mercancía y se actualiza el costo)',
  compra_ver:        'Consultar compras',
  compra_modificar:  'Modificar datos de una compra (firma MODIFICADO)',
  compra_anular:     'Anular compras (retira la mercancía)',
  cxp:               'Cuentas por pagar y pagos a proveedores',
  venta_crear:       'Vender: notas de entrega, presupuestos y pedidos en espera',
  venta_ver:         'Consultar todas las notas de la tienda (sin esto, solo las propias)',
  venta_anular:      'Anular notas de entrega (devuelve la mercancía) y anular facturas',
  facturar:          'Convertir notas de entrega en factura (anotar número de factura y de control fiscal)',
  descuento_autorizar: 'Autorizar con su clave descuentos por encima del tope de otro usuario',
  clientes:          'Crear y editar clientes',
  credito:           'Activar el crédito de un cliente y fijar el monto autorizado y los días; vender a crédito a clientes con deuda vencida',
  cxc:               'Cuentas por cobrar: abonos, anticipos y saldo a favor',
  caja:              'Abrir y cerrar su propia caja y registrar egresos (necesario para cobrar)',
  caja_supervisar:   'Ver las cajas de la tienda y revisar los cierres con diferencia',
  bancos:            'Conciliar los puntos de venta, saldos y movimientos por cuenta y traslados entre cuentas',
  conciliar:         'Conciliación bancaria: tildar los movimientos de las cuentas contra el estado de cuenta y quitar el tilde',
  zelle_aplicar:     'Aplicar los Zelle que los clientes envían a proveedores a las facturas de compra',
  devolucion:        'Hacer devoluciones, cambios de pieza y modificaciones de notas, y autorizarlas con su clave a un vendedor',
  garantias:         'Gestionar las garantías con los proveedores (piezas dañadas que devuelven los clientes)',
  reportes:          'Ver reportes de ventas, métodos de pago, devoluciones y pérdidas (la utilidad requiere ver costos)',
  listas_proveedor:  'Cargar las listas de precios de los proveedores',
  pedido_proveedor:  'Armar, enviar y recibir pedidos a proveedores',
  gastos:            'Registrar, pagar y conciliar los gastos de sus tiendas y ver sus indicadores',
  gastos_personales: 'Ver y registrar gastos personales y retiros de los socios',
  gastos_catalogo:   'Editar el catálogo de categorías y cuentas de gasto',
  prestamos:         'Préstamos recibidos y dados (montos, intereses y pagos)',
  operaciones:       'Apertura y cierre de mes, días hábiles y presupuesto',
  finanzas:          'Estado financiero, proyecciones y diferencial cambiario',
  fiscal:            'Módulo Fiscal: libro de inventario art. 177, entradas de las compras con factura y cierre mensual',
  delivery:          'Registrar deliveries (con o sin venta) y ver los motorizados',
  delivery_pagar:    'Pagar a los motorizados lo acumulado y crear motorizados',
  solo_lectura:      'Solo lectura: ve lo que le permiten sus otros permisos, pero no puede registrar, modificar ni anular nada (Auditor)',
};

// TOPE_DESCUENTO: descuento máximo (%) sin pedir la clave de un supervisor.
// v3.7 Entrega 8: Administración = contabilidad de todas las tiendas. Carga tasas y abre o cierra la caja, pero no vende ni cobra.
const PERMISOS_ADMINISTRACION = 'buscar,ver_costos,ver_proveedor,kardex,interempresa,tasa_editar,auditoria,indicadores,compra_ver,cxp,venta_ver,' +
  'caja,caja_supervisar,bancos,conciliar,zelle_aplicar,reportes,gastos,gastos_catalogo,prestamos,operaciones,finanzas,fiscal,delivery_pagar';

const ROLES_INICIALES = [
  ['VENDEDOR', 'Vendedor (arma la nota y la envía a caja)', 'buscar,ver_proveedor,venta_crear,facturar,clientes,cxc,traslado_solicitar,caja', 5],
  ['ASISTENTE', 'Asistente administrativo', 'buscar,venta_crear,facturar,clientes,cxc,caja,tasa_editar,delivery', 5],
  ['ALMACEN',  'Almacén',           'buscar,ver_proveedor,kardex,ajuste_solicitar,traslado_solicitar,traslado_emitir,traslado_recibir,compra_registrar,compra_ver,venta_crear,caja,garantias,listas_proveedor,pedido_proveedor', 5],
  ['GERENTE',  'Gerente de tienda', 'buscar,ver_proveedor,ver_costos,kardex,articulo_editar,proveedores,alertas_costo,ajuste_solicitar,ajuste_aprobar,traslado_solicitar,traslado_emitir,traslado_recibir,' +
                                    'traslado_anular,interempresa,tasa_editar,auditoria,indicadores,compra_registrar,compra_ver,compra_modificar,compra_anular,cxp,' +
                                    'venta_crear,venta_ver,venta_anular,facturar,descuento_autorizar,clientes,cxc,caja,caja_supervisar,bancos,devolucion,garantias,reportes,listas_proveedor,pedido_proveedor', 15],
  ['ADMIN',    'Maestro (dueño · superusuario)', '*', 100],
  ['ADMINISTRACION', 'Administración (contabilidad de todas las tiendas)', PERMISOS_ADMINISTRACION, 0],
  ['AUDITOR',  'Auditor (ve todo, solo lectura)', '*,solo_lectura', 0],
];

const CONFIG_INICIAL = [
  ['EMPRESA_NOMBRE', 'Repuestos Chinos', 'Nombre que aparece en la barra y reportes'],
  ['TASA_API_URL', 'https://ve.dolarapi.com/v1/dolares/oficial', 'Servicio para obtener la tasa BCV automáticamente'],
  ['CEDULA_APP_ID', '', 'Consulta de cédulas (cedula.com.ve): APP-ID de la cuenta. Vacío = no se consulta y el nombre se escribe a mano'],
  ['CEDULA_TOKEN', '', 'Consulta de cédulas (cedula.com.ve): token de la cuenta. No se muestra después de guardarlo'],
  ['REDONDEO_ENTERO', 'NO', 'SI = el total de cada venta, presupuesto y pedido sube al dólar entero siguiente (Precio 1 y Precio 2 por separado, ej. $ 10,35 → $ 11); la diferencia se reparte en % entre los artículos'],
  ['AJUSTE_AUTOAPROBAR', 'NO', 'SI = quien tiene permiso de aprobar puede aprobar sus propios ajustes (el administrador siempre puede)'],
  ['PERMITIR_STOCK_NEGATIVO', 'NO', 'SI = se puede vender (facturar) sin existencia y la existencia queda en negativo. NO = solo se vende lo que hay en la tienda'],
  ['DIAS_CREDITO_PROVEEDOR', '30', 'Días de crédito por defecto en compras a crédito'],
  ['IVA_COMPRAS_PCT', '16', 'IVA (%) que se propone cuando la factura del proveedor lleva IVA'],
  ['ALERTA_COSTO_PCT', '0', 'Variación mínima de costo (%) para generar alerta. 0 = cualquier cambio'],
  ['ACTUALIZAR_PRECIOS_AUTO', 'NO', 'SI = al cambiar el costo en una compra, Precio 1 y Precio 2 pasan al sugerido automáticamente'],
  ['IVA_VENTA_PCT', '16', 'IVA (%) incluido en el total de las facturas de venta (solo lo cambia el administrador). La utilidad de las notas facturadas se calcula sin el IVA'],
  ['DIAS_CREDITO_CLIENTE', '15', 'Días de crédito por defecto para clientes sin días asignados'],
  ['ZELLE_CUENTAS', '', 'Cuentas Zelle de la empresa que reciben pagos, separadas por coma (correo o titular). Vacío = se escribe a mano'],
  ['RESERVA_HORAS', '0', 'Horas que un pedido en espera aparta la mercancía. 0 = hasta el final del día'],
  ['CAJA_DENOM_USD', '1,2,5,10,20,50,100', 'Billetes en dólares que se cuentan al abrir y cerrar la caja'],
  ['CAJA_DENOM_BS', '10,20,50,100,200,500', 'Billetes en bolívares que se cuentan al abrir y cerrar la caja'],
  ['CXP_POR_VENCER_DIAS', '7', 'Días antes del vencimiento en que una factura de proveedor se marca "por vencer"'],
  ['PEDIDO_MESES_COBERTURA', '2', 'Meses de venta que cubre la cantidad sugerida en un pedido a proveedor'],
  ['PRECIO_DEFECTO', 'P2', 'Precio con el que empieza el cobro: P2 = Precio 2 (bolívares a tasa BCV) · P1 = Precio 1 (divisas; los Bs a la tasa USDT). Al cobrar se puede cambiar'],
  ['PSN_TOLERANCIA_PCT', '2', 'Pagos sin notificar: diferencia máxima (% de la nota) que se puede cuadrar cerrando la nota con lo recibido'],
  ['PSN_DIAS_AVISO', '3', 'Pagos sin notificar: días sin cruzar para avisar en el inicio'],
  ['PDV_TOLERANCIA_PCT', '0.1', 'Puntos de venta: diferencia aceptada (% del lote) entre lo que abonó el banco y lo esperado con la comisión del punto'],
  ['DOCS_WA_DIAS', '30', 'WhatsApp: días que se guardan en Drive los PDF enviados; después van a la papelera'],
  ['PDV_DIAS_AVISO', '2', 'Puntos de venta: días hábiles sin liquidar para avisar en el inicio'],
  ['IMPLICITA_PCT', '0', 'Tasa implícita = BCV × (1 + este %). 0 = la implícita se escribe a mano cada día. Solo la ve el administrador'],
  ['TASAS_OBLIGATORIAS', 'BCV,EURO,USDT', 'Tasas que se deben cargar cada día antes de abrir la caja, separadas por coma (BCV, EURO, USDT)'],
  ['BD_ORIGEN_ID', '1tg6V3tXeUZyXs80a1cZmUrzCiOZ0_zRJttOBDxSlNWM', 'Libro "BD RCH Automatizado" para la migración'],
];

// GRUPO: DIVISA → se cobra a Precio 1 · BS → se cobra a Precio 2 (Fase 2).
const METODOS_INICIALES = [
  ['EFECTIVO_USD', 'Efectivo $', 'DIVISA', 'USD', 'EFECTIVO', '', true, 1],
  ['ZELLE', 'Zelle', 'DIVISA', 'USD', 'ZELLE', 'CUENTA,REMITENTE,REFERENCIA', true, 2],
  ['USDT', 'USDT (cripto)', 'DIVISA', 'USD', 'USDT', 'REFERENCIA', true, 3],
  ['ZELLE_PROV', 'Zelle a proveedor', 'DIVISA', 'USD', 'ZELLE_PROVEEDOR', 'PROVEEDOR,REMITENTE,REFERENCIA', true, 4],
  ['PAGO_MOVIL', 'Pago móvil', 'BS', 'BS', 'PAGO_MOVIL', 'BANCO,REFERENCIA', true, 5],
  ['TRANSFERENCIA', 'Transferencia Bs', 'BS', 'BS', 'TRANSFERENCIA', 'BANCO,REFERENCIA', true, 6],
  ['PDV', 'Punto de venta', 'BS', 'BS', 'PDV', 'TERMINAL', true, 7],
  ['EFECTIVO_BS', 'Efectivo Bs', 'BS', 'BS', 'EFECTIVO', '', true, 8],
  ['SALDO_FAVOR', 'Saldo a favor', 'DIVISA', 'USD', 'SALDO_FAVOR', '', true, 9],
  // v3.7: cobro con un pago que el cliente hizo sin avisar (ya está en el banco: no pasa por la caja).
  ['SIN_NOTIFICAR_BS', 'Pago sin notificar Bs', 'BS', 'BS', 'SIN_NOTIFICAR', '', true, 10],
  ['SIN_NOTIFICAR_USD', 'Pago sin notificar $', 'DIVISA', 'USD', 'SIN_NOTIFICAR', '', true, 11],
  // Entrega 13: el contribuyente especial retiene parte del IVA; queda pendiente hasta que entrega el comprobante.
  ['RETENCION_IVA', 'Retención de IVA', 'BS', 'BS', 'RETENCION', '', true, 12],
];

// CLASE: tipo de movimiento en el kárdex (AJUSTE, PERDIDA o DEVOLUCION).
const MOTIVOS_INICIALES = [
  ['Conteo físico (sobrante)', 'POSITIVO', 'AJUSTE'],
  ['Devolución de cliente', 'POSITIVO', 'DEVOLUCION'],
  ['Mercancía sin registrar', 'POSITIVO', 'AJUSTE'],
  ['Conteo físico (faltante)', 'NEGATIVO', 'AJUSTE'],
  ['Pieza dañada', 'NEGATIVO', 'PERDIDA'],
  ['Pérdida / robo', 'NEGATIVO', 'PERDIDA'],
  ['Garantía a proveedor', 'NEGATIVO', 'DEVOLUCION'],
  ['Consumo interno', 'NEGATIVO', 'AJUSTE'],
  ['Corrección de error de carga', 'AMBOS', 'AJUSTE'],
];

// Colores para identificar proveedores (se pueden cambiar en Configuración → Proveedores).
const COLORES_PROVEEDOR = ['#2563b8', '#0f766e', '#b45309', '#7c3aed', '#be185d', '#15803d', '#c2410c', '#0369a1', '#a16207', '#4338ca', '#b91c1c', '#475569'];

/** Crea una hoja con encabezados, formato y columnas de texto. */
/** Entrega 11: marca de conciliación verificada en las notas. */
function asegurarE11_() { asegurarE10_(); }

/** Entrega 10: columnas nuevas de NOTAS y CAJA_MOV en instalaciones anteriores (flete, ajustes, traslados). */
function asegurarE10_() {
  ['NOTAS', 'CAJA_MOV'].forEach(function (t) {
    const h = Repo.encabezados(t);
    if (TABLAS[t].some(function (c) { return h.indexOf(c) < 0; })) crearTabla_(Repo.libro(), t, TABLAS[t], COLUMNAS_TEXTO[t]);
  });
}

/** Entrega 15: reintegro desde una cuenta de la empresa (columnas nuevas de DEVOLUCIONES). */
function asegurarE15_() {
  const h = Repo.encabezados('DEVOLUCIONES');
  if (TABLAS.DEVOLUCIONES.some(function (c) { return h.indexOf(c) < 0; })) crearTabla_(Repo.libro(), 'DEVOLUCIONES', TABLAS.DEVOLUCIONES, COLUMNAS_TEXTO.DEVOLUCIONES);
}

function crearTabla_(ss, nombre, encabezados, colsTexto) {
  let sh = ss.getSheetByName(nombre);
  if (!sh) sh = ss.insertSheet(nombre);
  const actual = sh.getLastColumn() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].filter(String) : [];
  encabezados.forEach(function (c) { if (actual.indexOf(c) < 0) actual.push(c); });
  if (actual.length > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), actual.length - sh.getMaxColumns());
  sh.getRange(1, 1, 1, actual.length).setValues([actual]).setFontWeight('bold').setBackground('#1e3a5f').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  (colsTexto || []).forEach(function (c) {
    const i = actual.indexOf(c);
    if (i >= 0) sh.getRange(1, i + 1, sh.getMaxRows(), 1).setNumberFormat('@');
  });
  return sh;
}

/**
 * Crea (o completa) todas las hojas, datos iniciales y el usuario administrador.
 * Es seguro ejecutarla varias veces: no borra datos.
 */
function instalar() {
  const ss = Repo.libro();
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', ss.getId());
  Object.keys(TABLAS).forEach(function (nombre) {
    if (TABLAS_ANUALES.indexOf(nombre) >= 0) return;
    crearTabla_(ss, nombre, TABLAS[nombre], COLUMNAS_TEXTO[nombre]);
  });
  Repo.anual('KARDEX');
  Repo.anual('PAGOS');
  TABLAS_ANUALES.forEach(function (b) { Repo.anuales(b).forEach(function (h) { crearTabla_(ss, h, TABLAS[b], COLUMNAS_TEXTO[b]); }); });

  sembrar_('SEDES', SEDES_INICIALES);
  sembrar_('ROLES', ROLES_INICIALES);
  // v3.7: rol Asistente administrativo (tasas, caja y cobros), si aún no existe.
  if (!Repo.filas('ROLES').some(function (r) { return txt_(r.ROL) === 'ASISTENTE'; })) {
    Repo.insertar('ROLES', [ROLES_INICIALES.filter(function (r) { return r[0] === 'ASISTENTE'; }).map(function (r) { return { ROL: r[0], DESCRIPCION: r[1], PERMISOS: r[2], TOPE_DESCUENTO: r[3] }; })[0]]);
  }
  sembrar_('CONFIG', CONFIG_INICIAL);
  sembrar_('MOTIVOS_AJUSTE', MOTIVOS_INICIALES);
  sembrar_('METODOS_PAGO', METODOS_INICIALES);
  // v3.7: métodos «Pago sin notificar» (Bs y $), si aún no existen.
  const metCod = Repo.filas('METODOS_PAGO').map(function (m) { return txt_(m.CODIGO); });
  const metNuevos = METODOS_INICIALES.filter(function (m) { return (m[4] === 'SIN_NOTIFICAR' || m[4] === 'RETENCION') && metCod.indexOf(m[0]) < 0; });
  if (metNuevos.length) {
    Repo.insertar('METODOS_PAGO', metNuevos.map(function (m) { return { CODIGO: m[0], NOMBRE: m[1], GRUPO: m[2], MONEDA: m[3], TIPO: m[4], PIDE: m[5], ACTIVO: m[6], ORDEN: m[7] }; }));
    CacheService.getScriptCache().remove('METODOS');
  }
  completarConfig_();
  agregarPermisosNuevos_();
  asegurarColumnasAlmacenes_();
  completarZonas_();
  migrarCxp_();
  sembrarGastoCuentas_();

  if (!Repo.filas('USUARIOS').some(function (u) { return rolesLista_(u.ROL).indexOf('ADMIN') >= 0; })) {
    Repo.insertar('USUARIOS', [{
      USUARIO: 'ADMIN', NOMBRE: 'Administrador', ROL: 'ADMIN', SEDES: '*', VER_OTRAS_SEDES: true,
      ACTIVO: true, CLAVE_HASH: hashClave_('admin', 'cambiar123'), DEBE_CAMBIAR: true, CREADO: new Date(),
    }]);
  }

  // v3.5: cuenta Binance (USDT) para pagos a proveedores, si aún no hay ninguna cuenta Cripto.
  if (!Repo.filas('CUENTAS_BANCO').some(function (c) { return txt_(c.TIPO) === 'CRIPTO'; })) {
    Repo.insertar('CUENTAS_BANCO', [{ ID: Repo.siguiente('CUENTA_BANCO'), BANCO: 'BINANCE', NUMERO: '', TITULAR: '', MONEDA: 'USD', ACTIVA: true,
      ALIAS: 'BINANCE USDT', TIPO: 'CRIPTO', ZONA: '', RECIBE: 'USDT' }]);
  }

  const hoja1 = ss.getSheetByName('Hoja 1') || ss.getSheetByName('Sheet1');
  if (hoja1 && hoja1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(hoja1);

  instalarDisparadores_();
  limpiarCaches_();
  return 'Instalación de la versión ' + APP_VERSION + ' completa. Usuario inicial: admin (debe cambiar la clave al entrar).';
}

/** Agrega a CONFIG los parámetros de versiones nuevas sin tocar los existentes. */
/**
 * Permisos que se agregan a los roles de un libro ya instalado al actualizar la versión.
 * Cada entrada se aplica una sola vez (queda anotada), así no reaparece si luego el administrador la quita.
 */
const PERMISOS_NUEVOS = [
  ['2.0.1-facturar', { VENDEDOR: ['facturar'], GERENTE: ['facturar'] }],
  ['2.1.0-caja', { VENDEDOR: ['caja'], ALMACEN: ['caja'], GERENTE: ['caja', 'caja_supervisar', 'bancos'] }],
  ['2.2.0-postventa', { ALMACEN: ['garantias'], GERENTE: ['devolucion', 'garantias', 'reportes'] }],
  ['3.0.0-ventas', { VENDEDOR: ['ver_proveedor'], ALMACEN: ['ver_proveedor'], GERENTE: ['ver_proveedor'] }],
  ['3.1.0-proveedores', { ALMACEN: ['listas_proveedor', 'pedido_proveedor'], GERENTE: ['listas_proveedor', 'pedido_proveedor'] }],
  ['3.2.0-gastos', { GERENTE: ['gastos'] }],
  ['3.3.0-operaciones', { GERENTE: ['operaciones'] }],
  ['3.5.2-delivery', { VENDEDOR: ['delivery'], ALMACEN: ['delivery'], GERENTE: ['delivery', 'delivery_pagar'] }],
];
function agregarPermisosNuevos_() {
  const props = PropertiesService.getScriptProperties();
  const hechos = (props.getProperty('PERMISOS_APLICADOS') || '').split(',').filter(String);
  const roles = Repo.filas('ROLES');
  PERMISOS_NUEVOS.forEach(function (e) {
    if (hechos.indexOf(e[0]) >= 0) return;
    roles.forEach(function (r) {
      const extra = e[1][txt_(r.ROL)];
      if (!extra) return;
      const lista = txt_(r.PERMISOS).split(',').map(function (s) { return s.trim(); }).filter(String);
      if (lista.indexOf('*') >= 0) return;
      const faltan = extra.filter(function (p) { return lista.indexOf(p) < 0; });
      // Se actualiza también en memoria: si en esta pasada se aplican varios paquetes, cada uno parte del anterior.
      if (faltan.length) { r.PERMISOS = lista.concat(faltan).join(','); Repo.actualizar('ROLES', r._fila, { PERMISOS: r.PERMISOS }); }
    });
    hechos.push(e[0]);
  });
  props.setProperty('PERMISOS_APLICADOS', hechos.join(','));
}

function completarConfig_() {
  const claves = Repo.filas('CONFIG').map(function (c) { return txt_(c.CLAVE); });
  const faltan = CONFIG_INICIAL.filter(function (c) { return claves.indexOf(c[0]) < 0; });
  if (faltan.length) Repo.insertar('CONFIG', faltan.map(function (c) { return { CLAVE: c[0], VALOR: c[1], DESCRIPCION: c[2] }; }));
}

function sembrar_(tabla, filas) {
  const sh = Repo.hoja(tabla);
  if (sh.getLastRow() > 1) return;
  const ancho = TABLAS[tabla].length;
  sh.getRange(2, 1, filas.length, ancho).setValues(filas.map(function (f) { const x = f.slice(0, ancho); while (x.length < ancho) x.push(''); return x; }));
}

/** Versión 3.1: cada tienda pertenece a una zona (cuenta con los proveedores y, luego, gastos compartidos). */
const ZONAS_INICIALES = { AV: 'MARACAY', SJ: 'MARACAY', BQ: 'BARQUISIMETO', BQO: 'BARQUISIMETO' };
function completarZonas_() {
  Repo.filas('SEDES').forEach(function (s) {
    if (!txt_(s.CODIGO)) return;
    const upd = {};
    if (!txt_(s.ZONA)) upd.ZONA = ZONAS_INICIALES[txt_(s.CODIGO)] || txt_(s.CODIGO);
    if (s.PCT_GASTOS === '' || s.PCT_GASTOS === undefined) upd.PCT_GASTOS = PCT_GASTOS_INICIALES[txt_(s.CODIGO)] !== undefined ? PCT_GASTOS_INICIALES[txt_(s.CODIGO)] : 100;
    if (Object.keys(upd).length) Repo.actualizar('SEDES', s._fila, upd);
  });
}
/** Reparto por defecto de los gastos compartidos dentro de cada zona (editable en Configuración → Tiendas). */
const PCT_GASTOS_INICIALES = { AV: 70, SJ: 30, BQ: 70, BQO: 30 };

/** Catálogo base de gastos; la importación del histórico agrega las cuentas que usan hoy. */
const GASTO_CUENTAS_INICIALES = [
  ['ALQUILERES Y CONDOMINIOS', 'ALQUILER', 'OPERATIVO'], ['ALQUILERES Y CONDOMINIOS', 'CONDOMINIO', 'OPERATIVO'],
  ['COMISIONES', 'COMISION BANCOS', 'OPERATIVO'], ['COMISIONES', 'COMISION PDV', 'OPERATIVO'],
  ['COMUNICACIONES Y EQUIPOS', 'INTERNET Y TELEFONIA', 'OPERATIVO'], ['FLETES Y ENCOMIENDAS', 'FLETES', 'OPERATIVO'], ['DELIVERY', 'DELIVERY PAGADO POR LA TIENDA', 'OPERATIVO'], ['DELIVERY', 'DELIVERY COBRADO AL CLIENTE', 'TERCEROS'],
  ['IMPUESTOS', 'SENIAT', 'OPERATIVO'], ['IMPUESTOS', 'IMPUESTOS MUNICIPALES', 'OPERATIVO'],
  ['INSUMOS LOCAL', 'LIMPIEZA', 'OPERATIVO'], ['INSUMOS LOCAL', 'PAPELERIA', 'OPERATIVO'], ['MARKETING', 'PUBLICIDAD', 'OPERATIVO'],
  ['SUELDOS NOMINA', 'NOMINA', 'OPERATIVO'], ['ASESORIA', 'CONTADOR', 'OPERATIVO'], ['DEVOLUCION', 'REINTEGRO CLIENTE', 'OPERATIVO'],
  ['GASTOS EXTRAS', 'VARIOS', 'OPERATIVO'], ['DONACION', 'DONACION', 'OPERATIVO'],
  ['INTERESES', 'INTERESES PRESTAMOS', 'FINANCIERO'], ['SOCIOS', 'RETIRO SOCIOS', 'PERSONAL'],
  ['INVERSIONES', 'DESARROLLO LOCAL', 'INVERSION'], ['PRESTAMOS DADOS', 'PRESTAMOS VARIOS', 'POR_COBRAR'],
];
function sembrarGastoCuentas_() {
  if (Repo.filas('GASTO_CUENTAS').some(function (c) { return num_(c.ID); })) return;
  const base = Repo.reservar('GASTO_CUENTA', GASTO_CUENTAS_INICIALES.length);
  Repo.insertar('GASTO_CUENTAS', GASTO_CUENTAS_INICIALES.map(function (c, i) {
    return { ID: base + i + 1, CATEGORIA: c[0], CUENTA: c[1], NATURALEZA: c[2], ACTIVA: true, OBSERVACION: '' };
  }));
}

/** Almacenes = cada tienda registrada + TRANSITO (mercancía de traslados aún no recibida). */
function almacenes_() {
  return Repo.filas('SEDES').map(function (s) { return txt_(s.CODIGO); }).filter(String).concat([ALMACEN_TRANSITO]);
}

/** EXISTENCIAS tiene una columna por almacén. */
function asegurarColumnasAlmacenes_() {
  const sh = Repo.hoja('EXISTENCIAS');
  const enc = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0].filter(String);
  const faltan = almacenes_().filter(function (c) { return enc.indexOf(c) < 0; });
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
