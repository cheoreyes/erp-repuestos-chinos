# Instalación del ERP Repuestos Chinos: versión 2, Fases 1 y 2

La Fase 1 cubre catálogo, inventario y compras:

- **Artículos y proveedores:**
  - un artículo con su código interno (RCH);
  - uno o varios proveedores por artículo, cada uno con su código, color, Costo 1/Costo 2 y Precio 1/Precio 2.
- **Inventario:**
  - existencias por tienda y almacén **TRÁNSITO**;
  - kárdex completo;
  - ajustes, pérdidas y devoluciones.
- **Compras:**
  - descuento e IVA prorrateados en el costo de cada artículo;
  - histórico de costos con alertas;
  - cuentas por pagar.

La Fase 2 agrega las ventas:

- **Punto de venta:** búsqueda con `*`, existencia por tienda y lo apartado; Precio 1 y Precio 2 en cada artículo.
- **Cliente:** buscador por nombre, cédula, RIF o teléfono; consumidor final o cliente nuevo en el momento.
- **Cobro en dos columnas** (divisas a Precio 1, bolívares a Precio 2) con resumen fijo de lo pagado, lo que falta en $ y en Bs, y el vuelto.
- **Pago mixto proporcional**, crédito con límite (deuda en $ a Precio 2), abonos, vuelto o anticipo como saldo a favor.
- **Descuentos:** cada rol tiene un tope (vendedor 5 %, gerente 15 %); por encima, un supervisor escribe su clave en la misma pantalla.
- **Pedidos en espera** que apartan la mercancía hasta el final del día (parámetro `RESERVA_HORAS`) y **presupuestos**.
- Notas, anulación, cuentas por cobrar y ficha del cliente.

Mejoras pedidas antes de publicar:

- El usuario se guarda y se muestra siempre en MAYÚSCULAS (para entrar da igual cómo se escriba).
- El administrador puede aprobar sus propios ajustes; los demás necesitan a otro supervisor.
- Clientes: búsqueda por cédula, RIF o nombre; no se repite una persona registrada con cédula y luego con RIF (V-12345678 = V-12345678-9). Dirección fiscal y correo.
- Crédito del cliente: solo el administrador lo activa o desactiva y fija el monto autorizado (permiso `credito`).
- Solo se vende lo que hay en la tienda seleccionada.
- **Pedir mercancía:** cualquier tienda pide a otra; el almacén de la tienda que la tiene la aprueba (puede enviar menos, explicando por qué) y pasa a TRÁNSITO, o la rechaza.
- Presupuestos grabados con su conversión a venta: cuánto se presupuestó y cuánto se vendió.
- Zelle pide a cuál Zelle fue enviado y el nombre de quien envía. Las cuentas Zelle de la empresa se listan en el parámetro `ZELLE_CUENTAS`.

- **Factura (adelantada de la Fase 4):** en el detalle de una nota pagada o a crédito, **Facturar** muestra la base y el IVA (parámetro `IVA_VENTA_PCT`, 16 %) en Bs a la tasa de la venta; se anotan el número de factura y el de control de la máquina fiscal. Si la nota es de consumidor final, pide el cliente. Pestaña **Facturas** en Notas: libro de ventas por fechas, imprimible. Permiso `facturar`; anular una factura requiere `venta_anular`.
- Al actualizar el código en un libro ya instalado, vuelve a ejecutar **`instalar`**: crea las hojas y parámetros nuevos y agrega los permisos nuevos a los roles sin tocar los datos.

**Fase 3 — Caja y bancos:**
- **Caja** (menú Ventas → Caja, o el botón de la barra superior): cada cajero abre su caja del día contando el fondo por billetes ($ y Bs). Sin caja abierta no se cobra (ventas, abonos ni anticipos); los presupuestos y pedidos en espera no la necesitan.
- **Egresos:** salidas de efectivo con motivo, sin autorización (quedan en la auditoría). El vuelto se entrega en $ o en Bs y no puede ser mayor que el efectivo de la caja.
- **Cierre:** se cuentan los billetes; el sistema compara con lo esperado (fondo + cobros en efectivo − vueltos − egresos − devoluciones). Si hay diferencia, la observación es obligatoria y el cierre aparece en Inicio del gerente o administrador para revisarlo. El cierre se imprime.
- **Anular una venta** cuya caja ya cerró saca el efectivo de la caja abierta de quien anula (devolución).
- **Bancos:** las cuentas y los puntos de venta se cargan en Configuración → Bancos y puntos de venta. Lo cobrado por punto queda en tránsito por lote (terminal y día); en Bancos se anota lo que abonó el banco y la diferencia queda como comisión.
- **Zelle a proveedores:** el administrador los aplica a una factura de compra a crédito del proveedor (Bancos → Zelle a proveedores).
- Permisos nuevos: `caja` (vendedor, almacén, gerente), `caja_supervisar` y `bancos` (gerente), `zelle_aplicar` (solo administrador). Parámetros nuevos: `CAJA_DENOM_USD` y `CAJA_DENOM_BS` (billetes que se cuentan).

**Fase 4 — Postventa y reportes:**
- **Devolución, cambio de pieza y modificación** (botones en el detalle de una nota pagada o a crédito). Lo devuelto se valora a lo que realmente pagó el cliente (la mezcla de Precio 1 y Precio 2 de la nota). Por cada pieza se elige: vuelve al inventario (no aplica), pérdida o garantía con el proveedor (dañada).
- **Dinero:** si la nota es a crédito, primero se rebaja la deuda; el resto va a saldo a favor o se reintegra en efectivo ($ o Bs) desde la caja abierta. En un cambio por una pieza más cara se cobra la diferencia en la caja (o se suma a la deuda, si la nota es a crédito).
- **Modificar** quita o agrega artículos y la nota queda con la firma MODIFICADO. Cada operación genera un documento DV-tienda-número imprimible (nota de crédito interna, sin datos fiscales).
- **Quién:** permiso `devolucion` (gerente y administrador). Un vendedor puede hacerlas si un gerente escribe su usuario y clave en el momento.
- Una nota con devoluciones ya no se anula ni se factura. La reimpresión de una nota lleva la marca REIMPRESIÓN.
- **Garantías** (menú Inventario → Garantías): piezas dañadas por proveedor; se marcan enviadas, repuestas (la pieza entra al inventario), con nota de crédito del proveedor o rechazadas (pérdida). Permiso `garantias` (almacén y gerente).
- **Reportes** (menú Ventas → Reportes, permiso `reportes` del gerente): ventas por día, mes o año con comparación entre tiendas; métodos de pago y salidas de caja; utilidad por artículo, proveedor o vendedor (requiere ver costos); devoluciones, pérdidas y garantías. Se imprimen o se exportan en CSV.

La versión anterior (v0.2.0) quedó guardada en `versiones/v0.2.0`.

El sistema vive en un libro de Google Sheets con su proyecto de Apps Script. El libro anterior "BD RCH Automatizado" **no se modifica**: solo se lee para la migración.

## Actualizar a la versión 3, Entrega 2 (proveedores)

1. Después de publicar, ejecuta **`instalar`** en el editor. Hace esto una sola vez:
   - agrega la **zona** a las tiendas (AV y SJ → Maracay; BQ y BQO → Barquisimeto) y las columnas nuevas de cuentas y proveedores;
   - crea las hojas `CXP_DOCS`, `CXP_ABONOS`, `CXP_APLICA`, `LISTAS_PROV`, `LISTAS_PROV_DET`, `PEDIDOS_PROV` y `PEDIDOS_PROV_DET`;
   - pasa las compras y los pagos ya registrados en el sistema a la cuenta corriente de cada proveedor;
   - da los permisos `listas_proveedor` y `pedido_proveedor` al almacén y a los gerentes.
2. En **Configuración → Cuentas y puntos de venta**, revisa las **cuentas de la empresa** (Banesco J, Bancamiga Jurídica, Zelle, USDT, efectivo…): nombre corto, tipo, moneda y zona. Los pagos a proveedores dicen de qué cuenta salieron.
3. **Importa el histórico** (solo el administrador), una zona a la vez: **Cuentas por pagar → Importar histórico**.
   - En la hoja "Proveedores Maracay" (o "Bqto"), pestaña **DATOS**: *Archivo → Descargar → Valores separados por comas (.csv)*.
   - Sube el archivo y presiona **Analizar**. Nada se guarda todavía.
   - Revisa: a qué proveedor del sistema corresponde cada nombre de la hoja (o si se crea), qué tipos de pago se vuelven cuentas y las filas para revisar.
   - Si ya registraste compras en el sistema que también están en la hoja, usa **Importar hasta** con la fecha anterior a la primera compra del sistema para no contarlas dos veces. Las facturas con el mismo número ya registradas se saltan solas.
   - Presiona **Importar**. Si algo salió mal, **Deshacer la importación** borra solo lo importado y puedes repetirla.
4. Cada usuario cierra sesión y vuelve a entrar.

**Cómo se lleva la cuenta con el proveedor desde la versión 3:**
- Cada compra registrada (con su descuento e IVA repartidos en el costo) es un cargo en la cuenta del proveedor **por zona**. Ya no se carga a mano.
- Un pago se registra en **Cuentas por pagar → Registrar pago**: proveedor, cuenta de origen, monto y, si es en Bs, la tasa acordada. El sistema muestra cómo lo reparte, de la factura más antigua a la más nueva; con **Repartir a mano** se cambia. Lo que sobra queda a favor y se aplica solo a la próxima compra.
- En Bs, el abono es Bs ÷ tasa acordada; la diferencia contra la BCV queda como diferencial cambiario.
- Notas de crédito, descuentos, notas de débito y ajustes: botón **Nota de crédito / débito**.
- **Movimientos** es el reporte de siempre, con el semáforo y el tilde de conciliado. **Conciliación mensual** y el **estado de cuenta** se imprimen en carta.
- Una compra con pagos al proveedor no se anula: primero se anulan esos pagos.

## Actualizar a la versión 3, Entrega 3 (gastos y préstamos)

1. Después de publicar, ejecuta **`instalar`** en el editor. Hace esto una sola vez:
   - crea las hojas `GASTO_CUENTAS`, `GASTOS`, `GASTOS_REPARTO`, `GASTOS_PAGOS`, `GASTOS_FIJOS`, `PRESTAMOS` y `PRESTAMOS_MOVS`, y la columna `PCT_GASTOS` de las tiendas;
   - carga un catálogo inicial de categorías y cuentas de gasto, cada una con su naturaleza;
   - pone el % de gastos de cada tienda: Aviadores 70 %, San Jacinto 30 %, Barquisimeto Este 70 %, Barquisimeto Oeste 30 %;
   - da el permiso `gastos` a los gerentes. Los gastos personales, el catálogo y los préstamos quedan para el administrador.
2. En **Configuración → Tiendas**, revisa el **% de gastos** de cada tienda si el reparto no es 70/30.
3. **Importa el histórico de gastos** (solo el administrador), una zona a la vez: **Gastos → Importar histórico**.
   - En la hoja «Gestión de Gastos Mcy» (o «Bqto»), pestaña **DATOS**: *Archivo → Descargar → Valores separados por comas (.csv)*.
   - Elige la zona, sube el archivo y presiona **Analizar**. Nada se guarda todavía.
   - Revisa las cuentas de gasto nuevas (y su naturaleza), las cuentas de pago que se crean y las filas para revisar.
   - Presiona **Importar**. **Deshacer la importación** borra solo lo importado.
   - Después, en **Categorías y cuentas**, corrige la naturaleza de las cuentas importadas que lo necesiten.
4. Registra los **préstamos** vigentes en **Préstamos → Registrar préstamo**, con su fecha original: el sistema calcula los intereses causados desde esa fecha.
5. Cada usuario cierra sesión y vuelve a entrar.

**Cómo se llevan los gastos desde la versión 3:**
- **Gastos → Registrar gasto**: zona, cuenta de gasto, monto en $ o Bs y reparto entre las tiendas (por defecto el % de cada tienda; se cambia en cada gasto o se asigna a una sola). Si ya se pagó, se indica la cuenta de la empresa; si no, queda **por pagar** con su vencimiento.
- Un egreso de **caja** pide su cuenta de gasto y queda también en Gastos (se anula desde la caja). «No es un gasto» sirve para entregas de efectivo.
- **Gastos fijos** (alquiler, condominio, internet…): se generan los del mes en **Por pagar**.
- **Conciliación**: los pagos por cuenta de la empresa, con tilde como en proveedores.
- **Indicadores**: gasto por mes y naturaleza, % sobre la venta neta, por categoría y por tienda. Los gastos personales y los retiros de socios no son gasto de la tienda: se ven aparte.
- **Préstamos**: recibidos o dados, con interés mensual sobre el saldo o cuota fija. Un pago va primero a intereses y luego a capital; los intereses pagados quedan como gasto financiero.
- **Resumen por pagar**: proveedores, préstamos, cuentas entre tiendas y gastos por pagar, por antigüedad. Se imprime en carta.

## Arranque 2027 con la información vigente (versión 3.6)

No crea hojas nuevas: no hace falta ejecutar `instalar`. Al publicar, Google pide **autorizar de nuevo** el acceso a Drive, que se usa para guardar la copia del libro antes de vaciarlo.

**Dónde está:** **Configuración → Arranque 2027**, solo para el administrador.

### Antes del 31/12

1. Descarga las plantillas desde esa pestaña (botón «Descargar plantilla»).
2. Llénalas en Excel y guárdalas como CSV.
3. Haz pruebas de carga en la demo o en una copia del libro.

### El 31/12, al cierre

1. **Vaciar los movimientos de prueba.**
   - Pulsa «Ver qué se borra» y luego escribe **VACIAR**.
   - Antes de borrar se guarda una **copia completa del libro** en tu Drive.
   - Se borran ventas, cobros, cajas, compras, cuentas por pagar, traslados, ajustes, gastos, préstamos, deliveries y el kárdex. La existencia queda en 0 y los correlativos vuelven a empezar (NE-AV-000001).
   - Se conservan usuarios, roles, tiendas, parámetros, tasas, proveedores, cuentas y métodos de pago.
   - Si marcas las casillas, también se borran los artículos y los clientes.
2. **Artículos.**
   - Un código de proveedor que ya existe actualiza su costo, sus precios y su descripción.
   - Si el precio va vacío, se calcula el sugerido del proveedor.
3. **Existencia contada.**
   - La cantidad reemplaza la existencia de esa tienda.
   - Queda en el kárdex como SALDO_INICIAL.
   - Se puede volver a cargar para corregir.
4. **Clientes.** Si la cédula o el RIF ya existe, se actualizan sus datos.
5. **Deudas de clientes**, una fila por nota o factura pendiente.
   - Se cobran como cualquier nota a crédito.
   - No cuentan como venta de 2027.
6. **Deudas con proveedores**, una fila por factura o nota pendiente, por zona.
7. **Saldos de bancos.** Se cargan en Configuración → Cuentas y puntos de venta (saldo inicial y día).

### Cómo funciona cada carga

- Cada archivo se **analiza** primero y muestra sus errores y avisos.
- Los **errores** impiden cargar: por ejemplo, un proveedor inexistente, una tienda desconocida, una fecha imposible o un número repetido.
- Los **avisos** no impiden cargar: por ejemplo, una cédula sin RIF completo, un documento ya vencido o un precio por debajo del costo.
- Nada se guarda hasta pulsar «Cargar».

### Formato de los archivos

- Fechas: dd/mm/aaaa.
- Montos: 12,50.
- Las columnas pueden ir en cualquier orden. Usa los nombres de la plantilla.

## Versión 3.7, Entrega 6 (compras desde Excel, PDF o foto)

**Después de publicar, un paso obligatorio (una sola vez):** las fotos y los PDF se leen con el lector gratuito de Google (Drive y Documentos), que es un permiso nuevo.
1. En el editor de Apps Script, elige la función **`autorizarLectura`** (archivo `ComprasArchivo.gs`) y pulsa **Ejecutar**.
2. Acepta los permisos (si aparece «Google no verificó esta app»: Configuración avanzada → Ir a … → **Continuar**).
3. En el registro debe salir «Lector de facturas listo».

Las columnas y la hoja nuevas (`EQUIV_PROV`) se crean solas; no hace falta ejecutar `instalar`. Excel, CSV y texto pegado funcionan aunque no se haya hecho el paso anterior.

**Cómo se usa:** Compras → Registrar compra → elige el proveedor → **Cargar factura**. Sube el Excel (.xlsx), CSV, PDF o la foto de la factura o nota, o pega las líneas copiadas.
- **Lectura.** El Excel se lee en el navegador; el PDF y la foto, con el lector de Google (el documento temporal se borra enseguida). Si las columnas no salen bien, en «Columnas y texto leído» se indica qué columna es cada dato o se corrige el texto, y se pulsa «Leer de nuevo». El formato queda recordado por proveedor.
- **Cada línea se empareja con el artículo:**
  - **Por código** (Jiamei/KEN y los que traen número de parte).
  - **Recordado:** Kuang no usa código pero escribe siempre igual la descripción; esa descripción hace de código, como en el sistema anterior. Juangao (Chinautos 2000) trae su propio código de artículo, que no es el de la lista que pasó, y ese código es el que se recuerda. En los dos casos, la primera vez se elige el artículo y desde la siguiente nota se reconoce solo. Si una misma descripción sirve para varios vehículos, el modelo decide cuál.
  - **Sugerido (amarillo):** el artículo más parecido por descripción y aplicación, para confirmarlo o cambiarlo.
  - **Por resolver (rojo):** se elige de la lista de parecidos, se **busca** en todo el catálogo (si es de otro proveedor, se le agrega este proveedor) o se **crea** el artículo ahí mismo.
- **Avisos:** precio que varía 5 % o más contra la última compra (o contra el Costo 1 con el descuento e IVA de la compra); código conocido con otra descripción; cantidades distintas a las del pedido y lo pedido que no vino; y si la suma de las líneas no da el total del documento.
- **Pasar a la compra:** las líneas entran a la compra (reemplazan o se suman a las que ya había, por ejemplo las del pedido). Descuentos, IVA, condición y precios sugeridos se manejan como siempre.
- El % de variación se cambia en la hoja CONFIG con la clave `VARIACION_COSTO_COMPRA` (por defecto 5).

## Versión 3.7, Entrega 9 (pedidos: Excel, recepción y efectividad)

No hace falta ejecutar `instalar`: las columnas nuevas de pedidos se crean solas.

- **Excel y CSV del pedido.** En el detalle del pedido, los botones **Excel** y **CSV** descargan el código del proveedor, la descripción, la cantidad, el costo y el importe, con el total. El Excel se arma en el navegador, sin conexión a otra aplicación.
- **Recepción.** «Registrar la compra (llegó la mercancía)» abre la compra con lo pendiente del pedido. Ahí se corrige lo que llegó y se agregan las piezas que vinieron sin pedirse. Con **Cargar factura** se sube la nota del proveedor y se compara con lo pedido (Entrega 6).
- **Lo negado.** Si el pedido está enviado o recibido en parte y le falta algo:
  - **Pasar faltantes a otro pedido:** crea un pedido en borrador al mismo proveedor o a otro. Con otro proveedor se usa su artículo equivalente (mismo código RCH) con su código y costo; lo que no tenga equivalente pasa con la descripción y la referencia del proveedor original.
  - **Cerrar faltantes:** lo que no llegó queda como negado y el pedido se cierra (pide el motivo).
  - En los dos casos el pedido queda **«Cerrado con faltantes»**, con la columna Negado y el pedido al que pasó.
- **Efectividad.** Cada pedido recibido o cerrado muestra el % de unidades despachadas sobre las pedidas, el % de artículos que llegaron completos y lo que llegó sin pedirse. En **Reportes → Efectividad de pedidos** se ve por proveedor, por mes y pedido por pedido.

## Versión 3.7, Entrega 8 (usuarios y roles)

**No hace falta ejecutar `instalar`.** Los roles se actualizan solos la primera vez que alguien entra después de publicar.

**Importante, antes o justo después de publicar:** el **Vendedor ya no cobra** (solo «Enviar a caja») y el **Almacenista ya no vende ni cobra**. A quien deba seguir cobrando, márcale también el rol **Asistente** en Configuración → Usuarios → Editar.

**Qué cambia:**
- **Varios roles por usuario.** En Configuración → Usuarios, los roles son casillas. Si marcas varios (por ejemplo Vendedor + Asistente), se suman sus permisos. El tope de descuento es el más alto de sus roles.
- **Roles:**
  - **Maestro** (antes «Dueño / Administrador»): tiene todo, incluida la configuración.
  - **Administración** (nuevo): contabilidad de todas las tiendas (cuentas por pagar, gastos, préstamos, bancos, conciliación, cierre de mes y reportes). Carga las tasas y abre o cierra la caja, pero no vende ni cobra ni toca la configuración.
  - **Auditor** (nuevo): ve todo, pero no puede registrar, modificar ni anular nada. Arriba aparece «Solo lectura». No se combina con otros roles.
  - **Almacenista** (antes «Almacén»): compras, traslados, ajustes, garantías y pedidos, sin vender ni cobrar.
  - **Vendedor**: arma la nota y la envía a caja. Ya no cobra ni registra abonos.
  - **Asistente** y **Gerente**: sin cambios.

## Versión 3.7, Entrega 7 (ventas perdidas y WhatsApp)

**Después de publicar, un paso obligatorio:** el envío del PDF usa Google Drive, que es un permiso nuevo.
1. Abre el editor de Apps Script.
2. Elige la función `autorizarWhatsapp` y pulsa **Ejecutar**.
3. Acepta los permisos.

Hasta que lo hagas, el sistema puede pedir autorización al abrirlo. No hace falta ejecutar `instalar`: las hojas y columnas nuevas se crean solas.

**Qué cambia:**
- **Ventas perdidas.**
  - En el punto de venta, el botón «No está en el catálogo» anota un repuesto que no existe en el sistema: descripción, vehículo y código o número de parte.
  - El reporte de ventas perdidas muestra, por cada tienda, las veces que se pidió y la última fecha. Los repuestos no registrados se agrupan por referencia, o por descripción y vehículo.
- **WhatsApp.** La vista previa de estos documentos tiene el botón **WhatsApp**:
  - notas, facturas, presupuestos y pedidos en espera;
  - devoluciones y cambios;
  - estado de cuenta del cliente (botón nuevo en Cuentas por cobrar);
  - pedidos a proveedor;
  - estado de cuenta del proveedor;
  - comprobante de pago a proveedor (botón «Comprobante» en el detalle del pago).
- **Dos formas de enviar:**
  - **Enviar con enlace PDF:** abre el chat con el mensaje listo y un enlace al PDF. El PDF queda en la carpeta «RCH Documentos WhatsApp» de tu Drive y va a la papelera a los 30 días (Configuración: `DOCS_WA_DIAS`).
  - **Copiar imagen:** copia el documento como imagen para pegarlo en el chat. Si el navegador no deja copiar, la imagen se descarga.
- **Teléfono.** Si el cliente o el proveedor no tiene teléfono, se pide y se ofrece guardarlo en su ficha. Los proveedores tienen ahora el campo «Teléfono de WhatsApp» en Configuración → Proveedores.

## Versión 3.7, Entrega 5 (precio sugerido en productos nuevos)

**No hace falta ejecutar `instalar`.**

**Qué cambia:**
- **Nuevo artículo:** ahora también se pueden escribir el Precio 1 y el Precio 2.
  - Si escribes el Costo 1, al guardar aparece, lado a lado, el Costo 1 con el Precio 1 sugerido y el Costo 2 con el Precio 2 sugerido, junto a los precios que escribiste. Los que quedan bajo el sugerido salen en rojo.
  - Tres botones: «Usar los sugeridos», «Dejar los míos» o «Volver a editar».
- **Cambiar el costo a mano** (Editar el ítem de un artículo o agregarle un proveedor): al guardar se ofrece lo mismo con el costo nuevo, frente a los precios actuales.
- **El Costo 2 se sigue calculando** con el implícito del proveedor. Los sugeridos usan las condiciones de cada proveedor (reposición, márgenes e IVA de venta).
- **Compras:** ya ofrecían el sugerido y siguen igual.

## Versión 3.7, Entrega 4 (conciliación bancaria y de puntos de venta)

**No hace falta ejecutar `instalar`.** Las hojas `CONCILIACIONES` y `CONCILIACION_SALDOS`, y las columnas nuevas de `PUNTOS_VENTA` (COMISION_PCT) y `LIQUIDACIONES` (GASTO_ID), se crean solas la primera vez que se usan. Si ejecutas `instalar`, también se agregan dos parámetros:
- `PDV_TOLERANCIA_PCT` (0,1): diferencia aceptada entre el abono y lo esperado.
- `PDV_DIAS_AVISO` (2): días hábiles sin liquidar antes de avisar.

Sin `instalar`, el sistema usa esos mismos valores.

**Qué cambia:**
- **Bancos → Conciliación (nueva pestaña):**
  - Se elige la cuenta y el mes, o un rango de fechas. Salen todos sus movimientos: cobros, lotes de punto, pagos sin notificar, traslados, efectivo desde la caja, pagos a proveedores, gastos y préstamos. Los pendientes de meses anteriores aparecen marcados «de antes».
  - Cada movimiento se tilda cuando aparece en el estado de cuenta. Hay un buscador por monto, referencia o documento, y un botón para tildar todos los pendientes de la lista.
  - Arriba: saldo del sistema, saldo conciliado (solo lo tildado), saldo del estado de cuenta (se escribe y se guarda) y la diferencia.
  - Los pagos a proveedores, los gastos y los préstamos comparten el tilde con sus propias pantallas.
  - **Un movimiento tildado no se puede anular** hasta quitarle el tilde. Quitarlo pide un motivo, que queda en la auditoría.
  - Tilda solo quien tiene el permiso nuevo **«conciliar»**. Hoy lo tiene el administrador; se puede dar a otros roles en Roles. Quien solo tiene el permiso Bancos la ve sin poder tildar.
- **Bancos → Puntos de venta:**
  - Los lotes ahora están **pendientes**, **liquidados** o **con diferencia**, y los pendientes salen primero.
  - Por cada lote se ve lo cobrado, lo esperado con la comisión del punto, lo liquidado, la comisión y la diferencia.
  - Un lote queda «con diferencia» si el banco abona distinto de lo esperado o si entran cobros después de liquidarlo.
- **Comisión de cada punto:** en Configuración → Bancos y puntos de venta, campo «Comisión %».
- **La comisión del banco pasa sola a gasto:** al liquidar un lote se registra como gasto de la tienda en la cuenta COMISION PDV, ya pagado.
  - No vuelve a restar en el banco, porque el banco ya abonó el neto.
  - Si se anula la liquidación, se anula el gasto.
  - Las liquidaciones anteriores a esta versión no se tocan.
- **Inicio de Administración:** avisa en rojo los lotes con más de 2 días hábiles sin liquidar.

## Versión 3.7, Entrega 3 (pagos de clientes sin notificar)

**Después de publicar, ejecuta `instalar` en el editor de Apps Script.** Crea las hojas `PAGOS_SN` y `PAGOS_SN_USOS`, los métodos «Pago sin notificar Bs» y «Pago sin notificar $», y dos parámetros:
- `PSN_TOLERANCIA_PCT` (2): diferencia máxima que se puede «cuadrar».
- `PSN_DIAS_AVISO` (3): días sin cruzar antes de avisar en el inicio.

**Qué cambia:**
- **Nuevo menú «Pagos sin notificar»** (Ventas):
  - Quien tiene el permiso **Bancos** (administrador y gerentes) registra el pago: fecha, cuenta de la empresa que lo recibió, monto (Bs o $), banco o titular que envía y referencia.
  - Los Bs se pasan a $ con la **BCV del día del pago**.
  - No se puede registrar dos veces la misma referencia en la misma cuenta, ni una referencia que ya se cobró en una nota.
  - El pago **suma en la cuenta** desde el día en que se registra (Bancos → movimientos).
  - Lo que queda de un pago se puede pasar a **saldo a favor** de un cliente. Un pago que no se ha usado se puede anular.
- **Al cobrar o abonar**, botón **«Pago sin notificar»**:
  - Se valida con la cuenta que recibió, el banco que envía y la referencia (bastan las últimas 4 cifras). Si el pago ya se usó o se anuló, el sistema lo dice.
  - El pago **no pasa por la caja**: el dinero ya está en el banco.
  - Si sobra, queda pendiente para otra nota. Si falta, se completa con otro pago o queda a crédito.
  - Un abono pagado solo con pagos sin notificar no necesita la caja abierta.
- **Cuadrar con lo recibido:**
  - Si la diferencia es pequeña (hasta el 2 % de la nota), se puede cerrar la nota con lo que llegó al banco.
  - La diferencia queda registrada en la nota y ajusta su total y su utilidad.
- **Anular una venta** cobrada con un pago sin notificar devuelve ese pago a pendientes.
- **Inicio:** quien puede cruzar ve cuántos pagos hay pendientes. En rojo, los que llevan más de 3 días.

**También en esta publicación:**
- **Vender sin existencia (configurable):** en Configuración, el parámetro `PERMITIR_STOCK_NEGATIVO`.
  - `SI`: el punto de venta deja agregar y cobrar artículos sin existencia, y la existencia queda en negativo.
  - `NO` (por defecto): solo se vende lo que hay en la tienda.
  - Se cambia en cualquier momento, sin volver a publicar.
- **Corrección:** el botón «Abonar» de Cuentas por cobrar abría la ventana de pago a proveedores. Ahora abre el abono del cliente.

## Versión 3.7, Entrega 2 (cobro, precios y documentos)

No necesita `instalar`: va en la misma publicación que la Entrega 1.

**Qué cambia:**
- **Cobro:**
  - Dos botones grandes, **Precio 1** y **Precio 2**, con el total de cada uno. Sale marcado el precio por defecto de Configuración.
  - El texto que explica las tasas (USDT, implícita, BCV) y las tasas del encabezado solo los ve el administrador.
- **Ctrl+C sobre un producto** (en Búsqueda y en el punto de venta):
  - El producto se marca al pasar el mouse sobre él. Si hay texto seleccionado, Ctrl+C copia el texto como siempre.
  - Sale un cuadro para elegir **1 · Precio 1** o **2 · Precio 2** (con el mouse o con las teclas 1 y 2).
  - Copia la descripción, el precio y la disponibilidad. Si no hay en la tienda, dice qué tiendas lo tienen. El Precio 2 incluye su monto en bolívares.
- **Nota de venta impresa:**
  - Ya no dice «Nota de entrega»: el título es el número de control (NE-AV-000123).
  - El pie es: «NO SE ACEPTAN DEVOLUCIONES DESPUÉS DE 48 HORAS EN PIEZAS ELÉCTRICAS. LA PÉRDIDA DE ESTE RECIBO ANULA LA GARANTÍA.»
- **Precio en bolívares en el pedido:** cada artículo tiene, junto al «P1 $», un campo «Bs» con su Precio 2 en bolívares a tasa BCV. Al escribir ahí el precio en Bs, el sistema calcula el Precio 1 equivalente con la tasa implícita. Como siempre, bajar el precio pide la clave de un supervisor y subirlo no. Lo que se escribe pasa a la nota, la factura, el presupuesto y el pedido en espera.
- **Presupuesto impreso:** muestra la base imponible, el IVA (el % de `IVA_VENTA_PCT`) y el total. El precio ya incluye el IVA, así que el total no cambia.

## Actualizar a la versión 3.7, Entrega 1 (Asistente: tasas, caja y cobros)

1. Después de publicar, ejecuta **`instalar`** en el editor. Agrega:
   - el rol **Asistente administrativo** (`ASISTENTE`): punto de venta, caja, tasas, cuentas por cobrar, clientes y delivery, sin costos ni ventas de otros días;
   - columnas: `CAJAS` → datos de la apertura (`CAJA_ANTERIOR_ID`, `APERTURA_ESPERADO_*`, `APERTURA_DIF_*`, `APERTURA_OBS`, `AUTORIZO_APERTURA`) y `AUTORIZO_CIERRE`; `NOTAS` → `ENVIADA_CAJA`.
2. En **Configuración → Usuarios** asigna el rol Asistente a quien cobra en cada tienda.
3. Cuando cada tienda ya tenga su Asistente, en **Configuración → Roles** quita el permiso **caja** al rol Vendedor. Desde ese momento el vendedor ve el botón **«Enviar a caja»** en lugar de «Cobrar». No se quita solo, para que ninguna tienda se quede sin poder cobrar.

**Qué cambia:**
- **Tasas obligatorias:** sin las tasas del día (las de `TASAS_OBLIGATORIAS`) no se abre la caja ni se vende. La pantalla de Caja avisa cuáles faltan y abre la carga.
- **Apertura contra el cierre anterior:**
  - La pantalla muestra lo contado en el cierre anterior y lo que debe haber al abrir.
  - Se cuenta el efectivo: si coincide, abre.
  - Si no coincide: observación obligatoria y la clave de un gerente o de administración. La diferencia queda en la caja nueva y en la auditoría.
- **Retiros después del cierre:** si se sacó efectivo después de cerrar (traslado a caja mayor, pago a un proveedor o un gasto), se registra antes de abrir. Queda en la caja cerrada sin cambiar su cuadre, y baja lo que debe haber al abrir.
- **Caja de un día anterior abierta:** no se vende hasta cerrarla. El Asistente la cierra con su conteo y la clave de un gerente o de administración. Queda quién autorizó.
- **Vendedor de la nota:**
  - Al cobrar una nota que armó un vendedor, la venta queda a su nombre.
  - Si la arma quien cobra, elige al vendedor en la lista de su tienda.
- **Enviar a caja:**
  - El vendedor sin permiso de caja arma la nota y la envía a la caja. Queda apartada como pedido en espera.
  - En «Pedidos en espera» sale primero, marcada «Por cobrar en caja», con el botón «Cobrar».
  - El inicio del Asistente avisa cuántas hay.
- **Inicio del Asistente:** ventas del día de su tienda, cuentas por cobrar y lo cobrado hoy por método y punto de venta, con el banco de cada punto.

## Actualizar a la versión 3.5, Entrega 3 (bancos y delivery)

1. Después de publicar, ejecuta **`instalar`** en el editor. Agrega:
   - columnas: `CUENTAS_BANCO` → `RECIBE`, `SALDO_INICIAL` y `FECHA_SALDO`;
   - hojas: `TRASLADOS_CUENTA`, `MOTORIZADOS`, `DELIVERIES` y `PAGOS_MOTORIZADO`;
   - permisos: **delivery** (registrar deliveries) para vendedores, almacén y gerentes, y **delivery_pagar** (motorizados y su pago) para gerentes. El administrador los tiene todos.
2. En **Configuración → Bancos y puntos de venta**, en cada cuenta:
   - marca qué **cobros de clientes recibe** en su zona (Zelle, USDT, Pago móvil, Transferencia). Si hay varias cuentas Zelle, el cobro va a la que coincide con la cuenta escrita al cobrar;
   - carga el **saldo inicial** y el **día** de ese saldo (el que muestra el banco al inicio de ese día). Desde ese día se calcula el saldo.
3. En **Delivery → Motorizados** registra cada motorizado: nombre, cédula, teléfono, pago móvil y zona.

**Qué cambia:**
- **Bancos → Saldos por cuenta**: el saldo de cada cuenta = saldo inicial + entradas − salidas. Entradas: cobros que recibe, lotes de punto de venta conciliados, efectivo trasladado desde la caja, traslados y préstamos recibidos o cobrados. Salidas: pagos a proveedores, gastos, delivery, préstamos y traslados. «Movimientos» muestra cada movimiento con el saldo corrido, entre dos fechas, y se imprime.
- **Traslados entre cuentas**, en $ o Bs o cambiando de moneda (ej. Zelle $ → Banesco Bs): se anota lo que sale y lo que entra; el sistema calcula la tasa del cambio y la ganancia o pérdida contra la BCV. Se pueden anular.
- **Delivery con motorizados**: en el cobro se elige el motorizado y si se le **paga ahora** (caja o cuenta, como antes) o se le **acumula** para pagarle después.
- **Delivery sin venta**: traslado entre tiendas, buscar mercancía a un proveedor, diligencias o la entrega de una nota ya cobrada.
- **Pagar al motorizado**: se ve todo lo que se le debe con su fecha y se le paga todo, hasta un día o los que se marquen, desde la caja o una cuenta (sale su pago móvil para copiarlo). Queda un gasto por tienda: el de la tienda es gasto de delivery; el cobrado al cliente va por cuenta del cliente. Si se anula el pago, los deliveries vuelven a «por pagar».
- **Reporte semanal** (lunes a domingo): deliveries por motorizado y por tienda, lo que pagó la tienda, lo cobrado a clientes, lo pagado directo al motorizado, lo pagado y lo pendiente. Se imprime.

## Actualizar a la versión 3.5, Entrega 2 (compras y proveedores)

1. Después de publicar, ejecuta **`instalar`** en el editor. Agrega:
   - columnas: `PROVEEDORES` → `DOC_COMPRA` y `DESCUENTO_COMPRAS_2`; `COMPRAS` → `TIPO_DOC`, `DESC_VALOR_2`, `DESCUENTO_2`, `AJUSTE` y `AJUSTE_OBS`; `COMPRAS_DET` → `AJUSTE`;
   - la cuenta **BINANCE USDT** (tipo Cripto, en $, todas las zonas) si todavía no hay ninguna cuenta Cripto.
2. En **Configuración → Proveedores**, edita cada proveedor y elige **Entrega habitualmente**: *Nota (sin IVA)* (por ejemplo Jiamei, Kuang, Juanbao) o *Factura* (por ejemplo Shell). Si da dos descuentos, carga el **segundo descuento**.

**Qué cambia:**
- **Nota o factura**: al registrar la compra se elige el documento; se propone el habitual del proveedor. La nota no lleva IVA (solo la base); la factura lleva el IVA indicado.
- **Dos descuentos en cascada**: el segundo se aplica sobre lo que queda después del primero (10 % y 5 % = 14,5 %). Los dos se reparten en el costo de cada artículo.
- **Ajuste de compra**: un monto en $ (+ o −), con su motivo (flete, redondeo, diferencia con la factura). Cambia lo que se le debe al proveedor y se reparte en el costo de los artículos según su importe.
- **Precios de venta al procesar la compra**: la tabla muestra el costo nuevo, el precio actual, el sugerido según las condiciones del proveedor y el precio nuevo. Se marca cuáles se actualizan (o «Usar los sugeridos en todos») y se puede escribir otro precio. Los cambios quedan en el historial de precios con el número de la compra. Solo para quien tiene «Modifica productos».
- **Pagos y anticipos con fecha de hoy**: antes del mediodía se rechazaban como «fecha futura»; ya no. Un anticipo a un proveedor sin deuda queda a favor y se aplica solo a la siguiente nota o factura a crédito.
- **Binance**: el tipo de cuenta Cripto se llama «Cripto (USDT / Binance)» y la cuenta BINANCE USDT aparece en «Cuenta de origen» al pagar a proveedores.

## Actualizar a la versión 3.5 (ventas y caja)

1. Después de publicar, ejecuta **`instalar`** en el editor. Agrega:
   - columnas: `TASAS` → `TASA_EURO` y `TASA_USDT`; `CAJA_MOV` → `DESTINO`, `PROVEEDOR`, `ABONO_ID`, `CUENTA_ID`, `CUENTA` y `BILLETES`; `CLIENTES` → `ELIMINADO`;
   - parámetros: `PRECIO_DEFECTO` (P2), `IMPLICITA_PCT` (0) y `TASAS_OBLIGATORIAS` (BCV,EURO,USDT).
2. En **Configuración → Parámetros** revisa:
   - **PRECIO_DEFECTO**: `P2` (bolívares a tasa BCV, el pedido), `P1` (divisas) o `AUTO` (lo decide el primer pago, como antes).
   - **IMPLICITA_PCT**: el % sobre la BCV para la tasa implícita (ej. 12 → implícita = BCV × 1,12). Con 0 se sigue escribiendo a mano.
   - **TASAS_OBLIGATORIAS**: las que se deben cargar cada día antes de abrir la caja.
3. En **Configuración → Cuentas y puntos de venta** crea la **caja mayor** de cada zona: una cuenta tipo **Efectivo** por moneda (ej. «CAJA MAYOR MCY $» y «CAJA MAYOR MCY Bs», zona Maracay).
4. Si una tienda quedó con varias cajas abiertas (de antes, una por cajero), se usa la más antigua; cierra las demás desde **Caja → Cajas abiertas (todas)**.

**Qué cambia:**
- **Caja única por tienda y día**: la abre el primero que llega con el fondo; todos los usuarios de la tienda cobran en ella (cada cobro guarda quién lo hizo) y la cierra cualquiera de la tienda contando el efectivo. Queda quién la abrió y quién la cerró.
- **Retiros de la caja** (botón «Retiro o egreso»): pagar un **gasto**, pagar a un **proveedor** (se abona a su cuenta de la zona, de la factura más vieja a la más nueva), **trasladar a la caja mayor** u otro egreso. Se cuentan los billetes que salen y el monto se calcula solo. Al anular el retiro se anula el gasto o el pago.
- **Tasas del día**: BCV, Euro y USDT (Binance) en una sola pantalla. Al entrar, quien carga tasas debe hacerlo si faltan las obligatorias; sin ellas no se abre la caja. La **implícita** la ve solo el administrador (en el inicio) y se calcula con el %.
- **Precio**: el cobro empieza con el precio por defecto (Precio 2). Con la casilla de divisas (Precio 1) los bolívares se cobran a la **tasa USDT** del día.
- **Cobro en $ o Bs**: cada pago tiene dos campos, el monto en su moneda y su equivalente en la otra; se escribe en el que se prefiera. También en abonos, anticipos, devoluciones y pagos a proveedores en bolívares.
- **Impresión**: notas, presupuestos, esperas, devoluciones y cambios muestran solo la descripción y el precio en $ y en Bs (sin códigos, proveedor ni aplicación).
- **Vista previa** de la nota antes de cobrar y **atajos**: F2 buscar · F4 cliente · F6 espera · F7 presupuesto · F8 vista previa · F9 cobrar · Ctrl+Enter registrar · Esc volver.
- **Clientes**: se pueden **inactivar** (no aparecen al vender) y **eliminar** si no tienen ningún movimiento. Si el documento tiene menos de 9 dígitos sale un aviso; para **facturar** se exige el RIF completo.
- **Vehículo**: lista desplegable con los vehículos ya usados en notas y aplicaciones; se puede escribir uno nuevo.
- **Vendedor o cajero**: en el inicio ve solo las ventas de hoy de su tienda y lo cobrado por método y punto de venta; en Notas, solo las ventas de hoy. Los pedidos en espera y presupuestos se comparten en la tienda.
- **Permisos al momento**: al cambiar un rol o un usuario (por ejemplo, «ver nombre del proveedor») se aplica en menos de un minuto, sin volver a entrar.
- Las ventanas ya no se cierran al hacer clic fuera de ellas (se cierran con la ×, Cancelar o Esc).

## Actualizar a la versión 3.4 (anticipos, saldo a favor por tienda, delivery, productos y cajas)

1. Después de publicar, ejecuta **`instalar`** en el editor. Agrega las columnas nuevas:
   - `USUARIOS`: `CREA_PRODUCTOS` y `MODIFICA_PRODUCTOS`;
   - `MOV_SALDO_FAVOR`: `SEDE` y `AUTORIZO`;
   - `NOTAS`: `DELIVERY_PAGA`, `DELIVERY_USD`, `DELIVERY_ORIGEN`, `DELIVERY_CUENTA`, `DELIVERY_GASTO_ID` y `AUTORIZO_FAVOR`;
   - `CAJAS`: `CERRADA_POR`.
2. En **Configuración → Usuarios**, ajusta a quien corresponda **Crea productos** y **Modifica productos** (Sí / No / Según el rol).
3. Cada usuario cierra sesión y vuelve a entrar (los permisos de productos se leen al entrar).

**Qué cambia:**
- **Anticipo**: la observación es obligatoria y lo aprueba un administrador o gerente con su usuario y clave en la misma pantalla. Si quien lo registra es administrador o gerente, se aprueba solo. Queda quién lo aprobó.
- **Saldo a favor por tienda**: el saldo es de la tienda que lo generó (anticipo, vuelto, devolución). Se usa libre en esa tienda; para usar el de otra tienda el sistema pide la clave de un administrador o gerente y descuenta de la tienda dueña. La ficha del cliente muestra el saldo por tienda. Los saldos viejos se asignan por el número del documento (AN-AV-…, NE-SJ-…); lo que no se puede ubicar queda «sin tienda» y se usa en cualquiera. Al anular una nota, el saldo usado vuelve a la tienda de donde salió.
- **Delivery** (en el cobro, sección «Delivery»):
  - **Lo paga la tienda**: queda como gasto operativo `DELIVERY · DELIVERY PAGADO POR LA TIENDA` de la tienda, pagado desde la caja (egreso en efectivo) o desde una cuenta de la empresa.
  - **Lo paga el cliente, cobrado con la nota**: se suma al cobro y sale en la nota como línea aparte, pero no cuenta como venta ni utilidad. El pago al motorizado sale de la caja o de la cuenta elegida y queda en `DELIVERY · DELIVERY COBRADO AL CLIENTE` con naturaleza **Por cuenta de clientes** (no es gasto de la tienda).
  - **El cliente paga directo al motorizado**: solo queda como dato impreso en la nota; no toca caja ni bancos.
  - Al anular una nota, el delivery no se anula (el servicio ya se hizo). Si hace falta, anula el egreso o el gasto aparte.
- **Productos**: «Crea productos» permite crear artículos e ítems nuevos; «Modifica productos» permite cambiar datos, precios y costos de los existentes. Sin ajuste, manda el rol.
- **Caja**: el administrador ve la pestaña **Cajas abiertas (todas)** y puede cerrar la caja de otro usuario contando el efectivo; la observación es obligatoria y la auditoría registra `CIERRE_POR_ADMIN` con el cajero.

## Actualizar a la versión 3, Entrega 4 (operaciones, reportes y finanzas)

1. Después de publicar, ejecuta **`instalar`** en el editor. Hace esto una sola vez:
   - crea las hojas `PERIODOS` (apertura de cada mes por tienda), `PRESUPUESTO_GASTOS` y `CIERRES` (la foto de cada mes);
   - da el permiso `operaciones` a los gerentes. El permiso `finanzas` (estado financiero, proyecciones y diferencial cambiario) queda para el administrador; se puede dar a otro rol en **Configuración → Roles y permisos**.
2. Abre **Finanzas → Apertura y cierre de mes** y carga el mes en curso:
   - los **días hábiles** de cada tienda (por defecto, lunes a sábado);
   - la **meta de ventas** y la **meta de utilidad** de cada tienda;
   - el **tope de gastos** de cada categoría por zona.
   Presiona **Guardar apertura y presupuesto**. El mes siguiente propone, en gris, las metas del anterior.
3. Al terminar cada mes, presiona **Cerrar el mes**. Se guarda la foto del mes (ventas, utilidad, gastos, inventario y cuentas). No bloquea nada: si después se registra algo con fecha de ese mes, **Volver a cerrar** actualiza la foto.
4. Cada usuario cierra sesión y vuelve a entrar.

**Qué hay nuevo:**
- **Reportes** tiene pestañas nuevas: ventas por **semana**, **más vendidos** (por artículo, proveedor o categoría, con el reparto por tienda), **inventario** (al Costo 1 por tienda y proveedor, y lo que no se vende hace 90 días), **traslados** (por ruta, en tránsito y faltantes), **entre tiendas** (quién le debe a quién), **proveedores** (compras, pagos, saldo, venta, utilidad, rotación, garantías y pedidos sin existencia) y **cierre de mes y año**.
- **Finanzas → Estado financiero**: resultados del período (venta sin IVA, costo, utilidad bruta, gastos, pérdidas, intereses y utilidad neta), posición a hoy (inventario, por cobrar, préstamos, proveedores y gastos por pagar) y flujo (cobros, pagos y préstamos). El sistema no lleva el saldo de los bancos, por eso no aparece.
- **Proyecciones**: el mes en curso y los dos siguientes, con la venta por día hábil, la tendencia y los días hábiles de la apertura; lo que vence por cobrar y por pagar; y una lectura con alertas.
- **Diferencial cambiario**: BCV contra implícita día a día y la ganancia o pérdida en los cobros, pagos a proveedores y gastos en bolívares.
- Todos los reportes se imprimen en **carta**.

## Archivos

| Carpeta | Contenido |
|---|---|
| `src/` | Lo que se sube a Google: **servidor**, **interfaz** y `appsscript.json` (detalle abajo) |
| `test/` | Pruebas locales y demo con el simulador de Google Sheets. **No se suben.** |
| `docs/` | Diseño de la versión 2 (`DISENO_VERSION_2.md`) y manual |
| `versiones/` | Copias de versiones anteriores |

Archivos de `src/`:

- **Servidor:**
  - `Repo.gs`, `Esquema.gs`, `Nucleo.gs` (base);
  - `Catalogo.gs`, `Inventario.gs`, `Ajustes.gs`, `Traslados.gs`, `Compras.gs`, `ComprasArchivo.gs` (compras desde Excel, PDF o foto), `Ventas.gs`, `Facturas.gs`, `Caja.gs`, `Bancos.gs`, `Postventa.gs`, `Reportes.gs`, `Cxp.gs` (cuentas por pagar), `ListasPedidos.gs` (listas y pedidos a proveedores), `Gastos.gs`, `Prestamos.gs` (préstamos y resumen por pagar), `Operaciones.gs` (mes, cierre, estado financiero, proyecciones y diferencial), `ReportesOperativos.gs` (módulos);
  - `Configuracion.gs`, `Panel.gs`, `Migracion.gs`.
- **Interfaz:**
  - `Index.html`, `Estilos.html`, `App.html`;
  - `UiInicio.html`, `UiInventario.html`, `UiVentas.html`, `UiCaja.html`, `UiPostventa.html`, `UiCompras.html`, `UiProveedores.html`, `UiGastos.html`, `UiOperaciones.html`, `UiConfig.html`.

## Instalar la versión 2

La versión 2 cambia la estructura de las hojas: cada artículo ahora tiene ítems por proveedor, hay dos costos y dos precios, y el kárdex va por año. Por eso **se instala en un libro nuevo y vacío**. El libro de la versión 0.2 queda como respaldo.

1. Crea el libro y su proyecto, y sube el código desde la carpeta `Sistema RCH` (requiere clasp con sesión iniciada):
   ```powershell
   clasp create --type sheets --title "ERP Repuestos Chinos v2" --rootDir src
   ```
   ```powershell
   clasp push --force
   ```
   `clasp create` reemplaza `.clasp.json` (que apunta al libro anterior). Guarda antes una copia si quieres volver a publicar en ese libro.
2. En el editor de Apps Script, ejecuta **`instalar`** y acepta los permisos. Esto crea:
   - las hojas y los almacenes (4 tiendas + TRÁNSITO);
   - los roles, los motivos de ajuste y los métodos de pago;
   - los parámetros;
   - el usuario **`admin`** con la clave temporal **`cambiar123`**, que se cambia en el primer ingreso.
3. Ejecuta **`migrarDesdeBDAnterior`** (1 a 3 minutos). Esto copia:
   - los proveedores con su configuración NORMAL;
   - los artículos, agrupados por el código RCH de `T_COD_PUENTE`;
   - un ítem por cada código de proveedor;
   - las existencias por tienda y un kárdex de *saldo inicial*.

   El informe aparece en el registro de ejecución. Revisa en él:
   - **`duplicados`**: códigos repetidos del mismo proveedor (se migra solo la primera fila);
   - **`modalidadesNoMigradas`**: configuraciones DOLAR/USDT de KEN y del proveedor 62. En la versión 2 se reemplazan por Precio 1 y Precio 2;
   - **`proveedoresSinConfig`**: proveedores que quedaron con factores 1. Ajústalos en *Proveedores*.
4. Ejecuta **`actualizarTasaDiaria`** para cargar la primera tasa BCV. Después se actualiza sola cada día.
5. Publica la aplicación web: **Implementar → Nueva implementación → Aplicación web**, ejecutar como **Yo**, acceso **Cualquier usuario**.
6. Entra con `admin` y cambia la clave. En **Configuración → Usuarios**, crea un usuario con nombre propio para cada persona.
7. En **Proveedores**, revisa a cada proveedor:
   - el color;
   - implícito, márgenes 1 y 2 e IVA de venta;
   - el **descuento habitual** (ej. KEN);
   - si sus facturas llevan **IVA**.

## Actualizar a la versión 3, Entrega 1 (ventas e impresión)

1. Después de publicar, ejecuta **`instalar`** en el editor. Agrega las columnas nuevas (tasa implícita, tipo de precio de la nota, observación interna, nombre en la auditoría, correcciones de cierre), crea la hoja `VENTAS_PERDIDAS` y da el permiso `ver_proveedor` a vendedores, almacén y gerentes.
2. Carga la **tasa implícita** del día: botón de la tasa en la barra superior → *Tasa implícita del día*. Debe ser mayor o igual que la BCV. Se mantiene de un día a otro hasta que la cambies.
3. En **Configuración → Usuarios**, revisa que cada usuario tenga **nombre y apellido**: ya no se guarda un usuario sin ellos.
4. Revisa el **IVA de venta** (`IVA_VENTA_PCT`) en Configuración → Parámetros (solo el administrador lo cambia).
5. Cada usuario cierra sesión y vuelve a entrar para tomar los permisos nuevos.

**Cómo se cobra desde la versión 3:**
- Al cobrar se marca o no la casilla **Precio en divisas**.
  - Marcada: toda la nota a **Precio 1**; lo que se pague en Bs se toma a la **tasa implícita**.
  - Sin marcar: toda la nota a **Precio 2**, con los Bs a la tasa BCV.
  - Si nadie la toca, la decide el primer pago: divisas → Precio 1, bolívares → Precio 2.
- **Precio 2 = Precio 1 × implícita ÷ BCV**, para todos los artículos. Si no hay implícita cargada, se usa la proporción del Precio 2 guardado.
- El vendedor puede cambiar el Precio 1 de una línea. Subirlo no pide nada; bajarlo pide la clave de un supervisor. Si queda por debajo del costo, sale una advertencia y queda marcado en la auditoría.
- La utilidad de una nota facturada descuenta el IVA de la factura.
- Las notas hechas antes de la versión 3 conservan su cálculo proporcional.

## Cómo se calculan costos y precios

- **Costo 1:** el costo de la factura con el descuento y el IVA de la factura ya repartidos.
- **Costo 2:** Costo 1 × implícito, solo si el proveedor lo aplica.
- **Precio 1 sugerido** (pago en divisas): Costo 1 × reposición × margen 1 × IVA de venta.
- **Precio 2 sugerido** (pago en bolívares): Costo 2 × reposición × margen 2 × IVA de venta.
- **Precios manuales:** los precios no cambian solos. Si el parámetro `ACTUALIZAR_PRECIOS_AUTO` = `SI`, se llevan al sugerido en cada compra.

**Prorrateo en la factura:** primero se reparte el descuento según el importe de cada línea; después se calcula el IVA sobre lo descontado.

Ejemplo:

| Concepto | Monto |
|---|---|
| Artículo A: 10 × $5 | $50 |
| Artículo B: 2 × $25 | $50 |
| Descuento 5 % | −$5 |
| IVA 16 % sobre $95 | +$15,20 |
| **Total** | **$110,20** |

Con este reparto, el Costo 1 queda en **$5,51** para A y en **$27,55** para B.

## Prueba local (sin Google)

```powershell
node test/prueba.js "<carpeta con los CSV de BD RCH Automatizado>" test/demo/estado.js
```
Ejecuta 240 verificaciones con los datos reales: migración, permisos, catálogo, compras con prorrateo, alertas, ajustes, traslados con tránsito, kárdex, cuentas por pagar, ventas a precio único con tasa implícita, precio modificado con autorización, venta perdida, utilidad sin IVA, corrección de cierres, descuentos autorizados, crédito, saldo a favor, pedidos en espera, anulaciones, panel, factura, caja (apertura, vuelto, egresos, cierre y revisión), conciliación de puntos de venta, Zelle a proveedores, devoluciones, cambios, modificaciones, garantías y reportes.

Para ver la interfaz con esos datos:
```powershell
node test/armar-demo.js test/demo/estado.js test/demo/demo.html
```
Después abre `test/demo/demo.html` desde un servidor local y entra con `admin` / `Admin2026!`.
