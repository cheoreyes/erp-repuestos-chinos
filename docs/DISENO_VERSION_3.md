# ERP Repuestos Chinos — Diseño de la versión 3 (mejoras del 18/12/2026)

Estado: **Entrega 1 publicada (@5) el 18/12/2026** · **Entrega 2 publicada (@6) el 18/12/2026** · **Entrega 3 publicada (@7) el 18/12/2026** · **Entrega 4 publicada (@8) el 18/12/2026** · Parte de la versión 2 publicada (@4).

Los requerimientos se agrupan en 4 entregas. Cada una se programa, se prueba, se verifica en la demo y se publica antes de pasar a la siguiente.

## Decisiones tomadas

| Tema | Decisión |
|---|---|
| Tipo de precio | **Un solo precio por nota.** Se elige al final del cobro con la casilla "Precio en divisas". Se elimina la mezcla proporcional de Precio 1 y Precio 2. |
| Casilla activada | Toda la nota a **Precio 1**. Se paga en $, Zelle o USDT; lo que se pague en Bs se convierte a la **tasa implícita**. |
| Casilla desactivada | Toda la nota a **Precio 2**, y los Bs se convierten a la **tasa BCV**. |
| Tasa implícita | **Una tasa diaria única** para toda la empresa. Se carga junto con la BCV y queda en el historial de tasas. Precio 2 = Precio 1 × implícita ÷ BCV. |
| Cambio de precio en la nota | Subir el precio no pide nada. **Bajarlo pide usuario y clave de un supervisor**, como el descuento. Si queda por debajo del costo (a la tasa implícita), sale una advertencia y queda marcado en la auditoría. |
| Cierre del día | Al cerrar la caja se emite el cierre del día de ventas. Un gerente puede **reabrirlo para corregir** el conteo, la observación o un egreso, y volver a cerrarlo; queda la traza de quién cambió qué. |
| Gastos compartidos | Grupos de tiendas configurables (Maracay = AV + SJ al 70/30, Barquisimeto = BQ + BQO). Cada grupo tiene un % por defecto que se puede cambiar en cada gasto, o asignar el gasto a una sola tienda. Se guarda el gasto y su reparto. |
| Histórico de gastos | Se importa 2026 de los dos archivos ("Gestión de Gastos Mcy" y "Bqto"). Se unifican categorías y cuentas, y se corrigen las filas de Barquisimeto con columnas cruzadas. Lo que no se pueda clasificar se lista para revisión. |

## Entrega 1 — Ventas e impresión

1. **Precio único y tasa implícita**
   - Casilla "Precio en divisas" al final del cobro. El total, el cobro y la utilidad se recalculan según el precio elegido.
   - Nueva columna `TASA_IMPLICITA` en TASAS. Se carga a mano cada día (la BCV sigue llegando automática).
   - La nota guarda `TIPO_PRECIO` (P1 o P2), la tasa usada y el total en $ y en Bs.
   - Las notas anteriores se siguen leyendo con su cálculo proporcional original.
2. **Cambio de precio por línea:** con autorización al bajarlo y advertencia si queda bajo el costo. Al cambiar el tipo de precio, el precio editado se recalcula con o sin la tasa implícita.
3. **Observación interna** en la venta (opcional): quién compró, por ejemplo un revendedor. No sale impresa.
4. **Ver nombre del proveedor** pasa a ser un permiso (`ver_proveedor`). Sin él solo se ve el color del proveedor.
5. **Nombre de la persona** obligatorio en cada usuario. Se muestra en la auditoría, las notas y los cierres; queda listo para calcular comisiones.
6. **Recibo de venta:** un solo precio, el elegido; nunca muestra costos.
7. **Ventas a crédito** entran al reporte de ventas el día de la venta. La cobranza alimenta la caja y los bancos el día en que se cobra.
8. **Venta perdida:** botón "Solicitar" cuando un artículo está agotado. Cuenta cuántas veces se pidió, por tienda, para orientar las compras; tendrá su reporte.
9. **Utilidad de notas facturadas:** se resta el IVA del precio cobrado. El % de IVA se configura en Configuración y solo lo cambia el administrador.
10. **Cierre del día de ventas** al cerrar la caja: reporte imprimible y reapertura por un gerente.
11. **Impresión:**
    - Notas, devoluciones, traslados, abonos y cierres se imprimen en **ticket de 80 mm** (impresora 3nstar) o en **carta**.
    - Los reportes se imprimen solo en carta.
    - Los abonos aparecen en la reimpresión de la nota (no hay un recibo de abono aparte).

### Cómo quedó programada (Entrega 1)
- Servidor: `tasasVenta_`, `precio2_`, `tasaCobro_`, `cobroUnico_`, `actualizarImplicita`, `autorizarPrecio`, `revisarPrecio` (no revela el costo al vendedor), `registrarVentaPerdida`, `reporteVentasPerdidas`, `ventasCaja_`, `corregirCierre`, `utilidadNota_` (resta `IVA_USD`).
- La nota guarda `FRACCION_DIVISA` = 1 (Precio 1) o 0 (Precio 2), así devoluciones y reportes siguen funcionando con notas viejas y nuevas.
- Interfaz: casilla "Precio en divisas" en el cobro, precio editable por línea, observación interna, botón "Solicitar", pestaña "Ventas perdidas" en Reportes, cierre del día al cerrar la caja y "Corregir cierre".
- Impresión: `vistaImpresion(..., { ticket: true })` ofrece Ticket 80 mm o Carta y recuerda la elección; las columnas de detalle (`solo-carta`) se ocultan en el ticket.

## Entrega 2 — Proveedores

Base: los dos scripts que se usan hoy ("Proveedores RCH Maracay" y "Proveedores RCH Barquisimeto": carga de cuentas, reporte con semáforo y conciliación mensual) y sus hojas DATOS. A partir de ahora la deuda nace del **ingreso de mercancía**: la compra registrada en el sistema, con el descuento y el IVA prorrateados en el costo.

### Decisiones (18/12/2026)
| Tema | Decisión |
|---|---|
| Cuenta del proveedor | **Por zona, como hoy:** Maracay (AV + SJ) y Barquisimeto (BQ + BQO). Cada proveedor tiene una cuenta por zona. |
| Pago en bolívares | Abona **Bs ÷ tasa acordada con el proveedor**. Se guarda la BCV y el **diferencial cambiario** (Bs ÷ BCV − abono), como hoy. |
| Histórico | **Se importa todo** (Maracay desde 2025, Barquisimeto desde 2022), con el tilde de conciliado. Lo que no se pueda clasificar se lista para revisión. |
| Intercambio | Es **una forma de pago más**, sin mover inventario. |
| De dónde sale el pago | **Catálogo de cuentas de la empresa** (banco, moneda, zona): Banesco J, Banesco SJ, Bancamiga Jurídica, Provincial ER, Zelle, USDT, efectivo $, intercambio… Sirve después para gastos, flujo de caja y estado financiero. |
| Listas de precios | Llegan desde las plataformas de los proveedores, en Excel/CSV, PDF y por WhatsApp. |
| Pedido | **Se convierte en compra** al llegar la mercancía; el pedido muestra lo que llegó y lo que faltó. |

### Qué se programa
1. **Cuenta corriente del proveedor por zona** (hoja nueva de movimientos):
   - Cargos: cada compra a crédito o de contado (su total con descuento e IVA ya prorrateados), notas de débito y ajustes.
   - Abonos: pagos, notas de crédito del proveedor (incluida la de garantías de la Fase 4), descuentos posteriores y ajustes.
   - Cada movimiento lleva el tilde **conciliado** (✔ verde), como hoy.
2. **Pagos en cualquier moneda como abono a la línea de crédito:**
   - Se elige proveedor, zona, cuenta de origen, moneda, monto y, si es en Bs, la tasa del proveedor (la BCV se completa sola).
   - El sistema reparte el abono desde la factura **más antigua** hacia la más nueva y muestra el reparto antes de guardar; se puede cambiar a mano.
   - Lo que sobra queda como **saldo a favor** del proveedor (anticipo).
3. **Reporte de proveedores** (como la pestaña "Reporte Proveedores"): filtros por proveedor, tipo, documento, fechas, monto, alerta y búsqueda; semáforo **OK / Vencido / Por vencer (7 días) / Pendiente**; totales de compras, pagos, saldo y % de cobertura; tilde de conciliado; editar y anular (anular deja traza, no borra la fila).
4. **Conciliación mensual** (como la pestaña de hoy): por proveedor, con sus meses desplegables (compras, pagos, balance y estatus Conciliado / Pendiente / Saldo a favor), opción "solo pendientes", y totales.
5. **Estado de cuenta del proveedor:** movimientos con saldo corrido, facturas abiertas con vencimiento, imprimible en carta y exportable a CSV.
6. **Importación del histórico** de "Proveedores Maracay - DATOS" y "Proveedores Bqto - DATOS":
   - Las filas con COMPRA son cargos; las de PAGO, abonos con su tipo de pago, tasa, BCV y diferencia.
   - Los nombres de proveedor se emparejan con los del sistema (JIAMEI / JIAMEI JAC, FRACO / FRACCO… se revisan).
   - Los tipos de pago se emparejan con el catálogo de cuentas.
   - Informe de filas dudosas (fechas como 2006, tipos PEND, CHERY, Presupuesto) para revisión.
7. **Listas de precios del proveedor:**
   - Carga de Excel/CSV (también lo bajado de sus plataformas) eligiendo una vez qué columna es código, descripción y precio; el sistema recuerda ese formato por proveedor.
   - PDF y WhatsApp: se pega el texto o se escribe; el sistema intenta separar código y precio.
   - Los códigos se emparejan con los ítems; los que no existen quedan como "en la lista del proveedor".
   - Los vendedores consultan el precio posible y si el proveedor lo tiene, aunque no haya existencia.
8. **Pedidos al proveedor:** sugeridos desde existencia baja, ventas perdidas y la lista del proveedor; imprimibles; al llegar la mercancía se convierten en compra y se marcan llegados y faltantes.

### Cómo quedó programada
- **Hojas:** `CXP_DOCS` (cargos, cada uno con su saldo), `CXP_ABONOS` (pagos, NC, descuentos y ajustes, con lo aplicado y lo que queda a favor) y `CXP_APLICA` (qué abono pagó qué cargo). Nada se borra: anular deja la fila como ANULADO y libera lo aplicado.
- **Correlativos** por zona: PP-MCY-000001 (pago), NC-… (nota de crédito o descuento), AJ-… (ajuste). Pedidos: PD-AV-000001.
- **Zona** de cada tienda en SEDES (columna ZONA, editable en Configuración → Tiendas).
- **Compras:** al registrar, el total de la factura es un cargo; si es de contado, queda pagada desde la cuenta elegida. Pasar una compra de contado a crédito anula su pago. Las compras y pagos que ya había se migran al instalar.
- **Saldo a favor:** se aplica solo, por orden de antigüedad, a los cargos nuevos del mismo proveedor y zona.
- **Garantías:** la nota de crédito del proveedor (Fase 4) es un abono NC.
- **Zelle de clientes aplicado a proveedores:** queda como abono con cuenta "ZELLE CLIENTE".
- **Inicio:** la deuda, lo vencido y lo que vence en 7 días salen de la cuenta corriente.
- **Listas:** se guarda la lista vigente y la anterior de cada proveedor; el formato de columnas se recuerda por proveedor. Al cargar, quien ve costos recibe los códigos cuyo precio de lista difiere del Costo 1. El costo no cambia hasta registrar la compra.
- **Búsqueda:** botón para buscar en las listas de los proveedores, con el precio posible (márgenes del proveedor). Sin `ver_costos` no se ve el precio de lista; sin `ver_proveedor`, solo el color.
- **Pedido sugerido:** (vendido en 90 días ÷ 3 × meses de cobertura, parámetro `PEDIDO_MESES_COBERTURA`) + ventas perdidas de 60 días − existencia.

## Entrega 3 — Gastos, préstamos y cuentas por pagar

Base: "Gestión de Gastos Mcy - DATOS" (9.576 filas 2026, AV y SJ repartidas 70/30 en dos filas) y "Gestión de Gastos Bqto - DATOS" (3.711 filas, ESTE y OESTE, con CATEGORIA y TIPO cruzados en varias filas).

### Decisiones del cliente (18/12/2026)
| Tema | Decisión |
|---|---|
| Naturaleza del gasto | **Separar:** operativos restan de la utilidad; intereses aparte (gasto financiero); personales y socios son **retiros** de los socios; inversiones son activo; lo prestado queda **por cobrar** |
| Gastos por pagar | Un gasto puede quedar **pendiente con vencimiento** y pagarse en uno o varios pagos; los **gastos fijos** se generan cada mes |
| Conciliar | **Tilde contra el banco**, por cuenta y mes, como en proveedores |
| Préstamos | **Recibidos y dados**. Al crearlo se elige: **interés mensual sobre el saldo** o **cuota fija** (amortización) |
| Caja | El **egreso de caja es un gasto**: se elige la categoría y queda en Gastos con la caja como origen |
| Permisos | El **gerente** registra y ve los gastos de sus tiendas; el **administrador** ve todo, los gastos personales y los préstamos |
| Reparto | Grupo de tiendas = zona (Maracay AV+SJ, Barquisimeto BQ+BQO) con % por tienda editable (por defecto 70/30); al registrar se cambia o se asigna a una sola tienda |
| Histórico | Se importa 2026; las dos filas [70% AV]/[30% SJ] se unen en un gasto repartido |

### Qué se programa
1. **Catálogo:** categorías y cuentas de gasto (las 17 + 12 de las hojas, unificadas) con su naturaleza: Operativo, Financiero, Personal / socios, Inversión, Por cobrar.
2. **Registrar gasto:** fecha, cuenta de gasto, descripción, beneficiario, documento, monto en $ o Bs (con tasa), reparto entre las tiendas de la zona, y si ya se pagó: de qué cuenta. Si no, queda **por pagar** con vencimiento.
3. **Pagos de gastos** (uno o varios), con su cuenta de origen; el pago lleva el tilde de conciliado.
4. **Gastos fijos** mensuales (alquiler, condominio, nómina…): plantilla con monto, día y reparto; botón "Generar los del mes".
5. **Caja:** el egreso pide la cuenta de gasto y crea el gasto pagado desde la caja. Anular el egreso (o corregir el cierre) anula el gasto.
6. **Conciliación:** por cuenta de la empresa y mes, con totales, tilde y "tildar todo lo filtrado".
7. **Indicadores:** por mes, categoría, naturaleza y tienda; gasto operativo frente a la venta neta (%); retiros de socios aparte.
8. **Préstamos:** recibidos o dados, contraparte, monto, moneda, tasa mensual, método, plazo, día de pago. El interés de cada mes se calcula solo; los pagos se reparten entre interés y capital. Tabla de amortización en cuota fija. El interés pagado de un préstamo recibido es un gasto financiero.
9. **Cuentas por pagar consolidadas:** proveedores, préstamos recibidos (capital + interés), cuentas entre tiendas (Interempresa) y gastos por pagar, con antigüedad (vencido, 7, 30 días). Carta y CSV.
10. **Importación del histórico de gastos** con análisis previo, como en proveedores.

### Entrega 3: cómo quedó programada

- Servidor: `Gastos.gs` (catálogo, registro con reparto, pagos, fijos, conciliación, indicadores, egreso de caja e importación) y `Prestamos.gs` (préstamos y resumen consolidado por pagar). Pantallas en `UiGastos.html`.
- Numeración: gastos `GT-MCY-000001` / `GT-BQT-000001` por zona; préstamos `PR-000001`.
- El interés de un préstamo no se guarda: se calcula cada vez. En cada día de pago se causa saldo de capital a esa fecha × tasa mensual; un abono a capital hecho antes del día de pago ya reduce ese interés.
- La venta neta de los indicadores es la misma de los reportes de ventas (notas vendidas + diferencias de devoluciones).
- Los pagos importados quedan sin tildar para conciliarlos contra el banco.

## Entrega 4 — Operaciones y reportes

- **Cierre y apertura de mes.** La apertura indica los días hábiles de cada tienda y el presupuesto mensual (ventas y gastos).
- **Reportes:**
  - ventas y utilidad semanal, mensual y anual;
  - inventario;
  - traslados;
  - cuentas por cobrar y por pagar entre tiendas;
  - resumen de gastos;
  - resumen por proveedor;
  - productos más vendidos por tienda, marca, modelo y proveedor;
  - resumen del cierre de mes y del cierre anual.
- **Estado financiero:** ventas, compras, pagos a proveedores, inventario, préstamos y gastos.
- **Proyecciones** de ventas, gastos, cuentas por cobrar y cuentas por pagar. Usan tendencia, estacionalidad y días hábiles.
- **Diferencial cambiario:** BCV, euro e implícita.

### Entrega 4: decisiones (18/12/2026)

| Tema | Decisión |
|---|---|
| Cierre de mes | Solo guarda la foto del mes (ventas, utilidad, gastos, inventario, por cobrar y por pagar). No bloquea: se puede seguir registrando y volver a cerrar para recalcular. |
| Apertura | Días hábiles de cada tienda, meta de ventas y de utilidad por tienda, y tope de gastos por categoría y zona. Muestra el avance contra el presupuesto según los días hábiles. |
| Marca y modelo | Se deja para después: los artículos no tienen esos campos. Los más vendidos salen por tienda, proveedor y categoría. |
| Tasa euro | No se carga. El diferencial compara BCV e implícita. |
| Diferencial | Evolución y brecha de las tasas, y ganancia o pérdida en cobros en Bs, pagos a proveedores y gastos pagados en Bs (valor a la implícita del día contra lo registrado). |
| Proyecciones | 3 meses (el actual y los 2 siguientes). |

### Entrega 4: cómo quedó programada

- Servidor: `Operaciones.gs` (apertura, cierre, resumen anual, estado financiero, proyecciones y diferencial) y `ReportesOperativos.gs` (inventario, traslados, entre tiendas, proveedores y más vendidos). Pantallas en `UiOperaciones.html`; las pestañas nuevas de Reportes están en `UiPostventa.html`.
- Permisos nuevos: `operaciones` (gerentes y administrador) y `finanzas` (administrador).
- **Venta y utilidad** salen igual que en el reporte de ventas: notas vendidas más diferencias de devoluciones; la utilidad descuenta el IVA de las facturas.
- **Resultado del mes** = utilidad bruta − gastos operativos − pérdidas de mercancía − intereses. Los retiros de socios, los gastos personales y las inversiones se muestran aparte y no restan.
- **Días hábiles transcurridos** = días hábiles cargados × (lunes a sábado ya pasados ÷ lunes a sábado del mes). Lo esperado a hoy = meta × transcurridos ÷ días hábiles.
- **Cierre**: una fila por mes en `CIERRES` con la foto en JSON. Volver a cerrar la reemplaza. Lo que cada usuario ve se filtra por sus tiendas y permisos al leerla.
- **Estado financiero**: sin bancos ni cajas, porque el sistema no lleva sus saldos. Los anticipos a proveedores (pagos sin aplicar) cuentan como activo.
- **Proyección**: la historia de ventas empieza en el primer mes con ventas; ese primer mes se descarta cuando hay tres o más completos. Venta por día hábil ponderada 1-2-3 a los meses recientes, tendencia lineal limitada a ±10 % mensual y estacionalidad cuando hay un año completo.
- **Diferencial**: cada cobro, pago a proveedor o gasto en Bs se valora a la implícita del día (la última cargada) y se compara con los dólares registrados.
- Se corrigió `agregarPermisosNuevos_`: al aplicar varios paquetes de permisos en una misma instalación, el segundo borraba el primero.

## Versión 3.5 — Entrega 3: bancos y delivery (20/12/2026)

**Decisiones del cliente:** traslado entre cuentas con su tasa y saldo por cuenta; al motorizado se le paga todo lo pendiente (o hasta una fecha) cuando se le pague, y el reporte es de lunes a domingo; delivery sin venta para traslados, proveedores, diligencias y notas ya cobradas; el motorizado tiene nombre, cédula, teléfono, pago móvil y zona; en cada delivery se elige pagar ahora o acumular.

**Datos:**
- `CUENTAS_BANCO`: `RECIBE` (métodos de cobro que entran a la cuenta en su zona), `SALDO_INICIAL`, `FECHA_SALDO`.
- `TRASLADOS_CUENTA`: origen y destino con su moneda y monto, `TASA` (Bs por $), `BCV`, `MONTO_USD`, `DIFERENCIA_USD` (ganancia + / pérdida − contra la BCV), estado ACTIVO/ANULADO. Número `TC-<zona>-…`.
- `MOTORIZADOS`; `DELIVERIES` (TIPO VENTA/NOTA_PREVIA/TRASLADO/PROVEEDOR/DILIGENCIA; PAGA TIENDA/CLIENTE/DIRECTO; MODO INMEDIATO/ACUMULADO/DIRECTO; ESTADO PENDIENTE/PAGADO/INFORMATIVO/ANULADO). Número `DL-<tienda>-…`.
- `PAGOS_MOTORIZADO`: un pago agrupa los deliveries pendientes; guarda los gastos y egresos de caja que creó. Número `PM-<zona>-…`.

**Saldo por cuenta** (`movimientosCuentas_`, calculado, no se guarda): traslados; lotes de punto conciliados (Bs); egresos de caja a la caja mayor; abonos a proveedores; pagos de gastos (sin los de préstamos, que se cuentan por `PRESTAMOS_MOVS`); movimientos de préstamos; cobros de clientes por método cuyo tipo está en `RECIBE` de una cuenta de la zona y moneda de la tienda (Zelle: la cuenta escrita al cobrar). Solo cuentan los movimientos desde `FECHA_SALDO`.

**Delivery:** en la venta, `ACUMULADO` no mueve dinero (la nota queda con `DELIVERY_ORIGEN` ACUMULADO); `INMEDIATO` paga como antes y además registra el delivery como PAGADO; `DIRECTO` queda informativo. `pagarMotorizado` crea un gasto por tienda y por quién paga (TIENDA → «DELIVERY PAGADO POR LA TIENDA», operativo; CLIENTE → «DELIVERY COBRADO AL CLIENTE», terceros), desde la caja (egreso) o una cuenta. Anular el pago anula sus gastos y egresos (si la caja sigue abierta) y devuelve los deliveries a pendientes.

## Versión 3.5 — Entrega 2: compras y proveedores (19/12/2026)

Decisiones del cliente: nota sin IVA y factura con IVA, con el documento habitual en el proveedor; dos descuentos en cascada; el ajuste cambia el total y el costo; los precios sugeridos se ven y se eligen en una tabla dentro de la compra.

- **Proveedor**: `DOC_COMPRA` (NOTA | FACTURA) y `DESCUENTO_COMPRAS_2`; `listarProveedores` los envía también a quien no ve costos.
- **`prorratearCompra_(lineas, descuento{tipo, valor, valor2}, ivaPct, ajuste)`**: D1 según tipo, D2 = (subtotal − D1) × valor2 %, IVA sobre la base, ajuste repartido por importe. Costo 1 = (importe − descuento + IVA + ajuste) ÷ cantidad. `COMPRAS_DET.AJUSTE` guarda la parte de cada línea.
- **`registrarCompra`**: `tipoDoc` (sin indicar, el del proveedor; NOTA fuerza IVA 0), `ajuste` con `ajusteObs` obligatoria, `precios:[{itemId, precio1, precio2}]` (exige `articulo_editar`): se aplican aunque el costo no cambie y van a `HIST_PRECIOS`. Devuelve `tipoDoc`, `ajuste` y `preciosCambiados`.
- **Fechas en CxP**: `esFutura_(f)` compara por día (`diaISO_`). Antes `fechaDia_` (12:00) > ahora rechazaba la fecha de hoy antes del mediodía.
- **Binance**: `instalar` crea la cuenta BINANCE USDT (CRIPTO, USD, sin zona) si no hay ninguna Cripto.
- Pantallas: `defectosProveedor`, `sugeridosProveedor` (mismo cálculo que `calcularPrecios_`), tabla `#cpPrecios`; detalle e impresión con nota, segundo descuento y ajuste.
- Pruebas: sección 42 (467/467).

## Versión 3.5 — Entrega 1: ventas y caja (19/12/2026)

Decisiones del cliente: una caja por tienda y día; la caja mayor es una cuenta de Efectivo en Bancos por zona; Precio 1 cobra los Bs a la tasa USDT del día; el RIF de 9 dígitos se avisa sin bloquear (se exige al facturar); el vendedor ve solo su tienda y el día; vehículos desde lo ya escrito; atajos F2/F4/F6/F7/F8/F9, Ctrl+Enter y Esc.

- **Caja** (`Caja.gs`): `cajaAbiertaSede_(sede)` reemplaza la caja por usuario; `miCaja`, `registrarEgreso` y `cerrarCaja` reciben la tienda. `CERRADA_POR` guarda siempre quién cerró y las reglas «tu propio cierre» lo usan. Retiros con `DESTINO` GASTO / PROVEEDOR (`crearAbono_`, cuenta «CAJA CJ-…») / CAJA_MAYOR (`CUENTA_ID`) / OTRO y `BILLETES`. `opcionesEgreso` da gastos, proveedores y cajas mayores de la zona.
- **Tasas** (`Nucleo.gs`): `TASAS` con `TASA_EURO` y `TASA_USDT`; `cargarTasas` guarda todo y marca `TASAS_CONFIRMADAS` (propiedad del script) con el día; `tasaActual_().faltan` lista las obligatorias que faltan hoy; `abrirCaja` las exige. `implicitaDe_` aplica `IMPLICITA_PCT`. `tasaCobro_('P1')` = USDT, si no implícita, si no BCV.
- **Permisos**: la sesión guarda `vp` (propiedad `VERSION_PERMISOS`); `guardarRol` y `guardarUsuario` la cambian y `sesion_` recalcula los permisos. El navegador los revisa cada 30 s (`misPermisos`).
- **Notas**: `notaVisible_` — los documentos de la tienda (espera, presupuesto, devoluciones) los ven todos; sin `venta_ver`, las ventas solo de hoy (y a crédito en cobranza).
- **Clientes**: `estadoCliente`, `eliminarCliente` (marca `ELIMINADO`, libera el documento; solo sin notas, pagos, facturas, devoluciones ni saldo a favor); `buscarClientes(q, incluirInactivos)`. `facturarNota` exige 9 dígitos.
- **Panel**: sin `venta_ver`/`indicadores` muestra la tienda y el día y `cobrosHoy` por método y terminal.
- **Pantallas**: `editorPagos(caja, pagos, alCambiar, tasaFn)` con campo equivalente; `preliminarVenta`; `docNota` simplificado; `listarVehiculos` + datalist; `activarPicker(..., {precio:true})`.
- Pruebas: sección 41 (451/451).

## Versión 3.4 — Ajustes pedidos el 18/12/2026

### Decisiones del cliente
- Anticipo: clave de un administrador o gerente en el momento y observación obligatoria.
- Aprueban: administrador y gerentes (quien puede autorizar descuentos).
- Saldo a favor en otra tienda: clave en el momento; los saldos viejos se asignan a la tienda del documento que los originó.
- Productos: dos casillas por usuario (crea / modifica); el rol da el valor por defecto.
- Delivery de la tienda: se elige si sale de la caja o de una cuenta; gasto `DELIVERY` de la tienda.
- Delivery del cliente: se suma al cobro, no a la venta; se indica de dónde se le paga al motorizado.
- Pago directo al motorizado: se imprime como dato.
- Cierre de cajas ajenas: el administrador cuenta y explica.

### Cómo quedó programada
- `permisosUsuario_` arma los permisos de la sesión con el rol y los ajustes del usuario; nuevo permiso `articulo_crear`. `guardarArticulo` y `guardarItem` piden crear o modificar según el caso.
- `autorizarOperacion(token, usuario, clave, motivo)` (ANTICIPO, SALDO_OTRA_TIENDA) entrega un código de un uso por 10 minutos; `leerAutorizacion_` lo acepta, o el propio usuario si puede autorizar.
- `saldoFavorPorSede_` calcula el saldo por tienda con los movimientos (columna `SEDE`, o la tienda del documento). `exigirSaldoTienda_` valida antes de escribir; `moverSaldoFavor_` reparte el uso entre tiendas y, al anular (`devolverUsoDe`), devuelve a cada tienda lo que se usó de ella.
- Delivery: `datosDelivery_`, `validarDelivery_` (antes de escribir) y `registrarDelivery_` (egreso de caja con su gasto, o gasto pagado desde la cuenta). Nueva naturaleza de gasto `TERCEROS`, que no resta de la utilidad. `cuentaDelivery_` crea las cuentas de gasto si no existen.
- `listarCajasAbiertas` y `cerrarCaja` con `cajaId` (solo administrador, observación obligatoria, `CERRADA_POR`).
- Pruebas: sección 40 (422/422).
