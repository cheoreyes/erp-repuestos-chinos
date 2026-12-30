-- SOLO PARA EL PROYECTO DE PRUEBAS (rch-pruebas). Borra todo el ERP (esquema erp) para instalarlo de nuevo.
-- No toca las tablas del piloto (esquema public). Después de esto, ejecutar 01_esquema.sql.
drop schema if exists erp cascade;
