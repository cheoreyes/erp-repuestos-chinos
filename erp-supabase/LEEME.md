# ERP Repuestos Chinos — versión con Supabase

Esta carpeta es la **copia** del ERP que trabaja con Supabase. El sistema actual (Google Sheets, versión @23) sigue
funcionando aparte y no se toca desde aquí.

## Cómo funciona

- La página se sigue abriendo desde Google (la copia de la hoja «ERP Repuestos Chinos – Supabase»).
- La pantalla ya no le pide los datos a Google: llama a un servidor en Supabase (Edge Function `erp`).
- Ese servidor ejecuta **las mismas reglas del ERP** (los archivos `src/*.gs`) sobre tablas de Postgres, en el
  esquema `erp`. Cada hoja de antes es una tabla con las mismas columnas.
- Solo lo que necesita Google se queda en Google: los PDF por WhatsApp (Drive) y la lectura de fotos de facturas.
  Esas dos funciones validan la sesión preguntándole a Supabase (`src/Supabase.gs`); el registro del PDF enviado lo
  guarda la pantalla en Supabase (`registrarDocWhatsapp`).
- La tasa BCV automática la dispara Supabase Cron todos los días a las 7:00 (`sql/02_tareas.sql`).
- El respaldo antes del vaciado del Arranque copia todas las tablas a un esquema `respaldo_<fecha>` en la misma base.
- **Al pasar a producción** hay que cambiar la dirección del servidor en tres lugares: `src/App.html` (ERP_SERVIDOR),
  `src/Supabase.gs` (SUPABASE_ERP) y `sql/02_tareas.sql`.
- Se entra con el mismo usuario y clave del ERP (no con cuentas de Supabase).

## Velocidad

- Supabase apaga el servidor tras 1 o 2 minutos sin uso. Para que el encendido sea rápido, cada tabla grande
  (2.000 filas o más: catálogo, existencias, kárdex) tiene una «foto» en `erp._instantaneas`: se lee de una vez y
  luego se trae solo lo que cambió. La foto se renueva sola cuando cambiaron 1.000 filas o más.
- El servidor aprende qué tablas usa cada operación y lo guarda en `erp._pistas`; al encenderse las trae todas a la
  vez (en paralelo, fuera del candado) en lugar de descubrirlas una por una.
- Cada llamada queda en los logs de la función: `ERP <operación> <ms> cargas= filas= rep= [fotos=] [FRIO] [ERROR: …]`.
  `npx supabase logs --remote=mpmuukivziyovqqfqxmz --service functions --since 1h --output-format text`

## Carpetas

| Carpeta | Qué tiene |
|---|---|
| `src/` | El ERP (pantallas y reglas). Se sube a la copia con `clasp push` **desde esta carpeta**. |
| `servidor/motor.mjs` | El motor: hace que el código del ERP lea y guarde en Postgres. |
| `servidor/tipos.js` | Genera el tipo de cada columna (`tipos.json`) y `sql/01_esquema.sql`. |
| `servidor/armar.js` | Arma la Edge Function en `supabase/functions/erp/`. |
| `sql/01_esquema.sql` | Se ejecuta una vez en el SQL Editor: crea el esquema `erp` y sus tablas de control. |
| `test/` | Pruebas contra Postgres local (PGlite) y una demo local. No se despliega. |

## Pruebas

```
cd erp-supabase/test && npm install
TZ=America/Caracas node erp-supabase/test/correr-pruebas.cjs <carpeta con los CSV>
```

Corre las mismas pruebas de `test/prueba.js` contra Postgres: 676/676. Las 9 del vaciado del Arranque 2027
quedan para la Fase 5, porque hoy hacen una copia del libro de Google.

Demo local con la pantalla real: `PG_DIR=<carpeta>` al correr las pruebas guarda la base, y
`node erp-supabase/test/servidor-local.mjs <carpeta> 8767` la abre en http://127.0.0.1:8767.

## Datos de prueba

`node erp-supabase/test/preparar-carga.mjs <carpeta CSV> <carpeta salida>` corre la migración desde los CSV de
«BD RCH Automatizado» en un Postgres local y escribe `carga_NN.sql` solo con lo que cambió (proveedores, artículos,
ítems, existencias, categorías, kárdex y sus contadores). Se ejecutan en orden sobre un proyecto ya instalado; no
tocan usuarios ni auditoría. Para los datos reales del arranque se usan las plantillas del Arranque 2027.

## Instalar en Supabase (proyecto rch-pruebas)

1. SQL Editor → pegar `sql/01_esquema.sql` → Run. Crea el esquema `erp`; no toca las tablas del piloto.
2. Publicar la función: `node erp-supabase/servidor/armar.js`, después (con la sesión de la CLI de Supabase iniciada)
   `npx supabase functions deploy erp --project-ref mpmuukivziyovqqfqxmz --use-api` desde `erp-supabase/`.
3. Subir las pantallas a la copia: `clasp push --force` desde `erp-supabase/`, y publicar la aplicación web de la copia.
4. Abrir la copia y entrar con `admin` y la clave temporal de la instalación. La primera entrada crea todas las
   tablas y pide una clave nueva.

## Seguridad

- Las tablas del esquema `erp` no se publican en la API de Supabase: solo entra la Edge Function.
- La función solo acepta las operaciones que usan las pantallas (la misma regla de `google.script.run`).
- No hay claves en el código: la conexión la da Supabase a la función (`SUPABASE_DB_URL`).

## Entrega 10 — Caja y cobro (solo versión Supabase)

- **Delivery al cobrar:** «Se le paga al motorizado» tiene dos opciones: *Acumular* o *Pagado* (efectivo de la caja, en $ o en Bs a la BCV). El pago desde una cuenta queda solo en el menú Delivery.
- **Flete:** sección «Flete» en el cobro. Se suma al cobro, entra a la caja o al banco con los pagos, y queda en la nota (`FLETE_USD`, `FLETE_DETALLE`) fuera de la venta y de la utilidad. El reporte de ventas lo muestra como «Fletes cobrados».
- **Diferencia al cobrar:** si falta, crédito o «Ajustar diferencia»; si sobra, vuelto, saldo a favor o «Ajustar diferencia». Hasta `AJUSTE_COBRO_LIBRE_USD` (Configuración, por defecto 1) no pide clave; más, la de un gerente o administración (`AJUSTE_COBRO`). Queda en `AJUSTE_CUADRE_USD` con `AJUSTE_TIPO = DIFERENCIA` y `AUTORIZO_AJUSTE`.
- **Ajuste de caja al abrir:** si el efectivo no coincide con el cierre anterior, se escribe el motivo y lo autoriza un **administrador** (`AJUSTE_CAJA`). Se registra un movimiento `AJUSTE` por moneda (sobrante o faltante); el faltante crea un gasto en «Diferencias de caja · Faltante de caja».
- **Traer de caja mayor:** botón en la caja abierta. Se cuentan los billetes, lo autoriza un gerente o administración (`TRASLADO_CAJA`), suma al efectivo esperado (`INGRESO`) y sale de la cuenta de efectivo elegida en Bancos. Se puede anular mientras el efectivo siga en la caja.
- **Pruebas:** `test/prueba-e10.js` (se agrega solo a las pruebas de esta versión). El ejecutor adapta tres pruebas de `test/prueba.js` a las reglas nuevas (ajuste de caja por administrador, delivery desde la caja).

## Entrega 11 — Resumen de notas (solo versión Supabase)

- **Notas y pedidos → Notas de entrega:** cada nota muestra precio de venta, cobrado y saldo en $ y Bs (uno arriba del otro), sus pagos (método, banco y referencia), estado, tipo de precio, vendedor y utilidad (con `ver_costos`).
- **Filtros:** fechas, estado, método de pago, conciliación (verificadas o sin verificar) y una búsqueda por cualquier dato: número, cliente, cédula, vehículo, vendedor, estado, tipo de precio, método, banco, referencia o monto (acepta coma decimal). Se combinan palabras con `*`.
- **Conciliación verificada:** casilla por nota (`VERIFICADA_POR`, `VERIFICADA_EL` en NOTAS). La marca quien tiene `conciliar`, `bancos` o `caja_supervisar`; queda en la auditoría.
- **Excel:** descarga lo filtrado con todas las columnas.
- **Pruebas:** `test/prueba-e11.js`.

## Entrega 12 — Fiscal: libro de inventario art. 177 (solo versión Supabase)

- **Menú Fiscal → Libro de inventario 177** (permiso `fiscal`; el rol Administración lo trae en instalaciones nuevas, en las existentes se agrega en Configuración → Roles). Un libro por cada RIF de Configuración → Tiendas: las tiendas con el mismo RIF comparten libro.
- **Importar libro:** se sube el Excel del contador (mismo formato, columnas A–R). Se lee la hoja elegida (por defecto la última); su existencia final en unidades y Bs queda como existencia inicial del mes siguiente (arranque). Se puede repetir mientras el libro no tenga movimientos.
- **Compras por clasificar:** las compras con factura (no las notas) de las tiendas del RIF desde el arranque. Se escribe la base imponible en Bs de la factura (propuesta: base $ × BCV oficial del día de la factura) y el código 177 de cada línea; la base se reparte según el costo neto en $ de cada línea y el código queda recordado por artículo. También «No va al libro» (con motivo) y «Sacar del libro».
- **Libro del mes:** inicial, entradas, salidas, retiros, autoconsumo y final en unidades y Bs; costo promedio mensual = (inicial Bs + entradas Bs) / (inicial + entradas). Control de compras del mes (facturas, base $ y base Bs registrada). Excel con el formato del contador. Cierre mensual (exige el mes anterior cerrado y ninguna compra pendiente); reabrir solo el administrador.
- **Movimientos:** lista por mes y código; movimientos manuales de retiro, autoconsumo y entrada de corrección, con motivo y sin dejar existencia negativa. Las salidas por facturas llegan en la Entrega 13.
- Tablas: `FISCAL_CODIGOS`, `FISCAL_PERIODOS`, `FISCAL_MOV`, `FISCAL_EQUIV`, `FISCAL_COMPRAS` (se crean solas al entrar). Pruebas: `test/prueba-e12.js`.

## Entrega 13 — Facturas fiscales y retención de IVA (solo versión Supabase)

**Factura fiscal** (Fiscal → Facturas y libro 177; también el botón «Facturar» de la nota). Es un documento aparte de la nota:
- El número y el control los da la máquina fiscal y se anotan, como antes.
- **Desde la nota**: el total es lo cobrado en Bs (punto, transferencia, pago móvil, pago sin notificar) que aún no tiene factura; si no hubo pagos en Bs, el total de la nota en Bs.
- **Por facturar**: bandeja con los pagos en Bs sin factura. Se marcan uno o varios (de notas o días distintos) y se hace una sola factura.
- **A crédito sin nota**: se escribe el total; sirve, por ejemplo, cuando el cliente necesita la factura para tramitar su pago con retención.
- El cliente de la factura puede ser otro. La nota no cambia de cliente ni de productos; solo guarda el número de factura y su parte del IVA.
- **Renglones 177**: se proponen primero los códigos de lo vendido (equivalencias recordadas al clasificar compras) que tengan existencia fiscal, y después otros con más existencia. La base se reparte en proporción al costo 177 (mismo margen en todos; margen objetivo en CONFIG `FISCAL_MARGEN`, 1,15 por defecto). Todo se puede cambiar; ningún renglón puede quedar bajo su costo y la suma debe cuadrar con la base.
- Al registrar, los renglones salen del libro 177 del RIF (salida a costo promedio). Si el libro de ese RIF todavía no arranca, la factura se registra sin renglones.
- **Anular** la factura devuelve los renglones al libro y deja sus pagos otra vez «Por facturar».

**Retención de IVA** (clientes con tipo de contribuyente «Contribuyente especial»):
- Al cobrar, aparece «Retención IVA» (75 %, configurable en `RETENCION_IVA_PCT`) y «100 %». Se agrega una línea con forma de pago «Retención de IVA» por ese % del IVA de la venta. El cliente paga el resto y la nota queda pagada.
- La retención no entra a la caja ni al banco. En la caja se ve en su método, pero no suma al total cobrado.
- Al facturar, la retención del cobro se suma al total. Si no se cobró con retención, se puede indicar al facturar (sin retención / 75 % / 100 %). Con pagos registrados, el total sube para incluirla. A crédito, el cliente queda debiendo el neto.
- **Fiscal → Retenciones**: lista de retenciones pendientes y entregadas, descargable en Excel. «Entregada» pide el número de comprobante (14 dígitos) y su fecha, y se puede devolver a pendiente. Una factura con su retención entregada no se anula hasta devolverla a pendiente.
- La retención solo se registra al cobrar la venta; no se acepta en abonos, anticipos ni devoluciones.

Tablas nuevas: FACTURAS_DET, FACTURA_PAGOS y RETENCIONES. FACTURAS tiene columnas nuevas. Se crean solas la primera vez.
Pruebas: `test/prueba-e13.js` (38 verificaciones; 760 en total).

## Entrega 14 — Cuentas por cobrar y por pagar fiscales (solo versión Supabase)

**Fiscal → Por cobrar**: facturas fiscales a crédito con su total, su retención, lo cobrado y el saldo en Bs (vencidas en rojo; Excel).
- «Asignar cobros» muestra los pagos en Bs sin factura (punto, transferencia, pago móvil, sin notificar). Por defecto solo los del cliente de la factura; se pueden ver todos.
- Pueden ser de notas de cualquier día. Al asignarlos rebajan el saldo y salen de «Por facturar», para no facturarlos dos veces.
- No se asigna más que el saldo. Quitar un cobro lo devuelve a «Por facturar». Anular la factura devuelve todos sus cobros.

**Fiscal → Por pagar**: facturas de compra registradas en el libro 177, con base + IVA en Bs, lo pagado y el saldo (Excel).
- Al clasificar una compra se puede corregir su IVA en Bs; por defecto es el 16 % de la base.
- «Cruzar pagos» muestra los pagos en Bs a ese proveedor ya registrados en Cuentas por pagar, con lo que les queda por cruzar.
- Un pago puede repartirse entre varias facturas. Un cruce se puede quitar.
- No se anula la entrada de una compra en el libro mientras tenga pagos cruzados.
- No hay retención en compras: Repuestos Chinos no es agente de retención.

Tabla nueva: FISCAL_CXP_PAGOS. FISCAL_COMPRAS y FACTURA_PAGOS tienen columnas nuevas. Pruebas: `test/prueba-e14.js` (781 verificaciones en total).

## Entrega 15 — Libro 177, retención entregada, reintegro por cuenta, presupuesto y Zelle a proveedores (solo versión Supabase)

- **Libro 177:** las salidas (ventas facturadas, retiros y autoconsumo) usan primero las unidades de existencia inicial, a su costo inicial. Las que pasen de ella salen al promedio de inicial + entradas del mes.
  - El costo promedio unitario del cierre (final Bs ÷ final und) pasa al mes siguiente como costo inicial.
  - La pantalla muestra «Costo inicial» y «Costo prom.».
  - En el Excel, la columna I (costo de unidad) lleva el costo inicial y la columna J el costo de las entradas.
- **Retención:** en el cobro, la línea de retención tiene «Pendiente por entregar» o «Entregado». Si está entregada se anotan ahí el comprobante (14 dígitos) y su fecha.
  - Lo mismo al hacer una factura fiscal a crédito con retención.
  - Nuevo menú Ventas → «Retenciones de IVA», con las pendientes y las entregadas y el cambio de estado.
- **Devolver dinero en cambios y devoluciones:**
  - Efectivo $ o Bs: sale de la caja, como antes.
  - Banco, Zelle o USDT: se elige la cuenta de la empresa desde donde se envía y se anotan quién recibe, la cédula, el banco (o la wallet) y la referencia.
  - El monto queda como egreso de esa cuenta en Bancos (tipo «Reintegro a cliente») y no pasa por la caja.
- **Presupuesto:** precio y total de cada renglón sin IVA. Abajo van la base imponible, el IVA y el total, en $ y en Bs.
- **Zelle a proveedores:** «Repartir por fecha» es la opción por defecto.
  - Va primero a la deuda más antigua del proveedor en la zona de la venta.
  - Si sobra, o si el proveedor no tiene compras, queda como anticipo, que se cruza solo con las próximas compras o cargos.
  - Los abonos de Cuentas por pagar ya se repartían igual.

Tabla DEVOLUCIONES: columnas nuevas CUENTA_ID, BENEFICIARIO, BENEFICIARIO_DOC, BANCO_DESTINO y REFERENCIA. Pruebas: `test/prueba-e15.js` (798 verificaciones en total).

## Entrega 16 — Consulta de cédula y RIF de la factura (solo versión Supabase)

- **Consulta de cédula (cedula.com.ve):** al registrar un cliente nuevo con cédula V o E, el sistema la consulta y llena el nombre (nombres y apellidos). El cliente queda guardado **con su cédula**, no con el RIF.
  - Se consulta al salir del campo «Cédula o RIF» o al pulsar Enter, solo si el nombre está vacío.
  - Si la cédula ya es de un cliente (por cédula o RIF), avisa «Ya es cliente» con el botón «Usar este cliente» y no gasta consulta.
  - Si no aparece, el servicio falla o no está configurado, el nombre se escribe a mano. Nada impide crear el cliente.
  - Ya no se pregunta «no es un RIF completo» al guardar una persona con cédula (sí a empresas J y G).
- **RIF de la factura:** al facturar (desde la nota o en Fiscal) aparece el campo «RIF de la factura», ya lleno y editable:
  - si la ficha tiene el RIF completo, ese;
  - si es una persona (V, E) con solo cédula, se verifica en cedula.com.ve y se toma su RIF; si el servicio no está configurado o no responde, se calcula (cédula + dígito del SENIAT);
  - se puede cambiar si la factura va con otro RIF. El RIF escrito se revisa (letra + 9 dígitos y dígito verificador).
  - El RIF sale solo en la factura (`FACTURAS.CLIENTE_DOC`); la ficha del cliente no cambia.
- **Configuración → Parámetros:** `CEDULA_APP_ID` y `CEDULA_TOKEN` de la cuenta de cedula.com.ve (plan gratis: 75 consultas por hora).
  - El token no se muestra después de guardarlo ni queda en la auditoría. Las consultas salen desde el servidor (`src/Cedula.gs`), nunca desde el navegador.
- **RIF en la ficha:** un RIF de 9 dígitos (V, E, J, G) con el dígito verificador mal no se puede guardar.
  - Regla del SENIAT: letra (V=1, E=2, J=3, P=4, G=5) × 4 y los 8 dígitos por 3, 2, 7, 6, 5, 4, 3, 2; dígito = 11 − (suma mod 11), y 0 si da 10 u 11.
- La importación de clientes del Arranque ya no avisa «falta el RIF completo» para personas con cédula (sí para J y G).
- Pruebas: `test/prueba-e16.js` (servicio de cédulas simulado). Se ajustaron tres pruebas viejas: el RIF de ejemplo (V-12345678-9 → V-12345678-1, el válido), facturar con solo cédula (ahora se puede) y el aviso del Arranque.

## Entrega 17 — Colores, precio del pedido, redondeo, copiar para WhatsApp, fotos y banco que recibe (solo versión Supabase)

- **Colores de proveedores:** al primer inicio de sesión se ponen los colores pedidos por la tienda: KEN #000000, AUTOFRANCE #4682B4, KUANG D y KUANG C #6F2DA8, JL DIESEL #777B7E, DVL #FF2800, TRANSVICTORIA #E07117, OBELISCO #9C7D63, FRACO #FFA6C9, 4K #777B7E y DISDENSO #E1AD01.
  - Un proveedor que repetía uno de esos colores toma otro de la paleta.
  - Se aplica una sola vez (propiedad `COLORES_V17`); después cada color se cambia en Proveedores.
  - El nombre del proveedor ya se oculta por rol con el permiso «Ver proveedor»: sin él solo se ve el punto de color.
- **Precio del pedido:** en el punto de venta, un clic en «Total a Precio 1» o «Total a Precio 2» elige el precio (por defecto Precio 2).
  - Con ese precio salen el presupuesto, el pedido en espera (guardan `TIPO_PRECIO`), la vista previa y el mensaje copiado.
  - El cobro abre con ese precio, y ahí todavía se puede cambiar.
  - Presupuestos y esperas se imprimen a la tasa del día del precio elegido.
- **Cambiar total (redondeo) al cobrar:** se escribe el nuevo total en $ o en Bs.
  - La diferencia se reparte en porcentaje entre los productos: precio y total de cada línea (P1 y P2) se multiplican por el mismo factor, y el total del precio cobrado queda exacto.
  - Hasta `AJUSTE_COBRO_LIBRE_USD` ($ 1) lo hace quien cobra; más de eso lo autoriza un gerente o administración (motivo `REDONDEO`).
  - No se acepta un total por debajo de la mitad ni por encima de 1,5 veces el de la nota.
  - Queda en la auditoría (antes, después, diferencia y quién autorizó).
- **Copiar para WhatsApp** (formato del sistema anterior: ✅ cantidad y descripción, ▪ precio, «C/U ➜ total» si hay más de 1, 📝 total y 💡 nota del tipo de precio):
  - **Tecla C** en Búsqueda y Punto de venta copia el producto bajo el mouse. Con **Ctrl+clic** se marcan varios y C los copia todos.
  - **Botón «Copiar para WhatsApp»** en el pedido y en el detalle de notas, presupuestos y pedidos.
  - Sale con el precio elegido (Precio 2 con la nota de la tasa BCV, o Precio 1 con la nota de pago en divisas).
- **Fotos de los artículos** (Supabase Storage, carpeta pública `fotos`; tabla `FOTOS`; `src/Fotos.gs`):
  - En Búsqueda, Punto de venta y la ficha del artículo, el botón verde «📷 Fotos» abre la galería, con «Copiar imagen» para pegarla en WhatsApp y «Abrir en otra pestaña».
  - Quien edita artículos (`articulo_editar`) ve «📷 Sin foto» y puede agregar y borrar fotos, hasta 10 por artículo. La pantalla reduce cada foto a 1600 px en JPG antes de subirla.
  - Subir y borrar los hace la Edge Function con la clave de servicio que Supabase le da (`SUPABASE_SERVICE_ROLE_KEY`); no hay claves en el código.
  - El motor tiene el servicio `FotosApp` (subir, borrar, url) con el mismo esquema de acciones pendientes que `UrlFetchApp`. En las pruebas y en la demo local las fotos quedan en memoria y se sirven en `/fotos/…`.
  - La carpeta se crea una vez por proyecto con `sql/03_fotos.sql`.
- **Banco que recibe:** en pago móvil y transferencia, el cobro pide «Banco que recibe», entre las cuentas de la empresa que reciben ese método en la zona de la tienda (Configuración → Cuentas, «Recibe»).
  - Con una sola cuenta se toma sola; sin cuentas configuradas no se pide. El campo del banco del cliente pasa a llamarse «Banco que envía».
  - Queda en `PAGOS.CUENTA` y el cobro entra al saldo de esa cuenta en Bancos.
- **Redondeo al dólar entero** (parámetro `REDONDEO_ENTERO`, por defecto NO): con SI, el total de cada venta, presupuesto y pedido sube al dólar entero siguiente, cada precio por separado (ej. Precio 1 $ 10,35 → $ 11 y Precio 2 $ 11,90 → $ 12).
  - La diferencia se reparte en % entre los artículos, igual que «Cambiar total». Los precios de la lista no cambian.
  - El pedido muestra «redondeado» en los totales. «Cambiar total» sigue disponible al cobrar.
- **Lote del punto de venta = total del día:** en Bancos → Puntos de venta hay una línea por tienda, día y cuenta que abona, con la suma de todos sus terminales. Los terminales sin cuenta van juntos.
  - Lo esperado usa la comisión de cada terminal sobre lo cobrado en él.
  - El lote de hoy queda «Abierto» mientras la caja de la tienda siga abierta. Al cerrar la caja pasa a «Cerrado · por liquidar».
  - Se liquida una vez con lo que abonó el banco. La liquidación se guarda con `TERMINAL = CUENTA:<id>`; las liquidaciones de antes (por terminal) se suman al lote de su cuenta.
- Pruebas: `test/prueba-e17.js`.

## Entrega 18 — Diferencial cambiario contra la implícita, montos $ / Bs enlazados y fechas con día (solo versión Supabase)

- **Diferencial cambiario de los egresos en Bs.** Cada pago en bolívares (pagos de gastos, abonos a proveedores, retiros de caja a gasto y pagos de préstamos recibidos) se compara con la **tasa implícita del día del pago**: `Bs ÷ implícita − $ registrados`.
  - Positivo (se pagó a una tasa por encima de la implícita): **gasto por diferencial cambiario**. Negativo: **ahorro (ingreso) por diferencial**. Los pagos en $ (efectivo, Zelle, custodia, USDT) no tienen diferencial.
  - No se guardan como gastos aparte: `diferencialEgresos_(desde, hasta, enSede, zonas)` (Operaciones.gs) los calcula de los pagos registrados, así una anulación los quita sola. El de un gasto cae en sus tiendas según su reparto; el de un proveedor, en la zona.
  - El estado financiero muestra dos líneas nuevas (gasto y ahorro por diferencial) y la **utilidad neta** las incluye. También en su CSV.
  - En Cuentas por pagar, la diferencia de cada abono (`datosPago_`, Cxp.gs) ahora es contra la implícita (antes contra la BCV).
- **Monto $, Monto Bs y Tasa enlazados** (`montoTriple`, App.html): en un pago en Bs se escriben dos y el tercero se calcula; la tasa viene con la BCV del día. Muestra al momento si el pago deja gasto o ahorro por diferencial. Está en: nuevo gasto, pago de gasto, pago de préstamo, retiro de caja (a gasto o a proveedor), abono a proveedor y pago de una compra. El retiro de caja a un gasto en Bs ahora guarda la tasa del pago.
- **Pedido:** cada línea muestra el precio del tipo elegido (P1 $ o P2 $) y su Bs = $ × BCV; el total a Precio 1 también en Bs a la BCV. El cobro no cambia (Precio 1 en Bs se sigue cobrando a la tasa USDT).
- **Fechas con día:** Movimientos fiscales se filtran con Desde / Hasta (`fiscalMovimientos` acepta `{desde, hasta}` además del mes); la Caja mayor abre en rango de fechas. Los filtros que siguen siendo por mes (libro 177, gastos fijos, cierre de mes, resumen de cierre) muestran los días que cubren.
- Pruebas: `test/prueba-e18.js` y ajustes en `correr-pruebas.cjs` (diferencial contra la implícita; indicadores del año hasta hoy).

## Entrega 19 — Membrete, pie y logo por tienda; equivalentes en Bs a la BCV y $ a la implícita (solo versión Supabase)

- **Impresión** (`src/Impresion.gs`, tabla `IMPRESION`, pestaña Configuración → Impresión):
  - Por tienda (fila con `DOC` vacío): logo y membrete. El logo (PNG o JPG, hasta 1 MB) va a Supabase Storage, carpeta pública `fotos`, ruta `logos/<tienda>/<n>-<tamaño>.<ext>`; al cambiarlo se borra el anterior. La ruta usa `Repo.siguiente('LOGO')`: no usar la hora, porque el motor repite la operación después de subir el archivo y una ruta distinta en cada repetición la deja en bucle.
  - Por documento (`DOCS_IMPRESION`: NOTA, PRESUPUESTO, ESPERA, POSTVENTA, EDO_CLIENTE, COMPRA, PEDIDO_PROV, PAGO_PROV, EDO_PROV, TRASLADO, CIERRE): membrete propio opcional y pie de página.
  - Sin membrete configurado, el documento sale como siempre (empresa, razón social, RIF y dirección de la tienda). El pie configurado reemplaza el texto de siempre del documento (que aparece ya escrito en Configuración); los avisos automáticos (VISTA PREVIA, apartado hasta…) salen igual.
  - En pantalla: `membreteDoc`, `pieDoc` y `DOCS_IMPRESION` en App.html. Los documentos de zona (pago y estado de cuenta de proveedor) usan la tienda activa si es de la zona, si no la primera de la zona. Los reportes internos no cambian.
  - Llega a todos en los datos iniciales (`impresion`).
- **Equivalentes en finanzas** (`factoresTasa_` en Operaciones.gs): junto al $, «Bs a BCV» ($ × BCV) y «$ a implícita» ($ × BCV ÷ implícita).
  - Estado financiero: resultados y flujo con las tasas del día de cada movimiento (`metricasPeriodo_`, `flujoZonas_` y `diferencialEgresos_` aceptan un factor por fecha); la posición, con las tasas de hoy. También en el CSV.
  - Relación de gastos: cada gasto con las tasas de su fecha (`bsBcv`, `usdImpl`) y sus totales; en pantalla, impresión y CSV.
  - Resumen del cierre de mes: columnas del total en Bs a BCV y $ a implícita (`equiv`).
  - Resumen de cuentas por pagar: lo que se debe hoy, con las tasas de hoy.
- Pruebas: `test/prueba-e19.js`.
