/**
 * ERP Repuestos Chinos v3.3 — Operaciones: apertura del mes (días hábiles, metas de venta y utilidad por tienda,
 * tope de gastos por categoría y zona), cierre del mes (foto de los totales; no bloquea), resumen anual,
 * estado financiero, proyecciones a 3 meses y diferencial cambiario (BCV contra implícita).
 * Montos en dólares.
 */

const PERIODO_RE = /^\d{4}-\d{2}$/;
function exigirPeriodo_(p) { p = txt_(p); if (!PERIODO_RE.test(p)) throw new Error('Periodo inválido (aaaa-mm).'); return p; }
function rangoPeriodo_(p) {
  const y = Number(p.slice(0, 4)), m = Number(p.slice(5, 7));
  const ult = new Date(y, m, 0).getDate();
  return { desde: p + '-01', hasta: p + '-' + ('0' + ult).slice(-2), dias: ult };
}
function periodoMas_(p, k) { const d = new Date(Number(p.slice(0, 4)), Number(p.slice(5, 7)) - 1 + k, 1); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2); }
/** Lunes a sábado del mes (los días hábiles por defecto). hastaDia: contar solo hasta ese día del mes. */
function lunesASabado_(p, hastaDia) {
  const r = rangoPeriodo_(p);
  let n = 0;
  for (let d = 1; d <= Math.min(r.dias, hastaDia || r.dias); d++) if (new Date(Number(p.slice(0, 4)), Number(p.slice(5, 7)) - 1, d).getDay() !== 0) n++;
  return n;
}
/** Días hábiles ya transcurridos del mes, en proporción a los días hábiles cargados. */
function habilesTranscurridos_(p, habiles) {
  const hoy = diaISO_(new Date());
  const r = rangoPeriodo_(p);
  if (hoy > r.hasta) return habiles;
  if (hoy < r.desde) return 0;
  const total = lunesASabado_(p);
  return total ? redondear_(habiles * lunesASabado_(p, Number(hoy.slice(8, 10))) / total, 1) : 0;
}
/** Lunes de la semana de una fecha, 'yyyy-mm-dd'. */
function lunesDe_(f) {
  const d = fechaDia_(diaISO_(f));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return diaISO_(d);
}

/* ───────────── Métricas de un período (sin control de permisos: lo hacen las funciones públicas) ───────────── */

const METRICAS_CERO = function () {
  return { notas: 0, ventas: 0, iva: 0, ventaSinIva: 0, utilidad: 0, costo: 0, credito: 0, devoluciones: 0, cobrado: 0,
    OPERATIVO: 0, FINANCIERO: 0, PERSONAL: 0, INVERSION: 0, POR_COBRAR: 0, TERCEROS: 0, compras: 0, perdidas: 0 };
};

/** {sede: métricas} de ventas, utilidad, gastos, compras, cobros y pérdidas entre desde y hasta. */
function metricasPeriodo_(desde, hasta, enSede, k) {
  k = k || function () { return 1; };
  const dentro = function (f) { const d = diaISO_(f); return d >= desde && d <= hasta; };
  const m = {};
  const de = function (s) { s = txt_(s); return m[s] = m[s] || METRICAS_CERO(); };
  Repo.filas('NOTAS').forEach(function (n) {
    if (!notaVendida_(n) || !enSede(n.SEDE) || !dentro(n.FECHA)) return;
    const x = de(n.SEDE), kf = k(n.FECHA), iva = num_(n.IVA_USD) * kf, u = (num_(n.UTILIDAD_REAL) * kf) - iva;
    x.notas++; x.ventas += num_(n.TOTAL_USD) * kf; x.iva += iva; x.utilidad += u;
    if (txt_(n.CONDICION) === 'CREDITO') x.credito += num_(n.TOTAL_USD) * kf;
  });
  Repo.filas('DEVOLUCIONES').forEach(function (d) {
    if (!num_(d.ID) || !enSede(d.SEDE) || !dentro(d.FECHA)) return;
    const x = de(d.SEDE);
    x.ventas += num_(d.DIFERENCIA) * k(d.FECHA); x.utilidad += num_(d.UTILIDAD_DELTA) * k(d.FECHA); x.devoluciones++;
  });
  Repo.anuales('PAGOS').forEach(function (h) {
    Repo.filas(h).forEach(function (p) { if (p.ESTADO === 'ACTIVO' && enSede(p.SEDE) && dentro(p.FECHA)) de(p.SEDE).cobrado += num_(p.MONTO_USD) * k(p.FECHA); });
  });
  const gastos = {};
  Repo.filas('GASTOS').forEach(function (g) { if (num_(g.ID) && txt_(g.ESTADO) !== 'ANULADO' && dentro(g.FECHA)) gastos[num_(g.ID)] = { nat: txt_(g.NATURALEZA) || 'OPERATIVO', k: k(g.FECHA) }; });
  Repo.filas('GASTOS_REPARTO').forEach(function (r) {
    const gx = gastos[num_(r.GASTO_ID)];
    if (!gx || !enSede(r.SEDE)) return;
    de(r.SEDE)[gx.nat] += num_(r.MONTO_USD) * gx.k;
  });
  Repo.filas('COMPRAS').forEach(function (c) {
    if (txt_(c.ESTADO) === 'ANULADA' || !enSede(c.SEDE) || !dentro(c.FECHA)) return;
    de(c.SEDE).compras += num_(c.TOTAL) * k(c.FECHA);
  });
  // Pérdidas: ajustes de clase PERDIDA, garantías rechazadas y piezas dañadas de clientes.
  Repo.filas('AJUSTES').forEach(function (a) {
    if (a.ESTADO === 'APROBADO' && txt_(a.CLASE) === 'PERDIDA' && enSede(a.SEDE) && dentro(a.FECHA_RESUELTO || a.FECHA)) de(a.SEDE).perdidas += Math.abs(num_(a.TOTAL_COSTO)) * k(a.FECHA_RESUELTO || a.FECHA);
  });
  Repo.filas('GARANTIAS').forEach(function (g) {
    if (g.ESTADO === 'RECHAZADA' && enSede(g.SEDE) && g.FECHA_RESUELTO && dentro(g.FECHA_RESUELTO)) de(g.SEDE).perdidas += num_(g.CANTIDAD) * num_(g.COSTO) * k(g.FECHA_RESUELTO);
  });
  const devs = {};
  Repo.filas('DEVOLUCIONES').forEach(function (d) { if (num_(d.ID) && enSede(d.SEDE) && dentro(d.FECHA)) devs[num_(d.ID)] = { s: txt_(d.SEDE), k: k(d.FECHA) }; });
  Repo.filas('DEVOLUCIONES_DET').forEach(function (x) {
    const dv = devs[num_(x.DEVOLUCION_ID)];
    if (dv && x.SENTIDO === 'DEVUELTO' && x.DESTINO === 'PERDIDA') de(dv.s).perdidas += num_(x.CANTIDAD) * num_(x.COSTO_UNIT) * dv.k;
  });
  Object.keys(m).forEach(function (s) { cerrarMetricas_(m[s]); });
  return m;
}
function cerrarMetricas_(x) {
  Object.keys(x).forEach(function (k) { if (typeof x[k] === 'number' && k !== 'notas' && k !== 'devoluciones') x[k] = redondear_(x[k]); });
  x.ventaSinIva = redondear_(x.ventas - x.iva);
  x.costo = redondear_(x.ventaSinIva - x.utilidad);
  x.margen = x.ventaSinIva ? redondear_(x.utilidad / x.ventaSinIva * 100, 1) : 0;
  x.resultado = redondear_(x.utilidad - x.OPERATIVO - x.FINANCIERO - x.perdidas);
  return x;
}
function sumarMetricas_(lista) {
  const t = METRICAS_CERO();
  lista.forEach(function (x) { Object.keys(t).forEach(function (k) { t[k] += num_(x[k]); }); });
  return cerrarMetricas_(t);
}

/** Posición a hoy por tienda: inventario al Costo 1, cuentas por cobrar a clientes, gastos por pagar y cuentas entre tiendas. */
function posicionSedes_(enSede) {
  const p = {};
  const de = function (s) { s = txt_(s); return p[s] = p[s] || { inventario: 0, unidades: 0, porCobrar: 0, gastosPorPagar: 0, debeATiendas: 0, leDebenTiendas: 0 }; };
  const costos = {};
  Repo.filas('ITEMS').forEach(function (i) { costos[num_(i.ID)] = num_(i.COSTO_1); });
  const v = Repo.hoja('EXISTENCIAS').getDataRange().getValues();
  const h = v.shift().map(String);
  h.forEach(function (s, j) {
    if (!j || !s) return;
    const sede = s === ALMACEN_TRANSITO ? ALMACEN_TRANSITO : s;
    if (sede !== ALMACEN_TRANSITO && !enSede(sede)) return;
    v.forEach(function (r) { const q = num_(r[j]); if (q > 0) { const x = de(sede); x.unidades += q; x.inventario += q * (costos[num_(r[0])] || 0); } });
  });
  Repo.filas('NOTAS').forEach(function (n) {
    if ((n.TIPO === 'VENTA' || n.TIPO === 'SALDO_INICIAL') && n.ESTADO === 'CREDITO' && num_(n.SALDO_USD) > 0 && enSede(n.SEDE)) de(n.SEDE).porCobrar += num_(n.SALDO_USD);
  });
  Repo.filas('GASTOS').forEach(function (g) {
    if (txt_(g.ESTADO) !== 'PENDIENTE') return;
    leerReparto_(g.REPARTO).forEach(function (r) { if (enSede(r.sede)) de(r.sede).gastosPorPagar += num_(g.SALDO) * r.pct / 100; });
  });
  Repo.filas('INTEREMPRESA').forEach(function (x) {
    if (txt_(x.ESTADO) !== 'PENDIENTE') return;
    if (enSede(x.SEDE_DEUDORA)) de(x.SEDE_DEUDORA).debeATiendas += num_(x.MONTO_USD);
    if (enSede(x.SEDE_ACREEDORA)) de(x.SEDE_ACREEDORA).leDebenTiendas += num_(x.MONTO_USD);
  });
  Object.keys(p).forEach(function (s) { Object.keys(p[s]).forEach(function (k) { p[s][k] = redondear_(p[s][k]); }); });
  return p;
}
/** Posición a hoy por zona: proveedores (neto del saldo a favor), préstamos recibidos y dados. */
function posicionZonas_(zonas) {
  const p = {};
  zonas.forEach(function (z) { p[z] = { proveedores: 0, proveedoresAFavor: 0, prestamosRecibidos: 0, interesesPorPagar: 0, prestamosDados: 0 }; });
  Repo.filas('CXP_DOCS').forEach(function (d) { const z = p[txt_(d.ZONA)]; if (z && txt_(d.ESTADO) !== 'ANULADO') z.proveedores += num_(d.SALDO); });
  Repo.filas('CXP_ABONOS').forEach(function (a) { const z = p[txt_(a.ZONA)]; if (z && txt_(a.ESTADO) !== 'ANULADO') z.proveedoresAFavor += num_(a.SIN_APLICAR); });
  const movs = {};
  Repo.filas('PRESTAMOS_MOVS').forEach(function (m) { (movs[num_(m.PRESTAMO_ID)] = movs[num_(m.PRESTAMO_ID)] || []).push(m); });
  Repo.filas('PRESTAMOS').forEach(function (x) {
    const z = p[txt_(x.ZONA)];
    if (!z || txt_(x.ESTADO) !== 'ACTIVO') return;
    const c = calculoPrestamo_(x, (movs[num_(x.ID)] || []).sort(function (a, b) { return fecha_(a.FECHA) - fecha_(b.FECHA); }), new Date());
    if (txt_(x.TIPO) === 'RECIBIDO') { z.prestamosRecibidos += c.saldo; z.interesesPorPagar += Math.max(0, c.interesPendiente); }
    else z.prestamosDados += c.saldo + Math.max(0, c.interesPendiente);
  });
  Object.keys(p).forEach(function (z) { Object.keys(p[z]).forEach(function (k) { p[z][k] = redondear_(p[z][k]); }); });
  return p;
}
/** Flujo por zona en el período: pagos a proveedores, gastos pagados y préstamos (entradas y salidas). */
function flujoZonas_(desde, hasta, zonas, k) {
  k = k || function () { return 1; };
  const dentro = function (f) { const d = diaISO_(f); return d >= desde && d <= hasta; };
  const p = {};
  zonas.forEach(function (z) { p[z] = { pagosProveedores: 0, gastosPagados: 0, prestamosRecibidos: 0, prestamosPagados: 0, prestamosDados: 0, prestamosCobrados: 0 }; });
  Repo.filas('CXP_ABONOS').forEach(function (a) {
    const z = p[txt_(a.ZONA)];
    if (z && txt_(a.TIPO) === 'PAGO' && txt_(a.ESTADO) !== 'ANULADO' && dentro(a.FECHA)) z.pagosProveedores += num_(a.MONTO_USD) * k(a.FECHA);
  });
  const gz = {};
  Repo.filas('GASTOS').forEach(function (g) { if (txt_(g.ESTADO) !== 'ANULADO') gz[num_(g.ID)] = txt_(g.ZONA); });
  Repo.filas('GASTOS_PAGOS').forEach(function (x) {
    const z = p[gz[num_(x.GASTO_ID)]];
    if (z && txt_(x.ESTADO) === 'ACTIVO' && dentro(x.FECHA)) z.gastosPagados += num_(x.MONTO_USD) * k(x.FECHA);
  });
  const pr = {};
  Repo.filas('PRESTAMOS').forEach(function (x) { if (txt_(x.ESTADO) !== 'ANULADO') pr[num_(x.ID)] = x; });
  Repo.filas('PRESTAMOS_MOVS').forEach(function (m) {
    const x = pr[num_(m.PRESTAMO_ID)], z = x && p[txt_(x.ZONA)];
    if (!z || txt_(m.ESTADO) !== 'ACTIVO' || !dentro(m.FECHA)) return;
    const rec = txt_(x.TIPO) === 'RECIBIDO';
    if (m.TIPO === 'DESEMBOLSO') z[rec ? 'prestamosRecibidos' : 'prestamosDados'] += num_(m.MONTO_USD) * k(m.FECHA);
    else z[rec ? 'prestamosPagados' : 'prestamosCobrados'] += num_(m.MONTO_USD) * k(m.FECHA);
  });
  Object.keys(p).forEach(function (z) { Object.keys(p[z]).forEach(function (k) { p[z][k] = redondear_(p[z][k]); }); });
  return p;
}

/* ───────────── Apertura del mes y presupuesto ───────────── */

function periodoFilas_(p) { return Repo.filas('PERIODOS').filter(function (x) { return txt_(x.PERIODO) === p; }); }

/** Lo que se muestra en la pantalla del mes: configuración por tienda, tope de gastos, avance real y estado del cierre. */
function datosMes(token, periodo) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['operaciones', 'reportes']);
  const p = periodo ? exigirPeriodo_(periodo) : diaISO_(new Date()).slice(0, 7);
  const R = rangoPeriodo_(p);
  const sedes = sedes_().filter(function (s) { return s.activa && visibleSede_(ses, s.codigo); });
  const filas = periodoFilas_(p), previas = periodoFilas_(periodoMas_(p, -1));
  const habilesDef = lunesASabado_(p);
  const verU = puede_(ses, 'ver_costos');
  const real = metricasPeriodo_(R.desde, R.hasta, function (s) { return visibleSede_(ses, txt_(s)); });
  const tiendas = sedes.map(function (s) {
    const f = filas.find(function (x) { return txt_(x.SEDE) === s.codigo; });
    const prev = previas.find(function (x) { return txt_(x.SEDE) === s.codigo; });
    const habiles = f ? num_(f.DIAS_HABILES) : prev ? Math.min(num_(prev.DIAS_HABILES), habilesDef) || habilesDef : habilesDef;
    const r = real[s.codigo] || cerrarMetricas_(METRICAS_CERO());
    const trans = habilesTranscurridos_(p, habiles);
    const meta = f ? num_(f.VENTAS_META) : 0;
    const o = { sede: s.codigo, nombre: s.nombre, zona: s.zona, abierto: !!f, estado: f ? txt_(f.ESTADO) : 'SIN_ABRIR',
      diasHabiles: habiles, transcurridos: trans, ventasMeta: meta, utilidadMeta: f ? num_(f.UTILIDAD_META) : 0,
      sugerido: prev ? { ventasMeta: num_(prev.VENTAS_META), utilidadMeta: num_(prev.UTILIDAD_META) } : null,
      ventas: r.ventas, utilidad: r.utilidad, gastos: r.OPERATIVO,
      porDia: trans ? redondear_(r.ventas / trans) : 0, proyeccion: trans ? redondear_(r.ventas / trans * habiles) : 0 };
    o.avance = meta ? redondear_(r.ventas / meta * 100, 1) : null;
    o.esperado = meta && habiles ? redondear_(meta * trans / habiles) : null;
    if (!verU) { delete o.utilidad; delete o.utilidadMeta; }
    return o;
  });
  // Tope de gastos por categoría y zona contra lo real.
  const zonas = zonasVisibles_(ses).map(function (z) { return z.codigo; });
  const pres = Repo.filas('PRESUPUESTO_GASTOS').filter(function (x) { return txt_(x.PERIODO) === p && zonas.indexOf(txt_(x.ZONA)) >= 0; });
  const presPrev = pres.length ? [] : Repo.filas('PRESUPUESTO_GASTOS').filter(function (x) { return txt_(x.PERIODO) === periodoMas_(p, -1) && zonas.indexOf(txt_(x.ZONA)) >= 0; });
  const realCat = {};
  const gs = {};
  Repo.filas('GASTOS').forEach(function (g) {
    if (!num_(g.ID) || txt_(g.ESTADO) === 'ANULADO' || txt_(g.NATURALEZA) !== 'OPERATIVO') return;
    const d = diaISO_(g.FECHA);
    if (d < R.desde || d > R.hasta || zonas.indexOf(txt_(g.ZONA)) < 0) return;
    const k = txt_(g.ZONA) + '|' + txt_(g.CATEGORIA);
    realCat[k] = (realCat[k] || 0) + num_(g.MONTO_USD);
  });
  const cats = {};
  gastoCuentas_().forEach(function (c) { if (c.naturaleza === 'OPERATIVO' && c.activa) cats[c.categoria] = true; });
  pres.concat(presPrev).forEach(function (x) { cats[txt_(x.CATEGORIA)] = true; });
  Object.keys(realCat).forEach(function (k) { cats[k.split('|')[1]] = true; });
  const gastos = [];
  zonas.forEach(function (z) {
    Object.keys(cats).sort().forEach(function (c) {
      const f = pres.find(function (x) { return txt_(x.ZONA) === z && txt_(x.CATEGORIA) === c; });
      const pv = presPrev.find(function (x) { return txt_(x.ZONA) === z && txt_(x.CATEGORIA) === c; });
      const real = redondear_(realCat[z + '|' + c] || 0);
      const tope = f ? num_(f.MONTO) : 0;
      gastos.push({ zona: z, categoria: c, tope: tope, sugerido: pv ? num_(pv.MONTO) : 0, real: real, pct: tope ? redondear_(real / tope * 100, 1) : null });
    });
  });
  const cierre = Repo.filas('CIERRES').find(function (x) { return txt_(x.PERIODO) === p && txt_(x.SEDE) === '*'; });
  return { periodo: p, desde: R.desde, hasta: R.hasta, habilesPorDefecto: habilesDef, tiendas: tiendas, gastos: gastos,
    zonas: zonas.map(function (z) { return { codigo: z, nombre: nombreZona_(z) }; }),
    cerrado: cierre ? { usuario: txt_(cierre.USUARIO), fecha: fechaTxt_(cierre.FECHA) } : null,
    puedeEditar: puede_(ses, 'operaciones'), verUtilidad: verU };
}

/** d {periodo, tiendas: [{sede, diasHabiles, ventasMeta, utilidadMeta}], gastos: [{zona, categoria, monto}], observacion} */
function abrirMes(token, d) {
  const ses = sesion_(token);
  exigir_(ses, 'operaciones');
  d = d || {};
  const p = exigirPeriodo_(d.periodo);
  const R = rangoPeriodo_(p);
  return conLock_(function () {
    const filas = periodoFilas_(p);
    (d.tiendas || []).forEach(function (t) {
      const sede = txt_(t.sede);
      if (!sedes_().some(function (s) { return s.codigo === sede; })) throw new Error('Tienda desconocida: ' + sede);
      if (!tieneSede_(ses, sede)) throw new Error('No puedes cargar el mes de la tienda ' + sede + '.');
      const dias = Math.floor(num_(t.diasHabiles));
      if (dias < 0 || dias > R.dias) throw new Error('Días hábiles de ' + sede + ': de 0 a ' + R.dias + '.');
      if (num_(t.ventasMeta) < 0 || num_(t.utilidadMeta) < 0) throw new Error('Las metas no pueden ser negativas.');
      const fila = { DIAS_HABILES: dias, VENTAS_META: redondear_(num_(t.ventasMeta)), UTILIDAD_META: redondear_(num_(t.utilidadMeta)) };
      const f = filas.find(function (x) { return txt_(x.SEDE) === sede; });
      if (f) Repo.actualizar('PERIODOS', f._fila, fila);
      else Repo.insertar('PERIODOS', [Object.assign(fila, { PERIODO: p, SEDE: sede, ESTADO: 'ABIERTO', ABIERTO_POR: ses.usuario, ABIERTO_EN: new Date(), OBSERVACION: txt_(d.observacion) })]);
    });
    if (d.gastos) {
      reescribirSin_('PRESUPUESTO_GASTOS', Repo.filas('PRESUPUESTO_GASTOS'), function (x) { return txt_(x.PERIODO) === p; });
      const nuevas = d.gastos.filter(function (g) { return num_(g.monto) > 0; }).map(function (g) {
        return { PERIODO: p, ZONA: txt_(g.zona), CATEGORIA: txt_(g.categoria).toUpperCase(), MONTO: redondear_(num_(g.monto)) };
      });
      if (nuevas.length) Repo.insertar('PRESUPUESTO_GASTOS', nuevas);
    }
    auditar_(ses, 'OPERACIONES', 'APERTURA', p, { tiendas: (d.tiendas || []).length, gastos: (d.gastos || []).length });
    return datosMes(token, p);
  });
}

/* ───────────── Cierre del mes ───────────── */

/** Calcula la foto del período: métricas por tienda y total, posición a la fecha del cierre y flujo por zona. */
function fotoPeriodo_(p) {
  const R = rangoPeriodo_(p);
  const todas = function () { return true; };
  const met = metricasPeriodo_(R.desde, R.hasta, todas);
  const pos = posicionSedes_(todas);
  const zonas = zonas_().map(function (z) { return z.codigo; });
  const config = {};
  periodoFilas_(p).forEach(function (x) { config[txt_(x.SEDE)] = { diasHabiles: num_(x.DIAS_HABILES), ventasMeta: num_(x.VENTAS_META), utilidadMeta: num_(x.UTILIDAD_META) }; });
  const sedes = {};
  sedes_().forEach(function (s) {
    const m = met[s.codigo] || cerrarMetricas_(METRICAS_CERO());
    const c = config[s.codigo] || { diasHabiles: 0, ventasMeta: 0, utilidadMeta: 0 };
    sedes[s.codigo] = Object.assign({ zona: s.zona }, m, pos[s.codigo] || {}, c, { porDiaHabil: c.diasHabiles ? redondear_(m.ventas / c.diasHabiles) : 0 });
  });
  const total = sumarMetricas_(Object.keys(sedes).map(function (k) { return sedes[k]; }));
  ['inventario', 'unidades', 'porCobrar', 'gastosPorPagar', 'ventasMeta', 'utilidadMeta'].forEach(function (k) {
    total[k] = redondear_(Object.keys(sedes).reduce(function (s, x) { return s + num_(sedes[x][k]); }, 0));
  });
  total.inventario = redondear_(total.inventario + num_((pos[ALMACEN_TRANSITO] || {}).inventario));
  total.transito = num_((pos[ALMACEN_TRANSITO] || {}).inventario);
  const pz = posicionZonas_(zonas), fz = flujoZonas_(R.desde, R.hasta, zonas);
  const porZona = {};
  zonas.forEach(function (z) { porZona[z] = Object.assign({}, pz[z], fz[z]); });
  ['proveedores', 'proveedoresAFavor', 'prestamosRecibidos', 'interesesPorPagar', 'prestamosDados', 'pagosProveedores', 'gastosPagados'].forEach(function (k) {
    total[k] = redondear_(zonas.reduce(function (s, z) { return s + num_(porZona[z][k]); }, 0));
  });
  return { periodo: p, desde: R.desde, hasta: R.hasta, sedes: sedes, zonas: porZona, total: total, calculado: fechaTxt_(new Date()) };
}

/** Guarda (o vuelve a guardar) la foto del mes. No bloquea las operaciones del mes. */
function cerrarMes(token, periodo) {
  const ses = sesion_(token);
  exigir_(ses, 'operaciones');
  const p = exigirPeriodo_(periodo);
  if (rangoPeriodo_(p).desde > diaISO_(new Date())) throw new Error('El mes ' + p + ' todavía no empieza.');
  return conLock_(function () {
    const f = fotoPeriodo_(p);
    reescribirSin_('CIERRES', Repo.filas('CIERRES'), function (x) { return txt_(x.PERIODO) === p; });
    Repo.insertar('CIERRES', [{ PERIODO: p, SEDE: '*', DATOS: JSON.stringify(f), USUARIO: ses.usuario, FECHA: new Date() }]);
    periodoFilas_(p).forEach(function (x) { Repo.actualizar('PERIODOS', x._fila, { ESTADO: 'CERRADO', CERRADO_POR: ses.usuario, CERRADO_EN: new Date() }); });
    auditar_(ses, 'OPERACIONES', 'CIERRE_MES', p, { ventas: f.total.ventas, utilidad: f.total.utilidad, gastos: f.total.OPERATIVO });
    return resumenCierreMes(token, p);
  });
}

function fotoGuardada_(p) {
  const c = Repo.filas('CIERRES').find(function (x) { return txt_(x.PERIODO) === p && txt_(x.SEDE) === '*'; });
  if (!c) return null;
  try { const f = JSON.parse(txt_(c.DATOS)); f.cerradoPor = txt_(c.USUARIO); f.cerradoEn = fechaTxt_(c.FECHA); return f; } catch (e) { return null; }
}
/** Filtra la foto a lo que el usuario puede ver. */
function fotoVisible_(ses, f) {
  const sedes = {};
  Object.keys(f.sedes).forEach(function (s) { if (visibleSede_(ses, s)) sedes[s] = f.sedes[s]; });
  const zonasV = zonasVisibles_(ses).map(function (z) { return z.codigo; });
  const zonas = {};
  Object.keys(f.zonas || {}).forEach(function (z) { if (zonasV.indexOf(z) >= 0) zonas[z] = f.zonas[z]; });
  const total = Object.keys(sedes).length === Object.keys(f.sedes).length ? f.total : (function () {
    const t = sumarMetricas_(Object.keys(sedes).map(function (k) { return sedes[k]; }));
    ['inventario', 'porCobrar', 'gastosPorPagar', 'ventasMeta', 'utilidadMeta'].forEach(function (k) { t[k] = redondear_(Object.keys(sedes).reduce(function (s, x) { return s + num_(sedes[x][k]); }, 0)); });
    ['proveedores', 'prestamosRecibidos', 'pagosProveedores', 'gastosPagados'].forEach(function (k) { t[k] = redondear_(Object.keys(zonas).reduce(function (s, z) { return s + num_(zonas[z][k]); }, 0)); });
    return t;
  })();
  const r = Object.assign({}, f, { sedes: sedes, zonas: zonas, total: total });
  if (!puede_(ses, 'ver_costos')) {
    [r.total].concat(Object.keys(sedes).map(function (k) { return sedes[k]; })).forEach(function (x) { ['utilidad', 'costo', 'margen', 'resultado', 'utilidadMeta', 'inventario'].forEach(function (k) { delete x[k]; }); });
  }
  if (!puede_(ses, 'gastos_personales')) [r.total].concat(Object.keys(sedes).map(function (k) { return sedes[k]; })).forEach(function (x) { delete x.PERSONAL; });
  return r;
}

/** Resumen del cierre: la foto guardada o, si el mes no se ha cerrado, el cálculo a hoy (preliminar). */
function resumenCierreMes(token, periodo) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['operaciones', 'reportes']);
  const p = exigirPeriodo_(periodo);
  const g = fotoGuardada_(p);
  const f = g || fotoPeriodo_(p);
  const r = fotoVisible_(ses, f);
  r.preliminar = !g;
  r.empresa = config_('EMPRESA_NOMBRE', 'Repuestos Chinos');
  // Gastos por categoría contra el tope.
  const pres = Repo.filas('PRESUPUESTO_GASTOS').filter(function (x) { return txt_(x.PERIODO) === p; });
  const reales = {};
  Repo.filas('GASTOS').forEach(function (x) {
    if (!num_(x.ID) || txt_(x.ESTADO) === 'ANULADO' || txt_(x.NATURALEZA) !== 'OPERATIVO' || !r.zonas[txt_(x.ZONA)]) return;
    const d = diaISO_(x.FECHA);
    if (d < r.desde || d > r.hasta) return;
    const k = txt_(x.ZONA) + '|' + txt_(x.CATEGORIA);
    reales[k] = (reales[k] || 0) + num_(x.MONTO_USD);
  });
  pres.forEach(function (x) { const k = txt_(x.ZONA) + '|' + txt_(x.CATEGORIA); if (r.zonas[txt_(x.ZONA)] && reales[k] === undefined) reales[k] = 0; });
  r.gastosCategoria = Object.keys(reales).map(function (k) {
    const z = k.split('|')[0], c = k.split('|')[1];
    const pr = pres.find(function (x) { return txt_(x.ZONA) === z && txt_(x.CATEGORIA) === c; });
    const tope = pr ? num_(pr.MONTO) : 0;
    return { zona: z, categoria: c, real: redondear_(reales[k]), tope: tope, diferencia: tope ? redondear_(tope - reales[k]) : null };
  }).sort(function (a, b) { return a.zona.localeCompare(b.zona) || b.real - a.real; });
  // E19: el total del mes en Bs a la BCV y en $ a la implícita, cada movimiento con las tasas de su día.
  const enS = function (s) { return !!r.sedes[txt_(s)]; }, FT = factoresTasa_();
  const eqM = function (kf) {
    const t = sumarMetricas_(Object.values(metricasPeriodo_(r.desde, r.hasta, enS, kf)));
    delete t.notas; delete t.devoluciones; delete t.margen;
    if (!puede_(ses, 'ver_costos')) ['utilidad', 'costo', 'resultado'].forEach(function (k) { delete t[k]; });
    if (!puede_(ses, 'gastos_personales')) delete t.PERSONAL;
    return t;
  };
  r.equiv = { bs: eqM(FT.bs), impl: eqM(FT.impl) };
  return r;
}

/** Resumen anual: los 12 meses (foto guardada o cálculo a hoy) y el total del año. */
function resumenCierreAnual(token, anio) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['operaciones', 'reportes']);
  anio = txt_(anio) || diaISO_(new Date()).slice(0, 4);
  if (!/^\d{4}$/.test(anio)) throw new Error('Año inválido.');
  const hoy = diaISO_(new Date()).slice(0, 7);
  const meses = [];
  for (let m = 1; m <= 12; m++) {
    const p = anio + '-' + ('0' + m).slice(-2);
    if (p > hoy) break;
    const g = fotoGuardada_(p);
    const f = fotoVisible_(ses, g || fotoPeriodo_(p));
    meses.push({ periodo: p, cerrado: !!g, total: f.total, sedes: f.sedes });
  }
  const total = sumarMetricas_(meses.map(function (m) { return m.total; }));
  total.ventasMeta = redondear_(meses.reduce(function (s, m) { return s + num_(m.total.ventasMeta); }, 0));
  ['pagosProveedores', 'gastosPagados'].forEach(function (k) { total[k] = redondear_(meses.reduce(function (s, m) { return s + num_(m.total[k]); }, 0)); });
  const ult = meses.length ? meses[meses.length - 1].total : {};
  ['inventario', 'porCobrar', 'proveedores', 'prestamosRecibidos', 'gastosPorPagar'].forEach(function (k) { if (ult[k] !== undefined) total[k] = ult[k]; });
  const sedes = {};
  meses.forEach(function (m) { Object.keys(m.sedes).forEach(function (s) { (sedes[s] = sedes[s] || []).push(m.sedes[s]); }); });
  const porSede = Object.keys(sedes).sort().map(function (s) { return Object.assign({ sede: s }, sumarMetricas_(sedes[s])); });
  if (!puede_(ses, 'ver_costos')) [total].concat(porSede).forEach(function (x) { ['utilidad', 'costo', 'margen', 'resultado'].forEach(function (k) { delete x[k]; }); });
  if (!puede_(ses, 'gastos_personales')) [total].concat(porSede).forEach(function (x) { delete x.PERSONAL; });
  meses.forEach(function (m) { delete m.sedes; });
  return { anio: anio, meses: meses, total: total, porSede: porSede, empresa: config_('EMPRESA_NOMBRE', 'Repuestos Chinos') };
}

/* ───────────── Estado financiero ───────────── */

/** f {desde, hasta, zona}. Resultados y flujo del período; posición a hoy. */
/** E19: factores por fecha para convertir $ a Bs a la BCV (bs) y a $ a la implícita (impl = BCV ÷ implícita del día). */
function factoresTasa_() {
  const T = historialTasas_();
  return {
    bs: function (f) { return T.en(f).bcv || 0; },
    impl: function (f) { const t = T.en(f); return t.bcv && t.impl ? t.bcv / t.impl : 1; },
  };
}
function resultadosFinancieros_(m, dif) {
  const r = {
    ventas: m.ventas, iva: m.iva, ventaNeta: m.ventaSinIva, costo: m.costo, utilidadBruta: m.utilidad, margenBruto: m.margen,
    gastosOperativos: m.OPERATIVO, perdidas: m.perdidas, utilidadOperativa: redondear_(m.utilidad - m.OPERATIVO - m.perdidas),
    gastosFinancieros: m.FINANCIERO, retirosSocios: m.PERSONAL, inversiones: m.INVERSION,
    diferencialGasto: dif.gasto, diferencialIngreso: dif.ingreso,
  };
  r.utilidadNeta = redondear_(m.utilidad - m.OPERATIVO - m.perdidas - m.FINANCIERO - dif.gasto + dif.ingreso);
  r.margenNeto = r.ventaNeta ? redondear_(r.utilidadNeta / r.ventaNeta * 100, 1) : 0;
  return r;
}
function flujoFinanciero_(m, fz, zonas) {
  const sumaZ = function (k) { return redondear_(zonas.reduce(function (s, z) { return s + num_(fz[z][k]); }, 0)); };
  const f = {
    cobrado: m.cobrado, compras: m.compras, pagosProveedores: sumaZ('pagosProveedores'), gastosPagados: sumaZ('gastosPagados'),
    prestamosRecibidos: sumaZ('prestamosRecibidos'), prestamosPagados: sumaZ('prestamosPagados'),
    prestamosDados: sumaZ('prestamosDados'), prestamosCobrados: sumaZ('prestamosCobrados'), ventasCredito: m.credito,
  };
  f.neto = redondear_(f.cobrado + f.prestamosRecibidos + f.prestamosCobrados - f.pagosProveedores - f.gastosPagados - f.prestamosPagados - f.prestamosDados);
  return f;
}

function estadoFinanciero(token, f) {
  const ses = sesion_(token);
  exigir_(ses, 'finanzas');
  f = f || {};
  const R = rangoReporte_(f);
  const zonas = zonasVisibles_(ses).map(function (z) { return z.codigo; }).filter(function (z) { return !f.zona || z === f.zona; });
  const enSede = function (s) { s = txt_(s); return visibleSede_(ses, s) && zonas.indexOf(zonaDeSede_(s)) >= 0; };
  const met = metricasPeriodo_(R.desde, R.hasta, enSede);
  const m = sumarMetricas_(Object.keys(met).map(function (k) { return met[k]; }));
  const pos = posicionSedes_(enSede);
  const ps = Object.keys(pos).filter(function (s) { return s !== ALMACEN_TRANSITO; });
  const sumaPos = function (k) { return redondear_(ps.reduce(function (s, x) { return s + num_(pos[x][k]); }, 0)); };
  const pz = posicionZonas_(zonas), fz = flujoZonas_(R.desde, R.hasta, zonas);
  const sumaZ = function (o, k) { return redondear_(zonas.reduce(function (s, z) { return s + num_(o[z][k]); }, 0)); };
  const transito = f.zona ? 0 : num_((pos[ALMACEN_TRANSITO] || {}).inventario);
  // E18: diferencial cambiario de los egresos en Bs contra la tasa implícita del día (gasto si se pagó por encima, ingreso si por debajo).
  const dif = diferencialEgresos_(R.desde, R.hasta, enSede, zonas);
  const resultados = resultadosFinancieros_(m, dif);
  resultados.diferencial = dif;
  const flujo = flujoFinanciero_(m, fz, zonas);
  // E19: los mismos resultados y flujo en Bs a la BCV y en $ a la implícita, cada movimiento con las tasas de su día.
  const FT = factoresTasa_(), eqDe = function (kf) {
    const me = sumarMetricas_(Object.keys(met).length ? Object.values(metricasPeriodo_(R.desde, R.hasta, enSede, kf)) : []);
    return { resultados: resultadosFinancieros_(me, diferencialEgresos_(R.desde, R.hasta, enSede, zonas, kf)), flujo: flujoFinanciero_(me, flujoZonas_(R.desde, R.hasta, zonas, kf), zonas) };
  };
  const hoyT = historialTasas_().en(new Date());
  const equiv = { bs: eqDe(FT.bs), impl: eqDe(FT.impl), hoy: { bcv: hoyT.bcv || 0, impl: hoyT.impl || 0 } };
  const activos = { inventario: redondear_(sumaPos('inventario') + transito), transito: transito, porCobrarClientes: sumaPos('porCobrar'),
    prestamosDados: sumaZ(pz, 'prestamosDados'), anticiposProveedores: sumaZ(pz, 'proveedoresAFavor') };
  activos.total = redondear_(activos.inventario + activos.porCobrarClientes + activos.prestamosDados + activos.anticiposProveedores);
  const pasivos = { proveedores: sumaZ(pz, 'proveedores'), prestamosRecibidos: sumaZ(pz, 'prestamosRecibidos'), interesesPorPagar: sumaZ(pz, 'interesesPorPagar'),
    gastosPorPagar: sumaPos('gastosPorPagar') };
  pasivos.total = redondear_(pasivos.proveedores + pasivos.prestamosRecibidos + pasivos.interesesPorPagar + pasivos.gastosPorPagar);
  const posicion = { activos: activos, pasivos: pasivos, capitalTrabajo: redondear_(activos.total - pasivos.total),
    entreTiendas: { debe: sumaPos('debeATiendas'), leDeben: sumaPos('leDebenTiendas') } };
  // Por tienda (resultado).
  const porSede = Object.keys(met).sort().map(function (s) {
    const x = met[s];
    return { sede: s, ventaNeta: x.ventaSinIva, utilidadBruta: x.utilidad, margen: x.margen, gastosOperativos: x.OPERATIVO, perdidas: x.perdidas, financiero: x.FINANCIERO,
      utilidadNeta: redondear_(x.utilidad - x.OPERATIVO - x.perdidas - x.FINANCIERO), inventario: num_((pos[s] || {}).inventario), porCobrar: num_((pos[s] || {}).porCobrar) };
  });
  if (!puede_(ses, 'gastos_personales')) { delete resultados.retirosSocios; delete equiv.bs.resultados.retirosSocios; delete equiv.impl.resultados.retirosSocios; }
  return { desde: R.desde, hasta: R.hasta, zona: f.zona || '', resultados: resultados, flujo: flujo, posicion: posicion, porSede: porSede, equiv: equiv,
    empresa: config_('EMPRESA_NOMBRE', 'Repuestos Chinos'), emitido: fechaTxt_(new Date()) };
}

/* ───────────── Proyecciones (3 meses) ───────────── */

/**
 * Proyección del mes en curso y los dos siguientes. f {zona, sede}.
 * Ventas: venta por día hábil de los últimos meses (ponderada a lo reciente) × tendencia × estacionalidad (si hay el mismo mes
 * del año anterior) × días hábiles del mes (los cargados en la apertura o lunes a sábado).
 * Gastos: promedio de los últimos 3 meses o los gastos fijos activos, lo que sea mayor.
 * Por cobrar y por pagar: lo que vence en cada mes según las fechas de vencimiento, más lo que se espera generar.
 */
function proyecciones(token, f) {
  const ses = sesion_(token);
  exigir_(ses, 'finanzas');
  f = f || {};
  const hoyISO = diaISO_(new Date()), actual = hoyISO.slice(0, 7);
  const zonas = zonasVisibles_(ses).map(function (z) { return z.codigo; }).filter(function (z) { return !f.zona || z === f.zona; });
  const enSede = function (s) { s = txt_(s); return visibleSede_(ses, s) && zonas.indexOf(zonaDeSede_(s)) >= 0 && (!f.sede || s === f.sede); };
  const sedesSel = sedes_().filter(function (s) { return s.activa && enSede(s.codigo); }).map(function (s) { return s.codigo; });
  // Historia mensual (hasta 24 meses).
  const hist = [];
  for (let k = -24; k <= 0; k++) {
    const p = periodoMas_(actual, k), R = rangoPeriodo_(p);
    const mm = metricasPeriodo_(R.desde, R.hasta, enSede);
    const t = sumarMetricas_(Object.keys(mm).map(function (s) { return mm[s]; }));
    hist.push({ periodo: p, ventas: t.ventas, utilidad: t.utilidad, gastos: t.OPERATIVO, credito: t.credito, habiles: habilesDe_(p, sedesSel) });
  }
  // La historia de ventas empieza en el primer mes con ventas (el histórico de gastos importado no cuenta). Ese primer mes suele
  // estar incompleto (el sistema arrancó a mitad de mes): se descarta cuando ya hay dos meses completos después de él.
  const conVentas = hist.filter(function (h) { return h.ventas; });
  const primero = conVentas.length ? conVentas[0].periodo : actual;
  let usables = hist.filter(function (h) { return h.periodo >= primero && h.periodo < actual; });
  if (usables.length >= 3) usables = usables.slice(1);
  const act = hist[hist.length - 1];
  const transAct = habilesTranscurridos_(actual, act.habiles);
  // Venta por día hábil: meses completos recientes (pesos 3-2-1) y, si no hay, el mes en curso.
  const ult = usables.slice(-3);
  let porDia = 0, pesos = 0;
  ult.forEach(function (h, i) { if (h.habiles) { const w = i + 1; porDia += w * h.ventas / h.habiles; pesos += w; } });
  if (transAct >= 3) { porDia += 2 * act.ventas / transAct; pesos += 2; }
  porDia = pesos ? porDia / pesos : 0;
  // Tendencia: pendiente de la venta por día hábil de los meses completos (regresión lineal), limitada a ±10 % mensual.
  const serie = usables.slice(-6).filter(function (h) { return h.habiles; }).map(function (h) { return h.ventas / h.habiles; });
  let tendencia = 0;
  if (serie.length >= 3) {
    const n = serie.length, mx = (n - 1) / 2, my = serie.reduce(function (s, y) { return s + y; }, 0) / n;
    let num = 0, den = 0;
    serie.forEach(function (y, x) { num += (x - mx) * (y - my); den += (x - mx) * (x - mx); });
    tendencia = my ? Math.max(-0.1, Math.min(0.1, (num / den) / my)) : 0;
  }
  const margen = (function () { const u = usables.slice(-3).concat([act]); const v = u.reduce(function (s, h) { return s + h.ventas; }, 0); return v ? u.reduce(function (s, h) { return s + h.utilidad; }, 0) / v : 0; })();
  const pctCredito = (function () { const u = usables.slice(-3).concat([act]); const v = u.reduce(function (s, h) { return s + h.ventas; }, 0); return v ? u.reduce(function (s, h) { return s + h.credito; }, 0) / v : 0; })();
  const promGastos = (function () { const u = usables.slice(-3); return u.length ? u.reduce(function (s, h) { return s + h.gastos; }, 0) / u.length : act.gastos; })();
  const fijos = Repo.filas('GASTOS_FIJOS').filter(function (x) { return bool_(x.ACTIVO) && zonas.indexOf(txt_(x.ZONA)) >= 0; })
    .reduce(function (s, x) {
      const parte = leerReparto_(x.REPARTO).filter(function (r) { return enSede(r.sede); }).reduce(function (a, r) { return a + r.pct; }, 0) / 100;
      return s + (txt_(x.MONEDA) === 'BS' ? num_(x.MONTO) / (tasaActual_().bcv || 1) : num_(x.MONTO)) * parte;
    }, 0);
  // Vencimientos: por cobrar (notas a crédito) y por pagar (proveedores, gastos y cuotas de préstamos).
  const vence = {};
  const vz = function (p) { return vence[p] = vence[p] || { cobrar: 0, proveedores: 0, gastos: 0, prestamos: 0 }; };
  const mesDe = function (v) { const d = v ? diaISO_(fechaDia_(v)).slice(0, 7) : actual; return d < actual ? actual : d; };
  Repo.filas('NOTAS').forEach(function (n) { if ((n.TIPO === 'VENTA' || n.TIPO === 'SALDO_INICIAL') && n.ESTADO === 'CREDITO' && num_(n.SALDO_USD) > 0 && enSede(n.SEDE)) vz(mesDe(n.VENCE)).cobrar += num_(n.SALDO_USD); });
  Repo.filas('CXP_DOCS').forEach(function (d) { if (txt_(d.ESTADO) !== 'ANULADO' && num_(d.SALDO) > TOL_CXP && zonas.indexOf(txt_(d.ZONA)) >= 0 && !f.sede) vz(mesDe(d.VENCE)).proveedores += num_(d.SALDO); });
  Repo.filas('GASTOS').forEach(function (g) {
    if (txt_(g.ESTADO) !== 'PENDIENTE') return;
    const parte = leerReparto_(g.REPARTO).filter(function (r) { return enSede(r.sede); }).reduce(function (a, r) { return a + r.pct; }, 0) / 100;
    if (parte) vz(mesDe(g.VENCE)).gastos += num_(g.SALDO) * parte;
  });
  if (!f.sede) {
    const movs = {};
    Repo.filas('PRESTAMOS_MOVS').forEach(function (m) { (movs[num_(m.PRESTAMO_ID)] = movs[num_(m.PRESTAMO_ID)] || []).push(m); });
    Repo.filas('PRESTAMOS').forEach(function (x) {
      if (txt_(x.ESTADO) !== 'ACTIVO' || txt_(x.TIPO) !== 'RECIBIDO' || zonas.indexOf(txt_(x.ZONA)) < 0) return;
      const c = calculoPrestamo_(x, (movs[num_(x.ID)] || []).sort(function (a, b) { return fecha_(a.FECHA) - fecha_(b.FECHA); }), fechaDia_(rangoPeriodo_(periodoMas_(actual, 2)).hasta));
      c.tabla.forEach(function (t) {
        const p = t.fechaISO.slice(0, 7);
        if (p < actual || p > periodoMas_(actual, 2)) return;
        vz(p).prestamos += c.metodo === 'CUOTA' ? t.cuota : t.interes;
      });
      const atrasoHoy = calculoPrestamo_(x, (movs[num_(x.ID)] || []), new Date()).atraso;
      vz(actual).prestamos += atrasoHoy;
    });
  }
  const meses = [0, 1, 2].map(function (k) {
    const p = periodoMas_(actual, k);
    const habiles = habilesDe_(p, sedesSel);
    const mesAnt = hist.find(function (h) { return h.periodo === periodoMas_(p, -12); });
    const base12 = usables.slice(-12);
    let estacional = 1;
    if (mesAnt && mesAnt.habiles && base12.length >= 12) {
      const prom = base12.reduce(function (s, h) { return s + (h.habiles ? h.ventas / h.habiles : 0); }, 0) / base12.length;
      if (prom) estacional = Math.max(0.7, Math.min(1.3, (mesAnt.ventas / mesAnt.habiles) / prom));
    }
    let ventas = porDia * Math.pow(1 + tendencia, k + 1) * estacional * habiles;
    let real = null;
    if (k === 0) {
      // Mes en curso: lo vendido más lo que falta según los días hábiles que quedan.
      real = act.ventas;
      ventas = act.ventas + porDia * (1 + tendencia) * estacional * Math.max(0, habiles - transAct);
    }
    const gastos = Math.max(promGastos, fijos);
    const v = vence[p] || { cobrar: 0, proveedores: 0, gastos: 0, prestamos: 0 };
    const o = { periodo: p, habiles: habiles, ventas: redondear_(ventas), vendidoHastaHoy: real, utilidad: redondear_(ventas * margen), gastos: redondear_(gastos),
      estacionalidad: redondear_(estacional, 3), porCobrarVence: redondear_(v.cobrar), creditoNuevo: redondear_(ventas * pctCredito),
      proveedoresVence: redondear_(v.proveedores), gastosVence: redondear_(v.gastos), prestamosVence: redondear_(v.prestamos) };
    o.resultado = redondear_(o.utilidad - o.gastos);
    o.porPagarVence = redondear_(o.proveedoresVence + o.gastosVence + o.prestamosVence);
    return o;
  });
  // Lectura del negocio.
  const ideas = [];
  if (tendencia > 0.02) ideas.push('La venta por día hábil viene subiendo (' + redondear_(tendencia * 100, 1) + ' % al mes).');
  if (tendencia < -0.02) ideas.push('La venta por día hábil viene bajando (' + redondear_(tendencia * 100, 1) + ' % al mes).');
  if (usables.length < 3) ideas.push('Hay poco historial (' + usables.length + ' meses completos): la proyección es aproximada y mejora cada mes.');
  meses.forEach(function (m) {
    if (m.resultado < 0) ideas.push(mesNombre_(m.periodo) + ': la utilidad proyectada no cubre los gastos ($ ' + m.resultado.toFixed(2) + ').');
    const caja = m.porCobrarVence + (m.ventas - m.creditoNuevo) - m.porPagarVence - m.gastos;
    if (caja < 0) ideas.push(mesNombre_(m.periodo) + ': lo que vence por pagar supera lo que se espera cobrar en $ ' + (-caja).toFixed(2) + '.');
  });
  const vencidoCobrar = num_((vence[actual] || {}).cobrar);
  if (vencidoCobrar) ideas.push('Por cobrar con vencimiento este mes o vencido: $ ' + redondear_(vencidoCobrar).toFixed(2) + '.');
  const verU = puede_(ses, 'ver_costos');
  if (!verU) meses.forEach(function (m) { delete m.utilidad; delete m.resultado; });
  return { actual: actual, meses: meses, historia: hist.filter(function (h) { return h.periodo >= primero; }), porDiaHabil: redondear_(porDia), tendencia: redondear_(tendencia * 100, 1),
    margen: verU ? redondear_(margen * 100, 1) : undefined, pctCredito: redondear_(pctCredito * 100, 1), gastosPromedio: redondear_(promGastos), gastosFijos: redondear_(fijos), ideas: ideas };
}
function habilesDe_(p, sedes) {
  const filas = periodoFilas_(p).filter(function (x) { return sedes.indexOf(txt_(x.SEDE)) >= 0; });
  // Días hábiles del grupo: el promedio de las tiendas que lo tienen cargado; si ninguna, lunes a sábado.
  return filas.length ? redondear_(filas.reduce(function (s, x) { return s + num_(x.DIAS_HABILES); }, 0) / filas.length, 1) : lunesASabado_(p);
}
function mesNombre_(p) { return ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'][Number(p.slice(5, 7)) - 1] + ' ' + p.slice(0, 4); }

/* ───────────── Diferencial cambiario (BCV contra implícita) ───────────── */

/**
 * E18: diferencial de los egresos pagados en bolívares contra la tasa implícita del día del pago.
 * Por pago: Bs ÷ implícita − $ registrados (Bs ÷ tasa usada). Positivo = se pagó a una tasa mayor que la implícita: gasto por
 * diferencial cambiario; negativo = a una tasa menor: ingreso (ahorro). Los egresos en $ (efectivo, Zelle, USDT, custodia) no tienen.
 * Cuenta los pagos de gastos operativos y financieros (con su reparto entre tiendas), los pagos a proveedores (por zona) y el capital
 * de los préstamos recibidos (los intereses ya van como gasto financiero). Se calcula de los pagos guardados: anular un pago lo quita.
 */
function diferencialEgreso_(bs, usd, impl) {
  return bs > 0 && usd > 0 && impl > 0 ? bs / impl - usd : 0;
}

function diferencialEgresos_(desde, hasta, enSede, zonas, kf) {
  const T = historialTasas_();
  kf = kf || function () { return 1; };
  const dentro = function (f) { const d = diaISO_(f); return !!d && d >= desde && d <= hasta; };
  const enZona = function (z) { return zonas.indexOf(txt_(z)) >= 0; };
  const r = { gastos: 0, proveedores: 0, prestamos: 0, gasto: 0, ingreso: 0, n: 0 };
  const sumar = function (k, d, fecha) { if (!d) return; d *= kf(fecha); r[k] += d; if (d > 0) r.gasto += d; else r.ingreso -= d; r.n++; };
  const parte = {};
  Repo.filas('GASTOS').forEach(function (g) {
    const nat = txt_(g.NATURALEZA) || 'OPERATIVO';
    if (txt_(g.ESTADO) === 'ANULADO' || (nat !== 'OPERATIVO' && nat !== 'FINANCIERO')) return;
    const p = leerReparto_(g.REPARTO).filter(function (x) { return enSede(x.sede); }).reduce(function (a, x) { return a + x.pct; }, 0) / 100;
    if (p) parte[num_(g.ID)] = p;
  });
  Repo.filas('GASTOS_PAGOS').forEach(function (p) {
    const k = parte[num_(p.GASTO_ID)];
    if (!k || txt_(p.ESTADO) !== 'ACTIVO' || txt_(p.MONEDA) !== 'BS' || !dentro(p.FECHA)) return;
    sumar('gastos', k * diferencialEgreso_(num_(p.MONTO_MONEDA), num_(p.MONTO_USD), T.en(p.FECHA).impl), p.FECHA);
  });
  Repo.filas('CXP_ABONOS').forEach(function (a) {
    if (txt_(a.TIPO) !== 'PAGO' || txt_(a.ESTADO) === 'ANULADO' || txt_(a.MONEDA) !== 'BS' || !enZona(a.ZONA) || !dentro(a.FECHA)) return;
    sumar('proveedores', diferencialEgreso_(num_(a.MONTO_MONEDA), num_(a.MONTO_USD), T.en(a.FECHA).impl), a.FECHA);
  });
  const prest = {};
  Repo.filas('PRESTAMOS').forEach(function (p) { if (txt_(p.TIPO) === 'RECIBIDO' && enZona(p.ZONA)) prest[num_(p.ID)] = true; });
  Repo.filas('PRESTAMOS_MOVS').forEach(function (m) {
    if (!prest[num_(m.PRESTAMO_ID)] || txt_(m.TIPO) !== 'PAGO' || txt_(m.ESTADO) === 'ANULADO' || txt_(m.MONEDA) !== 'BS' || !dentro(m.FECHA)) return;
    const usd = num_(m.MONTO_USD), cap = num_(m.CAPITAL_USD);
    if (!(usd > 0) || !(cap > 0)) return;
    sumar('prestamos', diferencialEgreso_(num_(m.MONTO_MONEDA) * cap / usd, cap, T.en(m.FECHA).impl), m.FECHA);
  });
  ['gastos', 'proveedores', 'prestamos', 'gasto', 'ingreso'].forEach(function (k) { r[k] = redondear_(r[k]); });
  r.neto = redondear_(r.gasto - r.ingreso);
  return r;
}

/** Tasa implícita vigente en una fecha (la del día o la última cargada antes). */
function implicitaDia_(fecha) { return historialTasas_().en(fecha || new Date()).impl || 0; }

/** Tasas por día: {dia: {bcv, impl}} con la última carga de cada día y una función para buscar la vigente en una fecha. */
function historialTasas_() {
  const porDia = {};
  Repo.filas('TASAS').forEach(function (t) {
    const d = diaISO_(t.FECHA);
    if (!d) return;
    porDia[d] = { bcv: num_(t.TASA_USADA) || num_(t.TASA_BCV), bcvOficial: num_(t.TASA_BCV), impl: num_(t.TASA_IMPLICITA) || (porDia[d] && porDia[d].impl) || 0 };
  });
  const dias = Object.keys(porDia).sort();
  let ultImpl = 0;
  dias.forEach(function (d) { if (porDia[d].impl) ultImpl = porDia[d].impl; else porDia[d].impl = ultImpl; });
  const en = function (f) {
    const d = diaISO_(f);
    let lo = 0, hi = dias.length - 1, r = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (dias[m] <= d) { r = m; lo = m + 1; } else hi = m - 1; }
    return r >= 0 ? porDia[dias[r]] : (dias.length ? porDia[dias[0]] : { bcv: 0, impl: 0 });
  };
  return { porDia: porDia, dias: dias, en: en };
}

/**
 * f {desde, hasta, sede}. Tasas del período con la brecha, y ganancia o pérdida en Bs:
 * cobros (lo registrado en $ contra lo que valen esos Bs a la implícita del día), pagos a proveedores y gastos pagados en Bs.
 * Positivo = ganancia para la empresa.
 */
function diferencialCambiario(token, f) {
  const ses = sesion_(token);
  exigir_(ses, 'finanzas');
  f = f || {};
  const R = rangoReporte_(f), enSede = claveSede_(ses, f);
  const T = historialTasas_();
  const tasas = T.dias.filter(function (d) { return d >= R.desde && d <= R.hasta; }).map(function (d) {
    const x = T.porDia[d];
    return { dia: d, bcv: x.bcv, impl: x.impl, brecha: x.bcv && x.impl ? redondear_((x.impl / x.bcv - 1) * 100, 2) : null };
  });
  const ini = T.en(R.desde), fin = T.en(R.hasta);
  const variacion = { bcv: ini.bcv ? redondear_((fin.bcv / ini.bcv - 1) * 100, 2) : null, impl: ini.impl ? redondear_((fin.impl / ini.impl - 1) * 100, 2) : null };
  const nuevo = function () { return { n: 0, bs: 0, registrado: 0, aBcv: 0, aImpl: 0 }; };
  const cobros = {}, cobrosTot = nuevo();
  const meses = {};
  const mes = function (d) { const k = diaISO_(d).slice(0, 7); return meses[k] = meses[k] || { mes: k, cobros: 0, proveedores: 0, gastos: 0 }; };
  Repo.anuales('PAGOS').forEach(function (h) {
    Repo.filas(h).forEach(function (p) {
      if (p.ESTADO !== 'ACTIVO' || txt_(p.MONEDA) !== 'BS' || !enSede(p.SEDE) || !R.dentro(p.FECHA)) return;
      const t = T.en(p.FECHA), bs = num_(p.MONTO), reg = num_(p.MONTO_USD);
      const k = txt_(p.METODO);
      [cobros[k] = cobros[k] || Object.assign(nuevo(), { metodo: k }), cobrosTot].forEach(function (x) {
        x.n++; x.bs += bs; x.registrado += reg; x.aBcv += t.bcv ? bs / t.bcv : 0; x.aImpl += t.impl ? bs / t.impl : 0;
      });
      if (t.impl) mes(p.FECHA).cobros += bs / t.impl - reg;
    });
  });
  // Pagos a proveedores en Bs (zona de las tiendas visibles) y gastos pagados en Bs.
  const zonas = {};
  sedes_().forEach(function (s) { if (enSede(s.codigo)) zonas[s.zona] = true; });
  const prov = nuevo();
  Repo.filas('CXP_ABONOS').forEach(function (a) {
    if (txt_(a.TIPO) !== 'PAGO' || txt_(a.ESTADO) === 'ANULADO' || txt_(a.MONEDA) !== 'BS' || !zonas[txt_(a.ZONA)] || !R.dentro(a.FECHA)) return;
    const t = T.en(a.FECHA), bs = num_(a.MONTO_MONEDA), reg = num_(a.MONTO_USD);
    prov.n++; prov.bs += bs; prov.registrado += reg; prov.aBcv += t.bcv ? bs / t.bcv : 0; prov.aImpl += t.impl ? bs / t.impl : 0;
    if (t.impl) mes(a.FECHA).proveedores += reg - bs / t.impl;
  });
  const gz = {};
  Repo.filas('GASTOS').forEach(function (g) {
    if (txt_(g.ESTADO) === 'ANULADO') return;
    const parte = leerReparto_(g.REPARTO).filter(function (r) { return enSede(r.sede); }).reduce(function (a, r) { return a + r.pct; }, 0) / 100;
    if (parte) gz[num_(g.ID)] = parte;
  });
  const gas = nuevo();
  Repo.filas('GASTOS_PAGOS').forEach(function (p) {
    const parte = gz[num_(p.GASTO_ID)];
    if (!parte || txt_(p.ESTADO) !== 'ACTIVO' || txt_(p.MONEDA) !== 'BS' || !R.dentro(p.FECHA)) return;
    const t = T.en(p.FECHA), bs = num_(p.MONTO_MONEDA) * parte, reg = num_(p.MONTO_USD) * parte;
    gas.n++; gas.bs += bs; gas.registrado += reg; gas.aBcv += t.bcv ? bs / t.bcv : 0; gas.aImpl += t.impl ? bs / t.impl : 0;
    if (t.impl) mes(p.FECHA).gastos += reg - bs / t.impl;
  });
  const cerrar = function (x, signo) {
    ['bs', 'registrado', 'aBcv', 'aImpl'].forEach(function (k) { x[k] = redondear_(x[k]); });
    // Cobros: gana si los Bs valen más a la implícita que lo registrado. Pagos: gana si se registró más $ de lo que valen esos Bs.
    x.resultado = redondear_(signo * (x.aImpl - x.registrado));
    x.vsBcv = redondear_(signo * (x.aBcv - x.registrado));
    return x;
  };
  const resumen = { cobros: cerrar(cobrosTot, 1), proveedores: cerrar(prov, -1), gastos: cerrar(gas, -1) };
  resumen.total = redondear_(resumen.cobros.resultado + resumen.proveedores.resultado + resumen.gastos.resultado);
  return {
    desde: R.desde, hasta: R.hasta, tasas: tasas, inicio: ini, fin: fin, variacion: variacion,
    brechaPromedio: tasas.filter(function (t) { return t.brecha !== null; }).length ? redondear_(tasas.filter(function (t) { return t.brecha !== null; }).reduce(function (s, t) { return s + t.brecha; }, 0) / tasas.filter(function (t) { return t.brecha !== null; }).length, 2) : null,
    resumen: resumen, porMetodo: Object.keys(cobros).map(function (k) { return cerrar(cobros[k], 1); }).sort(function (a, b) { return b.bs - a.bs; }),
    meses: Object.keys(meses).sort().map(function (k) { const m = meses[k]; m.cobros = redondear_(m.cobros); m.proveedores = redondear_(m.proveedores); m.gastos = redondear_(m.gastos); m.total = redondear_(m.cobros + m.proveedores + m.gastos); return m; }),
  };
}
