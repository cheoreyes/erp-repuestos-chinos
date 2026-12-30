# Prueba de velocidad en Supabase: crear la cuenta y la base de datos

**Objetivo:** medir si la búsqueda de artículos, el punto de venta, la caja y los reportes responden más rápido con una base de datos PostgreSQL (Supabase) que con Google Sheets.

**Lo que no cambia:** el ERP actual sigue funcionando como hoy y es el que se usa desde el 1 de enero de 2027. La prueba va aparte y no toca sus datos.

**Costo:** el plan gratuito alcanza para la prueba.
- Si se pasa a producción, el plan Pro cuesta 25 $ al mes.
- El plan Pro trae respaldos diarios y no se pausa.
- El plan gratuito se pausa después de 7 días sin uso. Se reactiva con un clic en el panel.

---

## 1. Crear la cuenta (lo haces tú, unos 10 minutos)

1. Entra en **supabase.com** y pulsa **Start your project**.
2. Regístrate con el correo de la empresa. Puede ser con Google o con GitHub.
3. Crea una organización:
   - **Name:** Repuestos Chinos.
   - **Plan:** Free.
4. Pulsa **New project** y llénalo así:

   | Campo | Valor |
   |---|---|
   | Name | `erp-rch-prueba` |
   | Database Password | Pulsa **Generate a password** y guárdala en tu gestor de contraseñas. **No me la envíes** y no la escribas en el chat. |
   | Region | **East US (North Virginia)** |
   | Plan | Free |

5. Pulsa **Create new project** y espera 1 o 2 minutos a que diga *Project is ready*.

> **Importante:**
> - No compartas conmigo la contraseña de la base de datos ni la clave **service_role** / **secret**.
> - Más adelante solo necesitaré la **Project URL** y la clave **anon** / **publishable**. Esas dos son públicas por diseño: van dentro de las páginas, y la seguridad la ponen las reglas de la base de datos.

## 2. Crear las tablas (5 minutos)

1. En el panel del proyecto, abre **SQL Editor** y pulsa **New query**.
2. Abre el archivo `supabase/01_esquema.sql` de esta carpeta, copia todo su contenido y pégalo.
3. Pulsa **Run**. Debe decir *Success. No rows returned*.
4. Si sale un error, copia el mensaje rojo y envíamelo. Ese mensaje no contiene claves.
5. En **Table Editor** deben aparecer estas tablas:
   - `sedes`, `perfiles`, `tasas` y `metodos_pago`.
   - `proveedores`, `articulos`, `items`, `existencias` y `kardex`.
   - `clientes`, `cajas`, `notas`, `notas_det` y `pagos`.
   - `correlativos`.

### Qué crea el script

- **Las tablas de la prueba**, con la existencia en una fila por artículo y tienda.
- **`buscar_articulos`**: busca por varias palabras, con o sin acentos, y por código del proveedor. Devuelve la existencia de cada tienda.
- **`registrar_venta`**: guarda la venta completa en una sola operación:
  - Crea la nota, descuenta la existencia, escribe el kárdex y registra los pagos.
  - Si algo falla, no se guarda nada.
  - Si dos vendedores venden la última pieza al mismo tiempo, solo pasa la primera venta.
- **Una sola caja abierta por tienda**, igual que en la versión 3.5.
- **`resumen_caja`, `ventas_por_dia` y `mas_vendidos`**: los reportes de la prueba.
- **Reglas de seguridad (RLS):**
  - Sin sesión no se ve nada.
  - Cada usuario ve las ventas y cajas de sus tiendas.
  - Las ventas solo se pueden escribir con `registrar_venta`.

## 3. Crear los usuarios de la prueba

1. En **Authentication → Users → Add user → Create new user**, crea 2 o 3 usuarios con su correo. Cada persona pone su propia clave.
2. Después ejecuto el paso que les asigna rol y tiendas en la tabla `perfiles`. Para eso solo necesito el correo de cada uno.

## 4. Lo que sigue (lo hago yo cuando me avises)

1. **Copiar los datos del ERP actual a Supabase:** artículos, existencias, clientes, tasas y métodos de pago.
   - Se exportan las hojas a CSV y se importan con **Table Editor → Import data from CSV**.
   - Para la prueba no hace falta copiar las ventas pasadas.
2. **Una página de prueba** con la búsqueda de artículos, el punto de venta, la caja y el reporte del día, conectada a Supabase.
3. **Medición:** el mismo recorrido en el ERP actual y en la prueba, cronometrado desde las tiendas. Por ejemplo, buscar 20 artículos, registrar 10 ventas y ver la caja y el reporte del día. Te entrego una tabla de tiempos.

Con esos números decidimos si vale la pena pasar todo el sistema y cuándo.
