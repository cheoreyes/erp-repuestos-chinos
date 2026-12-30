# ERP Repuestos Chinos — Diseño de la versión 2

Fecha: 17/12/2026 · Estado: **aprobado** · Fases 1, 2 y 3 programadas, probadas y publicadas (más la factura, adelantada de la Fase 4) · Fase 4 programada, probada y publicada

Esta versión reemplaza el alcance de la 0.2.0 con los nuevos requerimientos del cliente. Se reaprovechan solo piezas ya probadas: inicio de sesión, búsqueda con `*`, migración desde "BD RCH Automatizado", auditoría y estilos.

## 1. Decisiones tomadas

| Tema | Decisión |
|---|---|
| Plataforma | Se mantiene **Google Sheets + Apps Script**. Toda lectura y escritura pasa por una capa de datos única para poder migrar a PostgreSQL más adelante sin reescribir los módulos. |
| Precio 1 / Precio 2 | **Según cómo paga el cliente.** Precio 1 (con Costo 1) se usa en pagos en divisas: efectivo $, Zelle y USDT. Precio 2 (con Costo 2) se usa en pagos en Bs: transferencia, pago móvil, punto de venta y efectivo Bs. |
| Pago mixto | **Proporcional.** La parte pagada en divisas se cobra a Precio 1 y el resto a Precio 2 (ver §4.1). |
| Costo 2 | Costo 2 = Costo 1 × implícito del proveedor, si al proveedor se le aplica el implícito. Si no, Costo 2 = Costo 1. |
| Descuento mayor al tope | Un supervisor o el administrador escribe su usuario y clave **en el momento**, en la misma pantalla. Queda registrado en la auditoría. |
| Caja | **Una caja por cajero** y por día: apertura, egresos, cierre y arqueo por denominación de billetes. |
| Factura | La nota se convierte en factura con el **IVA incluido** en el total. El número de factura y el número de control los da la **máquina fiscal**; en el sistema solo se anotan. |
| Zelle a proveedor | El cliente paga por Zelle directo a la cuenta de un proveedor. Se registra quién envía y el monto se abona a la deuda de la tienda con ese proveedor. |
| Saldo a favor del cliente | Se genera por vuelto no entregado, por devoluciones y por anticipos. Se usa como un método de pago más. |
| Factura de proveedor con descuento e IVA | Primero se aplica el descuento y luego el IVA. Ambos se prorratean en el costo de cada artículo (ver §4.3). |
| Código existente | Se reutiliza lo que sirve; el modelo de datos y los módulos son nuevos. |

## 2. Arquitectura y rendimiento en Google Sheets

El cliente reportó lentitud con varios usuarios y muchos artículos. Estas medidas la atacan mientras se sigue en Sheets:

- **Capa de datos única (`Repo`)**: los módulos no tocan hojas directamente. Al migrar a PostgreSQL solo se reescribe esta capa.
- **Catálogo en el navegador**: los artículos, precios y existencias se descargan una vez, comprimidos, y se actualizan con cambios incrementales (marca de versión por hoja). La búsqueda con `*` corre en el equipo del usuario, sin ir al servidor.
- **Lecturas y escrituras en bloque**: una sola llamada por operación. Se usa `LockService` solo en el tramo que escribe.
- **Índices en caché** (`CacheService`): código → fila, para no recorrer hojas completas.
- **Hojas de movimiento por año** (KARDEX_2026, PAGOS_2026…), para que no crezcan sin límite.
- **Límite práctico**: unos 15 a 20 usuarios simultáneos con decenas de miles de artículos. Si se supera, se activa la migración a PostgreSQL ya preparada por la capa `Repo`.

## 3. Modelo de datos

### 3.1 Catálogo y proveedores
| Hoja | Campos principales |
|---|---|
| ARTICULOS | CODIGO_INTERNO, DESCRIPCION, APLICACION, MEDIDA, CATEGORIA, OBSERVACION, ACTIVO |
| PROVEEDORES | CODIGO, NOMBRE, COLOR (identificador visual), APLICA_IMPLICITO (sí/no), IMPLICITO, MARGEN_1, MARGEN_2, IVA_COMPRAS, DIAS_CREDITO, CUENTAS_ZELLE, ACTIVO |
| ITEMS (artículo + proveedor) | ID_ITEM, CODIGO_INTERNO, PROVEEDOR, CODIGO_PROVEEDOR, COSTO_1, COSTO_2, PRECIO_1, PRECIO_2, ULTIMO_COSTO, FECHA_COSTO |
| HIST_COSTOS | ID_ITEM, FECHA, COSTO_ANTERIOR, COSTO_NUEVO, VARIACION_%, DOCUMENTO, USUARIO |

Un mismo artículo (código interno) puede tener varios proveedores. Cada combinación es un **ítem** con su propio código de proveedor, costos, precios y existencias. Así funciona hoy la base anterior: un renglón por proveedor. En pantalla, el color del proveedor identifica cada ítem.

**Alerta de costo:** al registrar una compra, si el último costo sube o baja respecto al anterior, se guarda en HIST_COSTOS. El sistema muestra una alerta en la compra y en Inicio, con el % de variación, y avisa cuando el precio queda por debajo del sugerido.

### 3.2 Inventario
| Hoja | Campos principales |
|---|---|
| ALMACENES | CODIGO (AV, SJ, BQ, BQO y **TRANSITO**), TIENDA, TIPO (VENTA / TRANSITO) |
| EXISTENCIAS | ID_ITEM × ALMACÉN → CANTIDAD |
| KARDEX_aaaa | FECHA, ALMACÉN, ID_ITEM, TIPO, DOCUMENTO, ENTRADA, SALIDA, SALDO, COSTO_1, USUARIO |
| TRASLADOS / TRASLADOS_DET | ORIGEN, DESTINO, ESTADO (EN_TRANSITO, RECIBIDO, RECIBIDO_CON_DIFERENCIA, ANULADO), quién emite, quién recibe, cantidad enviada y recibida |

Tipos de movimiento en el kárdex: VENTA, DEVOLUCION_VENTA, COMPRA, DEVOLUCION_COMPRA, AJUSTE_POSITIVO, AJUSTE_NEGATIVO, PERDIDA, TRASLADO_SALIDA, TRANSITO_ENTRADA, TRANSITO_SALIDA y TRASLADO_ENTRADA.

**Almacén de tránsito:** al emitir un traslado, la mercancía sale del origen y entra al almacén TRANSITO, que no aparece en ventas. Cuando el almacenista de destino la recibe, cuenta y confirma cantidades: sale de TRANSITO y entra al destino. Si llega menos de lo enviado, la diferencia queda como RECIBIDO_CON_DIFERENCIA y debe autorizarse como pérdida.

### 3.3 Ventas, clientes y pagos
| Hoja | Campos principales |
|---|---|
| CLIENTES | TIPO_DOC, DOCUMENTO, NOMBRE, TELEFONO, DIRECCION, LIMITE_CREDITO, DIAS_CREDITO, SALDO_FAVOR |
| MOV_SALDO_FAVOR | CLIENTE, FECHA, ORIGEN (VUELTO, DEVOLUCION, ANTICIPO, USO), MONTO, DOCUMENTO |
| NOTAS | NUMERO, TIENDA, CAJA, CLIENTE, ESTADO (**PRESUPUESTO, EN_ESPERA**, PAGADA, CREDITO, ANULADA), FRACCION_DIVISA, TOTAL_P1, TOTAL_P2, TOTAL_COBRADO, COSTO_REAL, UTILIDAD_REAL, DESCUENTO, AUTORIZO_DESCUENTO, FACTURA, CONTROL_FISCAL |
| NOTAS_DET | ID_ITEM, CANTIDAD, PRECIO_1, PRECIO_2, COSTO_1, COSTO_2, DESCUENTO_% |
| PAGOS_aaaa | NOTA, CAJA, METODO, MONEDA, MONTO, TASA, MONTO_USD, REFERENCIA, BANCO/CUENTA, PUNTO_DE_VENTA, REMITENTE, PROVEEDOR_DESTINO, ESTADO_CONCILIACION |
| METODOS_PAGO | CODIGO, NOMBRE, GRUPO (DIVISA → Precio 1 / BS → Precio 2), MONEDA, TIPO (EFECTIVO, PDV, TRANSFERENCIA, PAGO_MOVIL, ZELLE, ZELLE_PROVEEDOR, USDT, SALDO_FAVOR), CUENTA_DESTINO, PIDE (referencia, remitente, terminal…) |
| NOTAS_CREDITO / DEVOLUCIONES | NOTA, ítems devueltos, destino del dinero (saldo a favor o reintegro), motivo, autorizó |
| FACTURAS | NOTA, NUMERO_FACTURA, NUMERO_CONTROL, BASE, IVA, TOTAL, FECHA, USUARIO |

### 3.4 Caja y bancos
| Hoja | Campos principales |
|---|---|
| BANCOS / CUENTAS | BANCO (ej. BNC), NUMERO, MONEDA, ACTIVA. Se pueden crear desde Configuración. |
| PUNTOS_VENTA | TERMINAL, TIENDA, CUENTA_BANCARIA |
| CAJAS | ID, TIENDA, CAJERO, APERTURA (fecha, fondo por denominación Bs y $), CIERRE (conteo por denominación), ESPERADO, CONTADO, DIFERENCIA, ESTADO |
| EGRESOS | CAJA, MONTO, MONEDA, MOTIVO, AUTORIZÓ |
| CONCILIACION | CUENTA, FECHA_LOTE, TERMINAL, MONTO_EN_TRANSITO, MONTO_LIQUIDADO, COMISION, FECHA_LIQUIDACION, ESTADO |

Cada cobro por punto de venta queda como **saldo en tránsito** en la cuenta del banco asociada al terminal. Al día siguiente se registra la liquidación del banco: el saldo pasa a conciliado y la diferencia se guarda como comisión.

### 3.5 Compras
| Hoja | Campos principales |
|---|---|
| COMPRAS | PROVEEDOR, FACTURA, FECHA, CONDICION, SUBTOTAL, DESCUENTO_% o monto, IVA_%, TOTAL, SALDO |
| COMPRAS_DET | ID_ITEM, CANTIDAD, COSTO_FACTURA, DESCUENTO_PRORRATEADO, IVA_PRORRATEADO, **COSTO_1_FINAL** |
| PAGOS_PROVEEDOR | COMPRA, MONTO, METODO, ORIGEN (TIENDA o ZELLE_CLIENTE con la nota y el remitente) |

### 3.6 Seguridad y configuración
USUARIOS, ROLES (permisos editables), TIENDAS, BANCOS, PUNTOS_VENTA, METODOS_PAGO, PROVEEDORES, PARAMETROS y AUDITORIA. Todo se edita desde el sistema, sin programar.

## 4. Reglas de cálculo

### 4.1 Precio proporcional en pago mixto
Se calculan los dos totales del pedido: **T1** (suma a Precio 1) y **T2** (suma a Precio 2).

1. El cajero registra primero los pagos en divisas: **D** dólares.
2. Fracción cubierta en divisas: **f = mín(D / T1, 1)**.
3. Lo que falta se cobra a Precio 2: **(1 − f) × T2** en $, que en Bs es × tasa del día.
4. Utilidad real = f × (T1 − C1) + (1 − f) × (T2 − C2).

Ejemplo: T1 = $100 (C1 = $60) y T2 = $110 (C2 = $66), tasa Bs 300. El cliente paga $40 en efectivo.
- f = 40 / 100 = 0,40.
- Falta: 0,60 × $110 = $66, es decir Bs 19.800.
- Total cobrado: $106. Utilidad real: 0,40 × 40 + 0,60 × 44 = $42,40.

Si paga todo en divisas: $100. Si paga todo en Bs: $110 (Bs 33.000).

### 4.2 Descuentos
Cada rol tiene un tope de descuento (parámetro, ej. 10 %). Por encima del tope aparece **"Autorizar descuento"**: un supervisor escribe su usuario y clave en la misma pantalla. La nota guarda quién autorizó y la auditoría lo registra.

### 4.3 Factura de proveedor con descuento e IVA
Ejemplo: artículo A, 10 und × $5 = $50; artículo B, 2 und × $25 = $50. Subtotal $100, descuento 5 % ($5), IVA 16 %.

| | A | B |
|---|---|---|
| Peso en la factura | 50 % | 50 % |
| Descuento prorrateado | $2,50 | $2,50 |
| Base | $47,50 | $47,50 |
| IVA prorrateado (16 %) | $7,60 | $7,60 |
| Costo total | $55,10 | $55,10 |
| **Costo 1 unitario** | **$5,51** | **$27,55** |

El total de la factura cuadra con lo cargado ($110,20). Si el proveedor aplica implícito, Costo 2 = Costo 1 × implícito.

### 4.4 Factura con IVA incluido
Nota de $100 → base $86,21 + IVA (16 %) $13,79 = $100. Se anotan el número de factura y el número de control de la máquina fiscal. La nota queda marcada como FACTURADA.

## 5. Pantallas clave

### 5.1 Cliente de la venta (buscador)
Un solo campo **"Buscar por nombre, cédula o RIF"**. Mientras se escribe, aparece una lista de coincidencias con nombre, documento, teléfono, saldo, crédito disponible y saldo a favor; se elige con clic o con las flechas y Enter. Si no hay coincidencias, el botón **"Registrar cliente nuevo"** abre los campos completos. El botón **"Consumidor final"** se mantiene.

### 5.2 Cobro (rediseño de la selección de pago)
Problema actual: 13 botones iguales mezclados, sin separar monedas, y un campo vacío al agregar cada pago.

Propuesta:
- **Dos columnas**: **Divisas (Precio 1)** a la izquierda y **Bolívares (Precio 2)** a la derecha, cada una con sus métodos como **tarjetas con ícono** (efectivo, Zelle, USDT · pago móvil, transferencia, punto de venta).
- Encima, un **resumen fijo**: total a Precio 1 y total a Precio 2, lo pagado, lo que falta **en $ y en Bs**, y el vuelto.
- Al tocar una tarjeta se abre su línea con el monto **ya completado** con lo que falta, y solo los datos que pide ese método:
  - punto de venta → terminal;
  - transferencia y pago móvil → banco y referencia;
  - Zelle a proveedor → proveedor y remitente.
- Chips rápidos: **"Todo en $"** y **"Todo en Bs"**, y **"Usar saldo a favor"** si el cliente tiene.
- Si sobra dinero, se elige: **dar vuelto** o **dejar como saldo a favor**.
- Los métodos poco usados (Banco Panamá, PayPal, cuentas internas) quedan en **"Más métodos"**.

### 5.3 Otras
- Punto de venta con presupuestos y pedidos **en espera**, que se retoman desde una bandeja.
- Caja: apertura con fondo por billetes, egresos y cierre con conteo y diferencia.
- Conciliación de puntos de venta.
- Devoluciones y notas de crédito.
- Reportes de ventas por día, mes y año, por método de pago, y de utilidad real.
- Impresión en ticket de 80 mm y en carta PDF (última etapa).

## 6. Plan por fases

| Fase | Contenido | Resultado |
|---|---|---|
| **1. Base** | Artículos e ítems por proveedor (código de proveedor, color), costos y precios dobles, implícito y margen por proveedor, existencias con almacén de tránsito, kárdex completo, histórico de costos con alertas, compras con descuento e IVA prorrateados, migración de datos | Inventario y compras correctos |
| **2. Ventas** | Punto de venta nuevo, buscador de clientes, cobro rediseñado con precio proporcional, presupuestos y pedidos en espera, descuento autorizado con clave, crédito con límite, saldo a favor | Vender con la utilidad real |
| **3. Caja y bancos** | Apertura, egresos, cierre y arqueo por cajero; bancos y puntos de venta; saldo en tránsito y conciliación; Zelle a proveedor | Cuadre diario |
| **4. Postventa y reportes** | Devoluciones, notas de crédito, pérdidas, factura con IVA incluido, reimpresión y modificación, reportes por día, mes y año | Cierre contable |
| **5. Impresión** | Ticket de 80 mm y carta PDF | Documentos finales |

Cada fase se entrega probada (pruebas automáticas + demo navegable) y publicada con clasp en la hoja "ERP Repuestos Chinos".

## 7. Supuestos por confirmar
1. Las existencias se llevan **por ítem (artículo + proveedor)**, no por artículo genérico, porque el costo y el precio dependen del proveedor.
2. El arqueo cuenta billetes en **Bs y en $**, con denominaciones editables. Por defecto: $1, 5, 10, 20, 50, 100 y Bs 10, 20, 50, 100, 200, 500.
3. Precio 1 = Costo 1 × MARGEN_1 y Precio 2 = Costo 2 × MARGEN_2, por proveedor, y se pueden editar a mano por ítem.
4. Los egresos de caja necesitan autorización del supervisor por encima de un monto configurable.
