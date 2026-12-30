# ERP Repuestos Chinos (RCH): documentación del proyecto

> Estado: **Fase 0, levantamiento de información**. Documento vivo: se actualiza a medida que avanzamos.
> Última actualización: 15/12/2026

---

## 1. Objetivo

Construir un sistema administrativo (ERP ligero) para **4 tiendas de repuestos para vehículos chinos** que comparten un mismo catálogo (~12.000 artículos). Debe permitir:

- Consultar precio y disponibilidad en las 4 tiendas desde cualquier sede.
- Vender (notas de entrega) en Bs. y $ con pagos mixtos y tasa del día.
- Hacer traslados entre tiendas, con su reporte imprimible.
- Cargar compras, recibir mercancía y actualizar costos.
- Llevar cuentas por cobrar, devoluciones, cuadre de caja y tesorería.
- Ver un resumen financiero por tienda y consolidado.

**Plataforma preferida:** Google Sheets como base de datos + Google Apps Script (aplicación web `HtmlService`) como interfaz.

---

## 2. Fuentes de referencia

| # | Fuente | Qué aporta | Estado |
|---|--------|------------|--------|
| 1 | Video `Sistema Repuestos Chinos prototipo reunión 1.mkv` (58:36 min) | Requisitos dichos en la reunión y pantallas del prototipo | Audio extraído; **pendiente la transcripción con tiempos** |
| 2 | `aplicativo_control_ventas_completo-v2.zip` y `-v3.zip` | App Apps Script ya hecha: caja, tesorería, CXC, retenciones, PIN por rol | v3 descomprimida en `referencias/v3/` |
| 3 | Google Sheet **"BD RCH Automatizado"** | Base de datos actual (estructura real y volúmenes) | Leída (ver §4) |
| 4 | FinaPartner, programa administrativo | Referencia de módulos y experiencia de uso | Leída (ver §3.2) |
| 5 | Conversación de Gemini "Sistema Administrativo Multiempresa" | Criterios funcionales (búsqueda con `*`, multi-sede, traslados) | Leída (ver §3.1) |

### 2.1 Flujo acordado para el video

1. ✅ Convertir el video a audio liviano → `audio/reunion1_prototipo.ogg` (Opus mono 24 kbps, **~11 MB**) y `audio/reunion1_prototipo.mp3` (32 kbps, ~14 MB, por si la herramienta de transcripción no acepta OGG).
2. ⏳ El usuario transcribe el audio **con marcas de tiempo** y la comparte.
3. ⏳ Claude interpreta la transcripción y extrae fotogramas del video en los momentos clave (`ffmpeg -ss HH:MM:SS -frames:v 1`) para ver las pantallas que se mencionan.
4. ⏳ Se incorporan los requisitos a este documento (§7).

> ffmpeg disponible en: `C:\Users\reyes\AppData\Local\Python\pythoncore-3.14-64\Lib\site-packages\imageio_ffmpeg\binaries\ffmpeg-win-x86_64-v7.1.exe` (viene con el paquete Python `imageio-ffmpeg`).

---

## 3. Criterios recogidos

### 3.1 De la conversación con Gemini

1. **Escalable**: ~12.000 artículos.
2. **Multi-empresa / multi-sede**: 4 tiendas con la misma BD; ver precios y disponibilidad de todas; traslados entre tiendas **con reporte**.
3. Gemini sugirió un servidor propio con IP pública + PostgreSQL + API. **Esta decisión cambia**: ahora se prefiere Google Sheets + Apps Script (ver riesgos en §6).
4. **Búsqueda concatenada con asterisco** en toda la interfaz: `filtro*aceite*chery` divide el texto en términos por `*` y exige que **todos** aparezcan (coincidencia parcial, sin distinguir mayúsculas ni acentos) en los campos de la tabla que se está viendo.
5. Módulos propuestos: Inventario/Búsqueda, Notas de Entrega, Compras, Traslados, CXC, Garantías, Cuadre de Caja, Auditoría.
6. Barra superior: sede activa, tasa BCV / referencia editable que recalcula precios en Bs.
7. Traslado con estados: Emitido → En tránsito → Recibido (o Anulado); correlativo; usuario que emite y que recibe.

### 3.2 De FinaPartner (arquitectura de la interfaz)

Idea central: **una sola venta mueve todo lo demás**.

1. Registro de venta → genera la nota de entrega (con IGTF cuando aplica).
2. El inventario se descuenta solo.
3. El cobro suma al saldo del método de pago (efectivo, pago móvil, transferencia, $, Bs.).
4. Si es a crédito, se crea la CXC con su vencimiento y alerta.
5. Gastos fijos/variables y comisiones como cuentas por pagar.
6. Resumen financiero en tiempo real: ingresos, costo de venta, gastos, utilidad bruta/neta y **pérdida cambiaria**.

Módulos: Ventas y notas de entrega · Inventario en tiempo real · CXC y CXP · Gastos, nómina y comisiones · Resumen financiero · Usuarios y permisos (el cajero no ve la utilidad).

### 3.3 De la app Apps Script v3 (ya existente)

Hojas: `CONFIG`, `BANCOS_METODOS`, `MESES_DIAS`, `CAJA_ARQUEOS`, `VENTAS_MOVIMIENTOS`, `CXC`, `BANCOS_LEDGER`.
Funciones clave: login por PIN (Caja 1234 / Maestro 9999), apertura de mes y días, movimientos de caja, venta con retención, edición y eliminación con sincronización, pagos anticipados sin documento, cuadre PDV por cajero, dashboard maestro, cierre diario, CXC con abonos.
→ **Se puede reutilizar como módulo de Caja y Tesorería** del ERP.

---

## 4. Base de datos actual: "BD RCH Automatizado"

Códigos de sede: **AV** Aviadores · **SJ** San Jacinto · **BQ** Barquisimeto Este · **BQO** Barquisimeto Oeste. **PAV** (sufijo antiguo en ventas) = AV.

| Hoja | Filas aprox. | Columnas | Rol |
|------|------:|----------|-----|
| `CHINOSBD` | 12.271 | CODIGO, CODIGOINTERNO, ARTICULO, APLICACION, CANTIDADAV, CANTIDADSJ, OBSERVACIONES, MEDIDAS, PROVEEDOR, CATEGORIA, COSTOANT, COSTOACT, PRECIO, PRECIOANT, COSTOREPOSICION, CONCATENAR, CANTIDADBQ, CANTIDADBQO | **Maestro de artículos + stock por sede** (stock en columnas) |
| `CLIENTES` | 24.371 | CI, NOMBRE, DIRECCION, TELEFONO, SAF | Clientes (SAF = saldo a favor) |
| `NOTAS` | 21.236 | FECHA, NOTA, CI, PM, TRANS, PANAMA, PAYPAL, DEBITO, CREDITO, BSS, DOLAR, ZELLE, BANRCH, PROVRCH, PROVERM, TASA, TOTAL, USUARIO, SAF, DCOMPRA, ID | Cabecera de nota de entrega + pagos por método (en columnas) |
| `NOTAS_FILTRADAS` | 11.306 | igual a NOTAS | Subconjunto filtrado |
| `VENTASDETALLE` | 36.389 | NOTA, PROVEEDOR, CODIGO, ARTICULO, APLICACION, CANTIDAD, PRECIO, CONFIGURACION, TOTAL, FECHA, USUARIO | Detalle de ventas |
| `DETALLE_FILTRADOS` | 16.525 | igual a VENTASDETALLE | Subconjunto filtrado |
| `T_COMPRA` | 1.520 | ID, FECHA, PROVEEDOR, TOTAL, SUCURSAL | Cabecera de compras |
| `T_COMPRA_DETALLE` | 23.549 | ID, ID_COMPRA, CODIGO, CANTIDAD, COSTO | Detalle de compras |
| `COMPRAS` | 19.748 | vista desnormalizada compra + detalle + artículo | Reporte |
| `T_RECEPCION` | 23.404 | ID, ID_COMPRA_DETALLE, FECHA, CANTIDAD | Recepción de mercancía |
| `PROVEEDOR` | 72 | ID, NOMBRE, RAZON_SOCIAL | Proveedores (KEN, JUANGAO, KUANG C/D, QR…) |
| `CONFIGURACION_PROVEEDOR` | 75 | ID, PROVEEDOR_ID, NOMBRE, REPOSICION, IMPLICITO, MARGEN, IVA | **Fórmula de precio** por proveedor y configuración (NORMAL, USDT…) |
| `T_TRASLADO` | 2.583 | ID, ORIGEN, DESTINO, FECHA | Cabecera de traslados |
| `T_TRASLADO_DETALLE` / `…2` | 8.064 / 1.436 | ID_TRASLADO, CODIGO, CANTIDAD | Detalle de traslados (dos versiones) |
| `T_SOLICITUD` | 235 | FECHA, CODIGO, AV, SJ, BQ, BQO | Solicitudes de reposición por sede |
| `T_HISTORICO_SOLICITUD` | 887 | CODIGO, AV, SJ, BQ, BQO | Histórico de solicitudes |
| `DEVOLUCION` | 99 | ID, VENTA_ID, NOTA_ID, FECHA_DEVOLUCION, SALDO_A_FAVOR, MONTO_DEVOLUCION | Devoluciones |
| `DEVOLUCION_DETALLE` | 125 | …, CODIGO_CHINOSBD, RAZON_DEVOLUCION_ID, INGRESA_STOCK, CANTIDAD_DEVUELTA | Detalle de devoluciones |
| `CXC` | 441 | ID, FECHA, NOTA, MONTO, METODO, STATUS | Cobros de cuentas por cobrar |
| `T_COD_NUEVO` / `T_COD_PUENTE` / `T_ARTICULOS_NOMBRE` | 815 / 1.107 / 75 | CODIGO_NUEVO (RCH000001…) ↔ CODIGO_CHINOSBD, CATEGORIA_ID, NOMBRE_EXTERNO | **Unificación de códigos**: varios códigos de proveedor → un código interno RCH |

### 4.1 Observaciones del modelo actual

- **Stock en columnas** (`CANTIDADAV`, `CANTIDADSJ`, …): agregar una sede obliga a tocar la estructura. Recomendado: tabla `EXISTENCIAS (codigo, sede, cantidad, minimo)` o mantener columnas fijas si las sedes no cambian.
- **Pagos en columnas** en `NOTAS` (PM, ZELLE, BANRCH…): mismo problema. Recomendado: `NOTA_PAGOS (nota_id, metodo, monto, moneda, tasa)`, compatible con `BANCOS_METODOS` de la v3.
- El ID de nota lleva la sede como sufijo (`00000128BQ`), lo que sirve como correlativo por sede.
- Hay hojas duplicadas o "filtradas" que parecen vistas. Hay que decidir cuáles son la fuente oficial.
- Fechas en formatos mezclados (ISO `2025-07-03T…Z` y `dd/mm/aaaa`), y decimales con coma.
- El precio se calcula con `CONFIGURACION_PROVEEDOR`: probable `precio = costo × reposición × implícito × margen (× IVA)`. **Por confirmar.**

---

## 5. Arquitectura propuesta (actualizada con las respuestas de §8)

```
┌───────────────────────── Google Apps Script Web App ─────────────────────────┐
│  Index.html (SPA)                                                             │
│  ┌ Barra superior: Sede activa · Usuario/rol · Tasa BCV / Referencia · Buscar │
│  ├ Menú lateral: Inicio · Inventario · Ventas · Compras · Traslados ·          │
│  │               Clientes/CXC · Caja y Tesorería · Gastos · Reportes · Config  │
│  └ Buscador universal con "*" sobre la tabla visible                           │
├───────────────────────────────────────────────────────────────────────────────┤
│  Code.gs: capa de servicios (Ventas, Inventario, Traslados, Compras, CXC,     │
│           Caja, Reportes) + LockService + CacheService (catálogo en caché)     │
├───────────────────────────────────────────────────────────────────────────────┤
│  Google Sheets: BD (1 libro maestro + libros históricos por año si crece)     │
└───────────────────────────────────────────────────────────────────────────────┘
```

**Módulos (prioridad tentativa):**

1. **Catálogo e Inventario multi-sede**: búsqueda con `*`, stock de las 4 sedes, precios $/Bs.
2. **Ventas / Notas de entrega**: cliente, ítems, pagos mixtos, IGTF, crédito → CXC, descuento automático de stock.
3. **Traslados**: emisión, recepción, estados y reporte imprimible (PDF).
4. **Compras y recepción**: carga, recepción parcial, actualización de costo y precio.
5. **Caja y Tesorería**: reutilizando la app v3 (arqueos, ledger bancario, cierre diario).
6. **CXC, devoluciones y saldo a favor.**
7. **Solicitudes de reposición** entre sedes y hacia proveedores.
8. **Reportes / resumen financiero**: por tienda y consolidado; utilidad y pérdida cambiaria.
9. **Usuarios, roles y auditoría.**

---

## 6. Riesgos técnicos de Google Sheets + Apps Script

| Riesgo | Detalle | Mitigación |
|--------|---------|-----------|
| Límite de 10 millones de celdas por libro | Hoy ya hay ~200k filas entre hojas | Archivar el histórico por año en otros libros; quitar hojas duplicadas o "filtradas" |
| Concurrencia | 4 tiendas escribiendo a la vez | `LockService` en cada escritura; correlativos por sede |
| Velocidad de búsqueda | 12k artículos | Cargar el catálogo en `CacheService` o en el navegador y filtrar del lado del cliente |
| 6 min por ejecución / cuotas diarias | Reportes pesados | Reportes precalculados con disparadores nocturnos |
| Sin modo offline | Si cae el internet de una tienda | Definir un procedimiento de contingencia |

Si el volumen crece mucho, la misma interfaz puede migrar después a una BD real (la opción PostgreSQL + IP pública que planteó Gemini).

---

## 7. Requisitos de la reunión 1 (video + transcripción)

Fuente: [transcripción](../audio/transcripción-de-reunión---desarrollo-de-sistema.md) + capturas en `capturas/tMMSS.jpg` (MMSS = minuto y segundo del video).
Participantes: **Edgar** (procesos de negocio, "gerente de prompt"), **Tío / José Miguel** (prototipo e integración), **Kelly** (pruebas, inventario), **Papá**, **Omar** (desarrollador del sistema de ventas actual en C#).

### 7.1 Acuerdos y decisiones

| Tiempo | Acuerdo |
|--------|---------|
| 36:39 – 40:55 | **Un solo sistema integrado** (ventas + inventario + compras), con la información en tiempo real y sin actualizar dos sistemas. Base de datos: **Google Sheets + scripts** (propuesta del Tío, apoyada por Edgar). |
| 46:15 – 46:45 | El **sistema gerencial** (utilidad real en **USD**) y el **sistema contable/fiscal** (en Bs.) **siempre estarán separados**. Este ERP es el gerencial. |
| 55:35 | El Tío monta en unos días un **layout** para revisarlo. |
| 55:55 | Primer módulo: **Inventario**, con **kárdex y trazabilidad obligatoria** en cualquier ajuste o traslado. Edgar enviará capturas del sistema de Omar. |
| 56:35 | **Cada usuario con su nombre propio** (no se comparten usuarios) para tener trazabilidad. |
| 56:45 | Parámetros generales: usuarios separados · búsqueda concatenada `*` · **100% configurable** · escalable (12.000+ artículos). |
| 56:45 | Construcción **módulo por módulo, probando cada uno**: Inventario (lo prueba Kelly) → Ventas → Bancos. |

### 7.2 Requisitos por módulo

**Inventario** (11:06 – 12:36; capturas `t0840`, `t1040`, `t1110`)
- El buscador muestra **en qué tienda está** el artículo y cuántas unidades hay: columnas BQ · AV · SJ · BQO, precio $ y Bs.
- **Kárdex** de movimientos por producto.
- **Ajustes** solo como **positivo o negativo**, con **justificación obligatoria** y **autorización** de un supervisor (aprobar o rechazar).
- Traslados entre tiendas con trazabilidad (quién, cuándo, origen y destino).

**Ventas / Notas de entrega** (12:36 – 13:55; sistema de Omar 20:03 – 29:18; capturas `t1150`, `t2050`–`t2650`)
- **Descuento** por producto o sobre la nota completa.
- **Modificar la nota** si se convirtió a factura (registrar el número de factura).
- Del sistema de Omar (referencia de experiencia de uso que ya conoce el equipo):
  - Login con usuario y contraseña; **modo oscuro**.
  - Búsqueda `SENS*LEVA*ARAUCA` en una lista con foto, color de marca o proveedor, código, aplicación, disponibilidad y precio $; paginación de 10, 25 o 50 filas.
  - **Resumen de venta** fijo abajo: cantidad ±, Bs. y $, y "Aplicar a toda la orden" (vehículo/aplicación).
  - Botones **Copiar WhatsApp**, **Generar presupuesto** y **Proceder al pago**.
  - Asistente de cobro en 3 pasos: **Cliente** (tipo de documento V/J…, cédula con búsqueda automática, nombre, teléfono, tipo de contribuyente: Persona natural / Contribuyente especial / Empresa) → **Pagos / cobro mixto** → **Confirmar** → Procesar venta.
  - **Modificar nota** (`/notas/{id}/modificar`): agregar o quitar artículos, cambiar cliente, formas de pago (por ejemplo PDV B), "mover pago", total de la nota contra total pagado.
  - **Consultar notas**: filtros por sucursal, número de nota, cédula/RIF y rango de fechas; tarjetas con número, cliente, cantidad de artículos y monto.
- Hoy en el sistema de Omar **no se cargan compras**: el inventario de compras se sigue alimentando por Excel (30:49).

**Compras y vencimientos** (06:42; captura `t0650`)
- Compras a crédito, contado o en consignación; vencimiento; edición con firma ORIGINAL/MODIFICADO.
- Reemplaza el reporte manual o aislado de compras.
- **Checklist de verificación de conciliaciones** (ya probado y "funciona genial").

**CXC y límites** (08:03; captura `t0720`)
- **Límite de crédito por cliente** fijado por el administrador o el gerente (no por el vendedor), por ejemplo un máximo de $500.
- Considerar a los clientes con **retraso continuo**.
- Vista: RIF/CI, cliente, límite $, saldo $, disponible $/Bs.

**Bancos y conciliación** (08:33)
- Registrar en cada Zelle o transferencia **quién envía y a quién se envía**.
- Poder trasladar la cobranza directamente a un **pago a proveedores**.

**BI, reportes y trazabilidad** (09:04; captura `t0810`)
- Indicadores: valor del inventario, compras registradas, unidades trasladadas, transacciones modificadas.
- **Constructor de reportes** (escoger módulo y campos).
- **Traza de auditoría**: fecha y hora, módulo, estatus (ORIGINAL/MODIFICADO), usuario y detalle.
- Reportes **precisos**, no aproximados (hoy Edgar aplica un reparto 70/30, 46:45).

**Configuración, usuarios y empresas** (10:35; capturas `t0920`, `t1000`)
- Roles con acceso por módulo, permiso para modificar transacciones (con firma MODIFICADO) y acceso a reportes BI.
- **Acceso por empresa o tienda**: hay usuarios que no deben ver las otras tiendas.

**Caja y tesorería** (13:55, 52:10 – 54:34; capturas `t1240`, `t5440`)
- App v3 de Edgar: usuario Caja y usuario Maestro, **apertura diaria**, arqueo por denominación (USD y Bs.), aportes de socios y egresos de caja, ventas y transacciones, cuadre de punto de venta, PDF de cierre diario. Muestra tasa BCV, Euro e **implícita**.
- Excel diario de Edgar (`09- SEPTIEMBRE 2026.xlsx`): movimientos por banco y cuenta (jurídicas/personales, %), caja dólar y caja bolívares (vuelto, apertura, cierre), ingresos y egresos, **devoluciones / pérdida**, **saldo a favor del cliente**, **deliveries**, total de ventas Bs./$, **venta a tasa implícita**, **relación dólar/Bs.**, **relación factura/nota**.

### 7.3 Observaciones fiscales (42:55 – 46:45)
- Papá plantea que son **4 empresas independientes**: ¿un traslado es una venta o una transferencia sin rentabilidad?
- Edgar responde que fiscalmente no incide, pero entre empresas se puede generar una **CXC/CXP interempresa** para el control.
- En una fiscalización el SENIAT revisa el **inventario (art. 177)**: que las compras coincidan con las entradas y que los gastos no superen los ingresos.

### 7.4 Lo que NO aparece en la transcripción
- **La fórmula de precio** (REPOSICION · IMPLICITO · MARGEN · IVA) y la diferencia **NORMAL vs USDT** no se explican en esta reunión. Sigue pendiente (§8, pregunta 6).

### 7.4.1 Fórmula de precio deducida de los datos (CHINOSBD, 15/12/2026, pendiente de validar)

Muestra: artículos con COSTOACT > 1 y PRECIO > 0. Se compararon COSTOREPOSICION/COSTOACT y PRECIO/COSTOREPOSICION por proveedor.

| Proveedor (n) | Config. (REPOS · IMPLÍC · MARGEN · IVA) | Repos./costo real | Precio/repos. más frecuente |
|---|---|---|---|
| KEN (6.714) | 0,9 · 1,15 · 1,5 · 1,16 | **0,90** ✓ | 2,35–2,36 (5.511) · 1,62 (1.079) |
| JUANGAO (1.613) | 1 · 1,15 · 1,4 · 1,16 | **1,40** ✗ | 1,35 (1.510) |
| KUANG D (595) | 1 · 1,15 · 1,5 · 1,16 | 1,00 ✓ | 2,52 (459) · 1,74 (56) |
| KUANG C (403) | 1 · 1,15 · 1,5 · 1,16 | 1,00 ✓ | 2,52 (267) · 1,74 (69) |
| QR (319) | 1 · 1 · 1,5 · 1,16 | 1,00 ✓ | 2,20 (168) · 1,74 (80) |
| AUTOFRANCE (351) | 1,15 · 1 · 1,5 · 1,16 | **1,20** ✗ | 1,74 (343) |
| JL DIESEL (210) | 1 · 1,15 · 1,5 · 1,16 | 1,00 ✓ | 1,74 (200) |
| 4K (207) | 1 · 1,15 · 1,5 · 1,16 | **1,30** ✗ | 1,74 (205) |

Lectura:
- **Costo de reposición = COSTOACT × REPOSICION** se cumple en KEN, KUANG, QR y JL DIESEL. En JUANGAO (1,40), AUTOFRANCE (1,20) y 4K (1,30) el factor real **no coincide** con la configuración.
- **1,74 = MARGEN 1,5 × IVA 1,16** y **1,62 = 1,4 × 1,16**: el precio base es `costo reposición × margen × IVA`.
- **IMPLÍCITO 1,15** coincide con la relación tasa implícita / BCV (en la app v3: 55,775 / 48,50 = 1,15).
- Los precios "altos" llevan **un factor adicional** que no está en la configuración: QR 2,20 = 1,74 × **1,267**; KUANG 2,52 = 1,74 × 1,15 × **1,26**; KEN 2,355 = 1,74 × 1,15 × **1,177**.
- Hay **dos grupos de precios por proveedor** (por ejemplo, KUANG con 2,52 y con 1,74): parece que **parte del catálogo no se ha recalculado** con la última regla.
- Configuraciones especiales solo en KEN: **DOLAR** (implícito 0,55) y **USDT** (igual que NORMAL); ORIENTE tiene DOLAR (margen 1,2).

### 7.5 Capturas clave

| Archivo | Qué muestra |
|---------|-------------|
| `t0650.jpg` | Prototipo de Edgar: Compras a proveedores y vencimientos |
| `t0720.jpg` | Prototipo: CXC y límites |
| `t0810.jpg` | Prototipo: BI, constructor de reportes y traza de auditoría |
| `t0840.jpg` | Prototipo: búsqueda multi-tienda con `*` (BQ/AV/SJ/BQO) |
| `t1000.jpg` | Prototipo: empresas/tiendas y roles |
| `t1150.jpg` | Prototipo: Nota de entrega por sede |
| `t1240.jpg` | App v3: Caja y Tesorería, arqueo por denominación |
| `t1405.jpg` | Sistema de Omar: login |
| `t2010.jpg` | Sistema de Omar: búsqueda `SENS*LEVA*ARAUCA` |
| `t2050.jpg` | Sistema de Omar: resumen de venta |
| `t2140.jpg` | Sistema de Omar: asistente de cobro, paso Cliente |
| `t2230.jpg` | Sistema de Omar: asistente de cobro, Confirmar |
| `t2315.jpg` | Sistema de Omar: modificar nota |
| `t2430.jpg` | Sistema de Omar: consulta de notas por sucursal y fechas |
| `t5440.jpg` | Excel de cierre diario de Edgar |

---

## 8. Preguntas abiertas

Respondidas el 15/12/2026:

| # | Pregunta | Respuesta |
|---|----------|-----------|
| 1 | ¿Cuáles son las 4 tiendas? | **AV** Aviadores · **SJ** San Jacinto · **BQ** Barquisimeto Este · **BQO** Barquisimeto Oeste |
| 1b | ¿Qué es PAV? | Equivale a **AV**. En la migración se reemplaza PAV por AV |
| 2 | Roles | Vendedor/Cajero · Almacén · Gerente de tienda · Dueño/Administrador |
| 3 | ¿Hoja actual o nueva? | **Libro nuevo + migración**; "BD RCH Automatizado" queda como respaldo e histórico |
| 3b | ¿Sincronización? | **Migración de una sola vez**, sin sincronización |
| 4 | Hojas filtradas o duplicadas | **No se migran** (NOTAS_FILTRADAS, DETALLE_FILTRADOS, COMPRAS, T_TRASLADO_DETALLE2); el sistema genera los reportes |
| 5 | Código principal | **Código de proveedor** como clave; el **código RCH es opcional** y agrupa equivalentes |
| 6 | Fórmula de precio (CONFIGURACION_PROVEEDOR) y NORMAL vs USDT | **Se explica en el video**: pendiente de la transcripción |
| 7 | Stock en traslados | **Sale de origen al emitir → "en tránsito" → entra en destino al recibir** |
| 8 | Tasa de cambio | **BCV automática** + ajuste manual del administrador |
| 9 | Documentos e impuestos | Notas de entrega · Facturas fiscales · Retenciones de IVA (**sin IGTF**) |
| 9b | Emisión fiscal | Las facturas salen de **otro sistema aparte**; el ERP solo registra su número |
| 10 | Orden de construcción | Inventario/búsqueda `*` → Ventas → Traslados → Compras → Caja (v3) → CXC → Reportes |
| 11 | Servidor IP pública | **Descartado por ahora**; todo en Google |
| 12 | Despliegue | **Archivos locales + clasp** (el usuario inicia sesión en Google una vez) |
| A | ¿Qué hacer con el sistema de ventas C# de Omar? | **Reingeniería dentro del ERP**: se replica su flujo y sus pantallas de venta, y se reemplaza (un solo sistema) |
| B | ¿El traslado genera deuda entre empresas? | **Sí: CXC/CXP interempresa valorada a costo**, sin utilidad |
| C | ¿Cómo obtener la fórmula de precio? | Deducirla de los datos → ver §7.4.1 |
| D | Factor extra en los precios | **Precio manual**: el sistema **sugiere** el precio con la fórmula de configuración, pero **respeta el precio cargado** por artículo |
| E | NORMAL / USDT / DOLAR | **Modalidad de precio según forma de pago**: **NORMAL** = pago en bolívares · **USDT** = pago en cripto · **DOLAR** = pago en efectivo $. Cada proveedor puede tener una configuración distinta por modalidad; si no tiene, se usa NORMAL |

---

## 9. Estructura de carpetas

```
Sistema RCH/
├─ LEEME_INSTALACION.md   pasos para subirlo a Google y arrancarlo
├─ audio/                 audio liviano del video + transcripción
├─ capturas/              fotogramas del video (tMMSS.jpg)
├─ docs/                  esta documentación
├─ referencias/v3/        app Apps Script v3 (Caja y Tesorería) descomprimida
├─ src/                   el sistema (Apps Script): *.gs + Index/Estilos/App.html + appsscript.json
└─ test/                  simulador de Google Sheets, pruebas y demo local (no se sube)
```

---

## 10. Módulo 1: Inventario (versión 0.1.0, 15/12/2026)

### 10.1 Qué incluye

| Función | Detalle |
|---|---|
| Acceso | Usuario y clave **personales**; clave temporal que se cambia obligatoriamente; sesión de 6 h |
| Roles | VENDEDOR, ALMACEN, GERENTE, ADMIN, **editables** (13 permisos) + roles nuevos |
| Tiendas | Acceso por tienda; opción "ver existencias de otras tiendas"; tiendas nuevas desde Configuración |
| Búsqueda `*` | Catálogo completo en el navegador (≈1,4 MB, en caché por versión). Busca en toda la fila o en un campo, sin distinguir mayúsculas ni acentos |
| Existencias | Columnas AV · SJ · BQ · BQO, la tienda activa resaltada y las unidades **en tránsito** |
| Ficha | Precio $ y Bs (tasa del día), costos (según permiso) y **precio sugerido por modalidad** NORMAL/USDT/DOLAR. El precio es **manual** |
| Kárdex | Cada movimiento con tipo, documento, entrada, salida, **saldo**, costo y **usuario** |
| Ajustes | POSITIVO/NEGATIVO + motivo + **justificación obligatoria** → PENDIENTE → **otro** supervisor aprueba o rechaza |
| Traslados | Emitir (sale del origen) → EN TRÁNSITO → Recibir (cuenta física; las diferencias se explican) o Anular. Correlativo por tienda `TR-SJ-000001`. Reporte imprimible o PDF |
| Interempresa | Al recibir un traslado se crea la deuda **destino → origen valorada a costo** |
| Tasa | BCV automática diaria (7 a. m.) + ajuste manual (queda registrado quién lo hizo) |
| Auditoría | Logins (también los fallidos), cambios de artículos y precios, ajustes, traslados, tasa y configuración |
| Configuración | Usuarios, roles y permisos, tiendas (razón social y RIF), precios por proveedor y modalidad, parámetros |

### 10.2 Tablas del libro nuevo

`CONFIG` · `SEDES` · `ROLES` · `USUARIOS` · `PROVEEDORES` · `CONFIG_PRECIO` · `CATEGORIAS` · `ARTICULOS` · `EXISTENCIAS` (una columna por tienda) · `KARDEX` · `MOTIVOS_AJUSTE` · `AJUSTES` + `AJUSTES_DET` · `TRASLADOS` + `TRASLADOS_DET` · `INTEREMPRESA` · `TASAS` · `AUDITORIA`.
Todas las escrituras de stock pasan por una sola función (`moverStock_`) con bloqueo (`LockService`), así que dos tiendas no pueden pisarse.

### 10.3 Pruebas

`test/prueba.js` instala el sistema en un simulador, migra los datos reales (CSV de "BD RCH Automatizado") y verifica 48 casos: permisos, ajustes, traslados con diferencia, interempresa, anulación, kárdex, auditoría y precios sugeridos. **48/48 correctas.** La interfaz se probó con esos datos en el navegador (`test/demo`).

### 10.4 Hallazgos en los datos actuales (para revisar con Kelly)

- **314 existencias negativas** heredadas: se migran tal cual. El sistema impide nuevas salidas que dejen saldo negativo, pero sí permite entradas para corregirlas.
- **1 fila de CHINOSBD sin código**: no se migra.
- **79 códigos repetidos** en la exportación CSV, casi todos con notación científica (`6,13E+11`). Probablemente son códigos numéricos largos que la hoja muestra abreviados. La migración real lee el valor completo, así que la cifra puede bajar. El informe de la migración lista los que queden.
- **No migrados todavía** (son de otros módulos): clientes, notas y ventas, compras y recepción, CXC, devoluciones, solicitudes.

## 11. Módulo 2: Ventas, Compras e interfaz nueva (versión 0.2.0, 15/12/2026)

### 11.1 Decisiones tomadas con el cliente
| Tema | Decisión |
|---|---|
| Colores | Azul marino de la presentación de Edgar (`capturas/t0650.jpg`): `#1e3a5f`; el rojo de la marca solo en logo y alertas |
| Ventas a crédito | Sí, con **límite por cliente** (LIMITE_CREDITO y DIAS_CREDITO; por defecto 15 días) |
| Costo al comprar | **Último costo** (COSTO_ANT ← COSTO_ACT ← costo de la factura) con alerta si el precio queda por debajo del sugerido |
| Entrada de la compra | La mercancía entra a **la tienda que compra** |

### 11.2 Qué incluye
- **Inicio (tablero):** ventas de hoy vs. ayer, ticket promedio, mes vs. mes anterior, utilidad bruta y margen, por cobrar, por pagar, compras del mes, valor del inventario, gráfico de 14 días, pendientes, más vendidos y cobrado hoy por método. Los montos solo los ve quien tiene el permiso `indicadores`; el valor del inventario también exige `ver_costos`.
- **Punto de venta:** búsqueda con `*`, existencia por tienda en cada tarjeta, precio en $ y Bs, pedido con cantidades y descuento por línea y por nota (máximo `DESCUENTO_MAX_PCT`, salvo permiso `descuento_libre`), presupuesto imprimible y texto para WhatsApp.
- **Cobro en 3 pasos:** cliente (V/E/J/G/P, búsqueda por cédula, consumidor final) → pagos mixtos en Bs y $ con conversión, vuelto y aviso de crédito → confirmar. La nota `NE-<TIENDA>-000001` descuenta existencias por el kárdex.
- **Notas de entrega:** filtros por tienda, número, cédula, fechas y estado; detalle con utilidad (si ve costos), impresión, modificación con motivo (factura fiscal, cliente, pagos → firma MODIFICADO), abonos y anulación (devuelve la mercancía).
- **Clientes y cobranza:** cuentas por cobrar agrupadas por cliente con vencidos y abonos; ficha de cliente (límite y días solo con `credito_limite`).
- **Compras:** proveedor, factura, fecha, condición contado/crédito/consignación con vencimiento; costo anterior vs. nuevo con % de variación; comprobante imprimible; lista con traza ORIGINAL/MODIFICADO; edición con motivo; anulación (saca la mercancía).
- **Cuentas por pagar:** total, vencido y por vencer en 7 días; pagos parciales a proveedores.

### 11.3 Archivos nuevos
`Ventas.gs`, `Compras.gs`, `Panel.gs`, `UiInicio.html`, `UiVentas.html`, `UiCompras.html`. Hojas nuevas: METODOS_PAGO, CLIENTES, NOTAS, NOTAS_DET, PAGOS, COMPRAS, COMPRAS_DET, PAGOS_PROVEEDOR.

### 11.4 Pruebas
`node test/prueba.js <carpeta CSV>`: 85/85 verificaciones (secciones 10 a 12: compras y CXP, ventas con crédito y cobranza, tablero y permisos del vendedor). Demo navegable: `node test/armar-demo.js test/demo/estado.js test/demo/demo.html`.

### 11.5 Pendiente de confirmar
- Moneda y nombre de los métodos BANRCH, PROVRCH y PROVERM.
- Texto del pie de la nota de entrega (`NOTA_PIE` en CONFIG).

## 12. Arranque 2027 y prueba en Supabase (22/12/2026)

### 12.1 Decisiones
| Tema | Decisión |
|---|---|
| Inicio de 2027 | Con la información vigente en el ERP de Google Sheets. Supabase se prueba aparte y, si se aprueba, se pasa después con los datos ya limpios. |
| Movimientos de prueba | Se vacían el 31/12, con una copia completa del libro guardada antes. |
| Artículos | Plantilla de Excel validada. |
| Existencia | Conteo físico al 31/12. |
| Deudas de clientes | Documento por documento: notas TIPO `SALDO_INICIAL` a crédito. |
| Deudas con proveedores | Factura por factura, por zona: CXP_DOCS con ORIGEN `SALDO_INICIAL`. |
| Supabase | Plan gratuito, región East US (North Virginia). La cuenta la crea el cliente. |
| Pantallas de la prueba | Búsqueda de artículos, punto de venta, caja y reportes. |

### 12.2 Qué se agregó
- **`src/Arranque.gs`:**
  - Plantillas y `analizarArranque` (analiza o, con `confirmar`, guarda) para ARTICULOS, EXISTENCIA, CLIENTES, CXC y CXP.
  - `resumenVaciado` y `vaciarMovimientos`: solo el administrador, frase VACIAR, copia del libro, existencia en 0 y correlativos por tienda o zona reiniciados.
- **`UiConfig.html`:** pestaña «Arranque 2027», solo para el administrador.
- **`Operaciones.gs`:** el por cobrar incluye las notas `SALDO_INICIAL`.
- **`Panel.gs`:** las ventas del panel solo cuentan TIPO `VENTA`.
- **`supabase/01_esquema.sql`:**
  - Las tablas de la prueba, con RLS.
  - `buscar_articulos` (trigramas, sin acentos).
  - `registrar_venta`, atómica, con bloqueo de existencia.
  - `resumen_caja`, `ventas_por_dia` y `mas_vendidos`.
  - Una sola caja abierta por tienda.
- **`docs/GUIA_SUPABASE.md`:** cómo crear la cuenta y ejecutar el esquema, sin compartir claves.

### 12.3 Pruebas
- Sección 44 de `test/prueba.js`; 522 verificaciones correctas en total.
- El SQL no se pudo ejecutar en este equipo, porque no tiene PostgreSQL. Se valida al correrlo en Supabase.

