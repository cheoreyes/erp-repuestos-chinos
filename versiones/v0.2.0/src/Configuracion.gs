/**
 * ERP Repuestos Chinos — Configuración: usuarios, roles, sedes, parámetros y precios por proveedor.
 */

function getConfiguracion(token) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  return {
    usuarios: objetos_('USUARIOS').map(function (u) {
      return {
        usuario: txt_(u.USUARIO), nombre: txt_(u.NOMBRE), rol: txt_(u.ROL), sedes: txt_(u.SEDES),
        verOtras: bool_(u.VER_OTRAS_SEDES), activo: bool_(u.ACTIVO), ultimoAcceso: fechaTxt_(u.ULTIMO_ACCESO),
      };
    }),
    roles: objetos_('ROLES').map(function (r) { return { rol: txt_(r.ROL), descripcion: txt_(r.DESCRIPCION), permisos: txt_(r.PERMISOS) }; }),
    sedes: sedes_(),
    parametros: objetos_('CONFIG').map(function (c) { return { clave: txt_(c.CLAVE), valor: txt_(c.VALOR), descripcion: txt_(c.DESCRIPCION) }; }),
    precios: configPrecios_(),
    permisosDisponibles: PERMISOS_DISPONIBLES,
  };
}

function configPrecios_() {
  const prov = {};
  objetos_('PROVEEDORES').forEach(function (p) { prov[String(p.ID)] = txt_(p.NOMBRE); });
  return objetos_('CONFIG_PRECIO').map(function (c) {
    return {
      fila: c._fila, proveedorId: c.PROVEEDOR_ID, proveedor: prov[String(c.PROVEEDOR_ID)] || '?', modalidad: txt_(c.MODALIDAD),
      reposicion: num_(c.REPOSICION), implicito: num_(c.IMPLICITO), margen: num_(c.MARGEN), iva: num_(c.IVA),
    };
  }).sort(function (a, b) { return a.proveedor.localeCompare(b.proveedor) || a.modalidad.localeCompare(b.modalidad); });
}

function guardarUsuario(token, d, esNuevo) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  const usuario = txt_(d.usuario).toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(usuario)) throw new Error('Usuario inválido: usa 3 a 30 letras, números, punto o guion (nombre propio, ej. kelly.reyes).');
  if (!txt_(d.nombre)) throw new Error('El nombre completo es obligatorio.');
  if (!roles_()[txt_(d.rol)]) throw new Error('Rol inválido.');
  const sedes = txt_(d.sedes) || '*';
  return conLock_(function () {
    const u = objetos_('USUARIOS').find(function (x) { return txt_(x.USUARIO).toLowerCase() === usuario; });
    if (esNuevo && u) throw new Error('Ya existe el usuario ' + usuario);
    if (!esNuevo && !u) throw new Error('No existe el usuario ' + usuario);
    const cambios = { NOMBRE: txt_(d.nombre), ROL: txt_(d.rol), SEDES: sedes, VER_OTRAS_SEDES: bool_(d.verOtras), ACTIVO: d.activo === undefined ? true : bool_(d.activo) };
    if (d.clave) {
      if (String(d.clave).length < 6) throw new Error('La clave debe tener al menos 6 caracteres.');
      cambios.CLAVE_HASH = hashClave_(usuario, d.clave);
      cambios.DEBE_CAMBIAR = true;
    } else if (esNuevo) throw new Error('Asigna una clave temporal al usuario nuevo.');
    if (u) actualizarFila_('USUARIOS', u._fila, cambios);
    else { cambios.USUARIO = usuario; cambios.CREADO = new Date(); agregar_('USUARIOS', [cambios]); }
    const log = JSON.parse(JSON.stringify(cambios)); delete log.CLAVE_HASH;
    auditar_(ses, 'CONFIG', esNuevo ? 'CREAR_USUARIO' : 'EDITAR_USUARIO', usuario, log);
    return true;
  });
}

function guardarRol(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  const rol = txt_(d.rol).toUpperCase();
  if (!/^[A-Z_]{3,20}$/.test(rol)) throw new Error('Nombre de rol inválido (solo letras mayúsculas y _).');
  const permisos = (d.permisos || []).filter(function (p) { return p === '*' || PERMISOS_DISPONIBLES[p]; }).join(',');
  conLock_(function () {
    const r = objetos_('ROLES').find(function (x) { return txt_(x.ROL) === rol; });
    if (rol === 'ADMIN' && permisos !== '*') throw new Error('El rol ADMIN siempre tiene todos los permisos.');
    if (r) actualizarFila_('ROLES', r._fila, { DESCRIPCION: txt_(d.descripcion), PERMISOS: permisos });
    else agregar_('ROLES', [{ ROL: rol, DESCRIPCION: txt_(d.descripcion), PERMISOS: permisos }]);
  });
  limpiarCaches_();
  auditar_(ses, 'CONFIG', 'GUARDAR_ROL', rol, permisos);
  return true;
}

function guardarSede(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  const codigo = txt_(d.codigo).toUpperCase();
  if (!/^[A-Z0-9]{2,6}$/.test(codigo)) throw new Error('Código de sede inválido (2 a 6 letras o números).');
  conLock_(function () {
    const s = objetos_('SEDES').find(function (x) { return txt_(x.CODIGO) === codigo; });
    const cambios = { NOMBRE: txt_(d.nombre), RAZON_SOCIAL: txt_(d.razon), RIF: txt_(d.rif).toUpperCase(), ACTIVA: bool_(d.activa), ORDEN: num_(d.orden) };
    if (s) actualizarFila_('SEDES', s._fila, cambios);
    else { cambios.CODIGO = codigo; agregar_('SEDES', [cambios]); }
    limpiarCaches_();
    asegurarColumnasSedes_();
  });
  auditar_(ses, 'CONFIG', 'GUARDAR_SEDE', codigo, d);
  return true;
}

function guardarParametro(token, clave, valor) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  const p = objetos_('CONFIG').find(function (x) { return txt_(x.CLAVE) === clave; });
  if (!p) throw new Error('Parámetro desconocido: ' + clave);
  const antes = txt_(p.VALOR);
  actualizarFila_('CONFIG', p._fila, { VALOR: txt_(valor) });
  limpiarCaches_();
  auditar_(ses, 'CONFIG', 'PARAMETRO', clave, { antes: antes, despues: valor });
  return true;
}

function guardarConfigPrecio(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'config');
  const vals = { REPOSICION: num_(d.reposicion), IMPLICITO: num_(d.implicito), MARGEN: num_(d.margen), IVA: num_(d.iva) };
  Object.keys(vals).forEach(function (k) { if (vals[k] <= 0) throw new Error(k + ' debe ser mayor a cero.'); });
  const modalidad = txt_(d.modalidad).toUpperCase();
  conLock_(function () {
    const filas = objetos_('CONFIG_PRECIO');
    const c = filas.find(function (x) { return String(x.PROVEEDOR_ID) === String(d.proveedorId) && txt_(x.MODALIDAD) === modalidad; });
    if (c) actualizarFila_('CONFIG_PRECIO', c._fila, vals);
    else { vals.PROVEEDOR_ID = d.proveedorId; vals.MODALIDAD = modalidad; agregar_('CONFIG_PRECIO', [vals]); }
  });
  auditar_(ses, 'CONFIG', 'CONFIG_PRECIO', d.proveedorId + '/' + modalidad, vals);
  return configPrecios_();
}
