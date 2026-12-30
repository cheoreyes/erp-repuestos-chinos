# Piloto en Supabase: cómo instalarlo

El piloto pasa al proyecto **rch-pruebas** de Supabase la búsqueda de artículos, la venta con cobro, la caja y el reporte de ventas, con el catálogo real (12.202 ítems). Sirve para medir la velocidad. **No toca el ERP de Google Sheets**: el ERP sigue funcionando igual.

Todo se hace en el panel de Supabase (supabase.com → proyecto rch-pruebas). Son unos 20 minutos.

## Paso 1. Crear las tablas, la seguridad y las funciones

1. En el menú de la izquierda, abre **SQL Editor** y pulsa **New query**.
2. Abre el archivo `01_tablas.sql` con el Bloc de notas, copia todo, pégalo y pulsa **Run**. Debe decir *Success. No rows returned*.
3. Repite lo mismo con `02_seguridad.sql` y luego con `03_funciones.sql`, en ese orden y en una consulta nueva cada uno.

Si Supabase muestra un aviso de que la consulta tiene operaciones destructivas, acepta: solo afecta al proyecto de pruebas.

## Paso 2. Importar el catálogo (4 archivos CSV)

En el menú de la izquierda, abre **Table Editor**. Para cada tabla, **en este orden**:

| Orden | Tabla | Archivo |
|---|---|---|
| 1 | proveedores | `datos/1_proveedores.csv` |
| 2 | articulos | `datos/2_articulos.csv` |
| 3 | items | `datos/3_items.csv` |
| 4 | existencias | `datos/4_existencias.csv` |

1. Elige la tabla en la lista.
2. Pulsa **Insert → Import data from CSV**.
3. Arrastra el archivo, revisa que las columnas coincidan y pulsa **Import data**.

El orden importa: cada tabla necesita la anterior.

## Paso 3. Preparar la búsqueda

En **SQL Editor**, ejecuta `05_despues_de_cargar.sql`. Al final debe mostrar **86 proveedores, 11910 artículos, 12202 ítems y 15301 existencias**. Si algún número no coincide, avísame antes de seguir.

## Paso 4. Usuarios de prueba

1. Ve a **Authentication → Sign In / Providers** (o *Providers → Email*) y **desactiva «Allow new users to sign up»**. Así nadie puede crearse una cuenta por su cuenta.
2. Ve a **Authentication → Users → Add user → Create new user** y crea estos 4 usuarios, con **Auto Confirm User** marcado:
   - `admin@rch-piloto.test`: ve todo (las 4 tiendas, costos y reportes).
   - `gerente.bq@rch-piloto.test`: Barquisimeto Este y Oeste, con costos y reportes.
   - `asistente.av@rch-piloto.test`: Aviadores; abre la caja, cobra y cambia las tasas.
   - `vendedor.av@rch-piloto.test`: Aviadores; solo busca.

   Ponle a cada uno una **clave de prueba** de al menos 6 caracteres. No uses claves reales.
3. En **SQL Editor**, ejecuta `06_usuarios.sql`. Debe mostrar los 4 usuarios con sus roles.

## Paso 5. Probar

1. Abre `piloto.html` con doble clic (Chrome o Edge).
2. Entra con la parte antes de la @ (`asistente.av`, `admin`…) y su clave.
3. Prueba:
   - **Caja:** abre la caja de la tienda.
   - **Vender:** busca (por ejemplo, «bomba aceite tiggo»), toca los artículos, elige Precio 1 o Precio 2, pon el pago («Resto» completa lo que falta) y pulsa **Cobrar**.
   - **Caja:** escribe lo contado y cierra.
   - **Reportes** (admin o gerente): ventas por día, tienda, método y los más vendidos.

El cuadro **Velocidad** (abajo a la derecha) muestra cuánto tarda cada operación, con la ida y vuelta por internet:
- Verde: menos de 0,4 s.
- Ámbar: hasta 1,2 s.
- Rojo: más de 1,2 s.

Compáralo con lo que tarda hoy lo mismo en el ERP de Sheets.

## Qué no incluye el piloto

Pedidos en espera («Enviar a caja»), facturas fiscales, crédito y cuentas por cobrar, devoluciones, compras, traslados, bancos, delivery e impresión. Esos módulos se pasan después, uno por uno, si el piloto convence.

## Seguridad

- La clave *publishable* que va dentro de `piloto.html` es pública. Sola no permite ver nada: hay que entrar con usuario y clave.
- Nadie escribe directo en las tablas. Las ventas, las cajas y las tasas pasan por funciones que revisan el permiso y la tienda de cada usuario.
- El vendedor no ve costos. Un gerente de Barquisimeto no ve las ventas de Maracay.
- No compartas la contraseña de la base de datos ni la clave *secret*.
