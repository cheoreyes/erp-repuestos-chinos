/**
 * ERP Repuestos Chinos v2 — Configuración: usuarios, roles, tiendas y parámetros.
 * Los proveedores se configuran en Catalogo.gs (permiso "proveedores").
 */

function getConfiguracion(token) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  completarConfig_();   // parámetros nuevos de entregas posteriores a la instalación (ej. CEDULA_APP_ID)
  return {
    usuarios: Repo.filas('USUARIOS').map(function (u) {
      return {
        usuario: txt_(u.USUARIO).toUpperCase(), nombre: txt_(u.NOMBRE), rol: txt_(u.ROL), sedes: txt_(u.SEDES),
        verOtras: bool_(u.VER_OTRAS_SEDES), activo: bool_(u.ACTIVO), ultimoAcceso: fechaTxt_(u.ULTIMO_ACCESO),
        creaProductos: txt_(u.CREA_PRODUCTOS).toUpperCase(), modificaProductos: txt_(u.MODIFICA_PRODUCTOS).toUpperCase(),
      };
    }),
    roles: Repo.filas('ROLES').map(function (r) { return { rol: txt_(r.ROL), descripcion: txt_(r.DESCRIPCION), permisos: txt_(r.PERMISOS), tope: num_(r.TOPE_DESCUENTO) }; }),
    sedes: sedes_(),
    parametros: Repo.filas('CONFIG').map(function (c) {
      const secreto = PARAMETROS_SECRETOS.indexOf(txt_(c.CLAVE)) >= 0;
      return { clave: txt_(c.CLAVE), valor: secreto ? '' : txt_(c.VALOR), descripcion: txt_(c.DESCRIPCION), secreto: secreto, guardado: secreto && !!txt_(c.VALOR) };
    }),
    permisosDisponibles: PERMISOS_DISPONIBLES,
    cuentasBanco: cuentasBanco_(),
    puntosVenta: puntosVenta_(),
  };
}

function guardarUsuario(token, d, esNuevo) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  const usuario = txt_(d.usuario).toUpperCase();
  if (!/^[A-Z0-9._-]{3,30}$/.test(usuario)) throw new Error('Usuario inválido: usa 3 a 30 letras, números, punto o guion (nombre propio, ej. KELLY.REYES).');
  if (txt_(d.nombre).split(/\s+/).filter(String).length < 2) throw new Error('Escribe el nombre y apellido de la persona: queda en la auditoría y servirá para las comisiones.');
  const rolesU = rolesLista_(Array.isArray(d.roles) ? d.roles.join(',') : d.rol).filter(function (r, i, l) { return l.indexOf(r) === i; });
  if (!rolesU.length) throw new Error('Marca al menos un rol.');
  rolesU.forEach(function (r) { if (!roles_()[r]) throw new Error('Rol inválido: ' + r + '.'); });
  if (rolesU.indexOf('AUDITOR') >= 0 && rolesU.length > 1) throw new Error('El Auditor es de solo lectura: no se combina con otros roles.');
  const rolTxt = rolesU.join(',');
  const sedes = txt_(d.sedes) || '*';
  return conLock_(function () {
    const u = usuarioFila_(usuario);
    if (esNuevo && u) throw new Error('Ya existe el usuario ' + usuario);
    if (!esNuevo && !u) throw new Error('No existe el usuario ' + usuario);
    const opc = function (v) { v = txt_(v).toUpperCase(); return v === 'SI' || v === 'NO' ? v : ''; };
    const cambios = { NOMBRE: txt_(d.nombre), ROL: rolTxt, SEDES: sedes, VER_OTRAS_SEDES: bool_(d.verOtras), ACTIVO: d.activo === undefined ? true : bool_(d.activo),
      CREA_PRODUCTOS: opc(d.creaProductos), MODIFICA_PRODUCTOS: opc(d.modificaProductos) };
    if (d.clave) {
      if (String(d.clave).length < 6) throw new Error('La clave debe tener al menos 6 caracteres.');
      cambios.CLAVE_HASH = hashClave_(usuario, d.clave);
      cambios.DEBE_CAMBIAR = true;
    } else if (esNuevo) throw new Error('Asigna una clave temporal al usuario nuevo.');
    if (u) Repo.actualizar('USUARIOS', u._fila, cambios);
    else { cambios.USUARIO = usuario; cambios.CREADO = new Date(); Repo.insertar('USUARIOS', [cambios]); }
    const log = JSON.parse(JSON.stringify(cambios)); delete log.CLAVE_HASH;
    auditar_(ses, 'CONFIG', esNuevo ? 'CREAR_USUARIO' : 'EDITAR_USUARIO', usuario, log);
    tocarPermisos_();
    return true;
  });
}

function guardarRol(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  const rol = txt_(d.rol).toUpperCase();
  if (!/^[A-Z_]{3,20}$/.test(rol)) throw new Error('Nombre de rol inválido (solo letras mayúsculas y _).');
  const permisos = (d.permisos || []).filter(function (p) { return p === '*' || PERMISOS_DISPONIBLES[p]; }).join(',');
  const tope = num_(d.tope);
  if (tope < 0 || tope > 100) throw new Error('El tope de descuento debe estar entre 0 y 100 %.');
  conLock_(function () {
    const r = Repo.buscar('ROLES', 'ROL', rol);
    if (rol === 'ADMIN' && permisos !== '*') throw new Error('El rol ADMIN siempre tiene todos los permisos.');
    const cambios = { DESCRIPCION: txt_(d.descripcion), PERMISOS: permisos, TOPE_DESCUENTO: tope };
    if (r) Repo.actualizar('ROLES', r._fila, cambios);
    else { cambios.ROL = rol; Repo.insertar('ROLES', [cambios]); }
  });
  limpiarCaches_();
  auditar_(ses, 'CONFIG', 'GUARDAR_ROL', rol, { permisos: permisos, tope: tope });
  tocarPermisos_();
  return true;
}

/** Crear o editar una tienda. Una tienda nueva crea su columna (almacén) en EXISTENCIAS. */
function guardarSede(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  const codigo = txt_(d.codigo).toUpperCase();
  if (codigo === ALMACEN_TRANSITO) throw new Error('TRANSITO es un almacén reservado del sistema.');
  if (!/^[A-Z0-9]{2,6}$/.test(codigo)) throw new Error('Código de tienda inválido (2 a 6 letras o números).');
  conLock_(function () {
    const s = Repo.buscar('SEDES', 'CODIGO', codigo);
    const cambios = { NOMBRE: txt_(d.nombre), RAZON_SOCIAL: txt_(d.razon), RIF: txt_(d.rif).toUpperCase(), DIRECCION: txt_(d.direccion), ACTIVA: bool_(d.activa), ORDEN: num_(d.orden),
      ZONA: txt_(d.zona).toUpperCase().replace(/\s+/g, ' ') || (s && txt_(s.ZONA)) || ZONAS_INICIALES[codigo] || codigo };
    if (d.pctGastos !== undefined && d.pctGastos !== '') {
      const pg = num_(d.pctGastos);
      if (!(pg >= 0 && pg <= 100)) throw new Error('El % de gastos compartidos va de 0 a 100.');
      cambios.PCT_GASTOS = pg;
    }
    if (s) Repo.actualizar('SEDES', s._fila, cambios);
    else { cambios.CODIGO = codigo; Repo.insertar('SEDES', [cambios]); }
    limpiarCaches_();
    asegurarColumnasAlmacenes_();
  });
  auditar_(ses, 'CONFIG', 'GUARDAR_SEDE', codigo, d);
  return true;
}

function guardarParametro(token, clave, valor) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  const p = Repo.buscar('CONFIG', 'CLAVE', clave);
  if (!p) throw new Error('Parámetro desconocido: ' + clave);
  if (clave === 'PRECIO_DEFECTO') { valor = txt_(valor).toUpperCase(); if (['P1', 'P2', 'AUTO'].indexOf(valor) < 0) throw new Error('Escribe P2 (bolívares a BCV), P1 (divisas) o AUTO.'); }
  if (clave === 'PERMITIR_STOCK_NEGATIVO') { valor = txt_(valor).toUpperCase(); if (['SI', 'NO'].indexOf(valor) < 0) throw new Error('Escribe SI (se puede vender sin existencia) o NO.'); }
  if (clave === 'IMPLICITA_PCT' && !(num_(valor) >= 0 && num_(valor) <= 200)) throw new Error('El porcentaje de la implícita debe estar entre 0 y 200.');
  if (clave === 'TASAS_OBLIGATORIAS') {
    valor = txt_(valor).toUpperCase().split(',').map(function (s) { return s.trim(); }).filter(String);
    if (valor.some(function (s) { return ['BCV', 'EURO', 'USDT'].indexOf(s) < 0; })) throw new Error('Las tasas obligatorias pueden ser BCV, EURO y USDT, separadas por coma.');
    valor = valor.join(',');
  }
  const secreto = PARAMETROS_SECRETOS.indexOf(clave) >= 0;
  if (secreto) valor = txt_(valor).trim();
  const antes = txt_(p.VALOR);
  Repo.actualizar('CONFIG', p._fila, { VALOR: txt_(valor) });
  limpiarCaches_();
  // El valor de un parámetro secreto (token) no queda en la auditoría: solo si se guardó o se borró.
  auditar_(ses, 'CONFIG', 'PARAMETRO', clave, secreto ? { secreto: valor ? 'CAMBIADO' : 'BORRADO' } : { antes: antes, despues: valor });
  return true;
}


/**
 * v3.7 Entrega 8: roles nuevos (Administración y Auditor), nombres (Maestro, Almacenista) y quitar el cobro al Vendedor y la venta
 * al Almacenista. Corre una sola vez, al primer ingreso después de publicar (no hace falta ejecutar instalar).
 */
/** Entrega 17: colores fijos de los proveedores principales (pedido de la tienda). Una sola vez; después se cambian en Proveedores.
 *  El resto de proveedores conserva su color, salvo que repita uno de estos: entonces toma uno de la paleta. */
const COLORES_PROVEEDORES_17 = [['KEN', '#000000'], ['AUTOFRANC', '#4682B4'], ['KUANG D', '#6F2DA8'], ['KUANG C', '#6F2DA8'], ['JL DIESEL', '#777B7E'],
  ['DVL', '#FF2800'], ['TRANSVICTO', '#E07117'], ['OBELISCO', '#9C7D63'], ['FRACO', '#FFA6C9'], ['4K', '#777B7E'], ['DISDENSO', '#E1AD01']];

function colorFijoProveedor_(nombre) {
  nombre = txt_(nombre).toUpperCase();
  const e = COLORES_PROVEEDORES_17.find(function (c) { return nombre === c[0] || (c[0].length >= 9 && nombre.indexOf(c[0]) === 0); });
  return e ? e[1] : '';
}

function asegurarColoresProveedores17_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('COLORES_V17') || !Repo.existe('PROVEEDORES')) return;
  comoSistema_(function () {
    conLock_(function () {
      if (props.getProperty('COLORES_V17')) return;
      const fijos = COLORES_PROVEEDORES_17.map(function (c) { return c[1].toUpperCase(); });
      let n = 0;
      Repo.filas('PROVEEDORES').forEach(function (p) {
        if (!txt_(p.NOMBRE)) return;
        const fijo = colorFijoProveedor_(p.NOMBRE), actual = txt_(p.COLOR).toUpperCase();
        let nuevo = fijo;
        if (!fijo && (!actual || fijos.indexOf(actual) >= 0)) nuevo = COLORES_PROVEEDOR[n++ % COLORES_PROVEEDOR.length];
        if (nuevo && nuevo.toUpperCase() !== actual) Repo.actualizar('PROVEEDORES', p._fila, { COLOR: nuevo });
      });
      props.setProperty('COLORES_V17', new Date().toISOString());
      limpiarCaches_();
    });
  });
}

function asegurarRoles38_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('ROLES_V38') || !Repo.existe('ROLES')) return;
  comoSistema_(function () {
    conLock_(function () {
      if (props.getProperty('ROLES_V38')) return;
      const filas = Repo.filas('ROLES');
      const fila = function (r) { return filas.find(function (x) { return txt_(x.ROL) === r; }); };
      const lista = function (x) { return txt_(x.PERMISOS).split(',').map(function (p) { return p.trim(); }).filter(String); };
      const quitar = function (r, quita, desc) {
        const x = fila(r); if (!x) return;
        const l = lista(x).filter(function (p) { return quita.indexOf(p) < 0; });
        const c = { PERMISOS: l.join(',') };
        if (desc) c.DESCRIPCION = desc;
        Repo.actualizar('ROLES', x._fila, c);
      };
      if (fila('ADMIN')) Repo.actualizar('ROLES', fila('ADMIN')._fila, { DESCRIPCION: 'Maestro (dueño · superusuario)' });
      quitar('VENDEDOR', ['caja', 'cxc'], 'Vendedor (arma la nota y la envía a caja)');
      quitar('ALMACEN', ['venta_crear', 'caja', 'facturar', 'cxc'], 'Almacenista');
      const nuevos = ROLES_INICIALES.filter(function (r) { return (r[0] === 'ADMINISTRACION' || r[0] === 'AUDITOR') && !fila(r[0]); })
        .map(function (r) { return { ROL: r[0], DESCRIPCION: r[1], PERMISOS: r[2], TOPE_DESCUENTO: r[3] }; });
      Repo.insertar('ROLES', nuevos);
      props.setProperty('ROLES_V38', new Date().toISOString());
      limpiarCaches_();
      tocarPermisos_();
    });
  });
}
