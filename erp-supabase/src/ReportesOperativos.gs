/**
 * ERP Repuestos Chinos v3.3 — Reportes operativos: inventario valorizado, traslados, cuentas entre tiendas,
 * resumen por proveedor y productos más vendidos por tienda, proveedor o categoría. Montos en dólares.
 */

/** f {sede, proveedor}. Existencias por tienda y proveedor, al Costo 1 y al Precio 1; artículos sin venta en 90 días. */
function reporteInventario(token, f) {
  const ses = sesion_(token);
  exigir_(ses, 'reportes');
  f = f || {};
  const enSede = claveSede_(ses, f);
  const verC = puede_(ses, 'ver_costos');
  const items = {};
  Repo.filas('ITEMS').forEach(function (i) { items[num_(i.ID)] = i; });
  const arts = {};
  Repo.filas('ARTICULOS').forEach(function (a) { arts[txt_(a.CODIGO_INTERNO)] = a; });
  // Última venta de cada ítem por tienda.
  const notas = {};
  Repo.filas('NOTAS').forEach(function (n) { if (notaVendida_(n)) notas[num_(n.ID)] = n; });
  const ultVenta = {};
  Repo.filas('NOTAS_DET').forEach(function (d) {
    const n = notas[num_(d.NOTA_ID)];
    if (!n) return;
    const k = num_(d.ITEM_ID) + '|' + txt_(n.SEDE), dia = diaISO_(n.FECHA);
    if (!ultVenta[k] || ultVenta[k] < dia) ultVenta[k] = dia;
  });
  const limite = diaISO_(sumarDias_(new Date(), -90));
  const v = Repo.hoja('EXISTENCIAS').getDataRange().getValues();
  const h = v.shift().map(String);
  const cols = [];
  h.forEach(function (s, j) { if (j && s && (s === ALMACEN_TRANSITO ? !f.sede : enSede(s))) cols.push({ sede: s, j: j }); });
  const porSede = {}, porProv = {}, quietos = [];
  let total = { unidades: 0, items: 0, costo: 0, precio: 0 };
  v.forEach(function (r) {
    const id = num_(r[0]), it = items[id];
    if (!it) return;
    const prov = txt_(it.PROVEEDOR);
    if (f.proveedor && prov !== f.proveedor) return;
    cols.forEach(function (c) {
      const q = num_(r[c.j]);
      if (q <= 0) return;
      const costo = q * num_(it.COSTO_1), precio = q * num_(it.PRECIO_1);
      const s = porSede[c.sede] = porSede[c.sede] || { sede: c.sede, unidades: 0, items: 0, costo: 0, precio: 0, sinVenta: 0, costoSinVenta: 0 };
      const p = porProv[prov] = porProv[prov] || { proveedor: prov, unidades: 0, items: 0, costo: 0, precio: 0, porSede: {} };
      s.unidades += q; s.items++; s.costo += costo; s.precio += precio;
      p.unidades += q; p.items++; p.costo += costo; p.precio += precio; p.porSede[c.sede] = (p.porSede[c.sede] || 0) + q;
      total.unidades += q; total.items++; total.costo += costo; total.precio += precio;
      if (c.sede !== ALMACEN_TRANSITO && !(ultVenta[id + '|' + c.sede] >= limite)) {
        s.sinVenta += q; s.costoSinVenta += costo;
        const a = arts[txt_(it.CODIGO_INTERNO)] || {};
        quietos.push({ sede: c.sede, itemId: id, codigoInterno: txt_(it.CODIGO_INTERNO), proveedor: prov, codigoProveedor: txt_(it.CODIGO_PROVEEDOR), descripcion: txt_(a.DESCRIPCION),
          unidades: q, costo: redondear_(costo), ultimaVenta: ultVenta[id + '|' + c.sede] || '' });
      }
    });
  });
  const cerrar = function (x) { ['costo', 'precio', 'costoSinVenta'].forEach(function (k) { if (x[k] !== undefined) x[k] = redondear_(x[k]); }); x.margen = x.precio ? redondear_((1 - x.costo / x.precio) * 100, 1) : 0; if (!verC) { delete x.costo; delete x.costoSinVenta; delete x.margen; } return x; };
  quietos.sort(function (a, b) { return b.costo - a.costo; });
  if (!verC) quietos.forEach(function (q) { delete q.costo; });
  return {
    sedes: Object.keys(porSede).sort().map(function (k) { return cerrar(porSede[k]); }),
    proveedores: Object.keys(porProv).map(function (k) { return cerrar(porProv[k]); }).sort(function (a, b) { return (b.costo || b.unidades) - (a.costo || a.unidades); }),
    sinVenta: quietos.slice(0, 300), totalSinVenta: quietos.length, totales: cerrar(total), verCostos: verC, desde: diaISO_(new Date()), hasta: diaISO_(new Date()),
  };
}

/** f {sede, desde, hasta}. Traslados por ruta (origen → destino), estado, valor y diferencias; lo que está en tránsito hoy. */
function reporteTraslados(token, f) {
  const ses = sesion_(token);
  exigir_(ses, 'reportes');
  f = f || {};
  const R = rangoReporte_(f);
  const sede = txt_(f.sede);
  const ve = function (t) { return sede ? txt_(t.ORIGEN) === sede || txt_(t.DESTINO) === sede : visibleSede_(ses, t.ORIGEN) || visibleSede_(ses, t.DESTINO); };
  const tr = {};
  Repo.filas('TRASLADOS').forEach(function (t) { if (num_(t.ID) && ve(t)) tr[num_(t.ID)] = t; });
  const det = {};
  Repo.filas('TRASLADOS_DET').forEach(function (d) {
    const k = num_(d.TRASLADO_ID);
    if (!tr[k]) return;
    const x = det[k] = det[k] || { enviadas: 0, recibidas: 0, solicitadas: 0, costo: 0, faltante: 0 };
    x.enviadas += num_(d.CANT_ENVIADA); x.recibidas += num_(d.CANT_RECIBIDA); x.solicitadas += num_(d.CANT_SOLICITADA); x.costo += num_(d.CANT_ENVIADA) * num_(d.COSTO);
    if (num_(d.CANT_RECIBIDA) < num_(d.CANT_ENVIADA)) x.faltante += (num_(d.CANT_ENVIADA) - num_(d.CANT_RECIBIDA)) * num_(d.COSTO);
  });
  const rutas = {}, estados = {}, lista = [], transito = [];
  Object.keys(tr).forEach(function (k) {
    const t = tr[k], d = det[k] || { enviadas: 0, recibidas: 0, solicitadas: 0, costo: 0, faltante: 0 };
    const est = txt_(t.ESTADO);
    const o = { id: num_(t.ID), numero: txt_(t.NUMERO), fecha: diaTxt_(t.FECHA_EMISION || t.FECHA), origen: txt_(t.ORIGEN), destino: txt_(t.DESTINO), estado: est,
      enviadas: d.enviadas, recibidas: d.recibidas, costo: redondear_(num_(t.TOTAL_COSTO) || d.costo), faltante: est === 'RECIBIDO_CON_DIFERENCIA' ? redondear_(d.faltante) : 0,
      dias: t.FECHA_RECIBIDO ? Math.round((fecha_(t.FECHA_RECIBIDO) - fecha_(t.FECHA_EMISION || t.FECHA)) / 86400000) : null };
    if (est === 'EN_TRANSITO') transito.push(o);
    if (!R.dentro(t.FECHA_EMISION || t.FECHA)) return;
    lista.push(o);
    estados[est] = (estados[est] || 0) + 1;
    if (['SOLICITADO', 'RECHAZADO', 'ANULADO'].indexOf(est) >= 0) return;
    const rk = o.origen + '→' + o.destino;
    const r = rutas[rk] = rutas[rk] || { origen: o.origen, destino: o.destino, traslados: 0, unidades: 0, costo: 0, faltante: 0, dias: 0, recibidos: 0 };
    r.traslados++; r.unidades += o.enviadas; r.costo += o.costo; r.faltante += o.faltante;
    if (o.dias !== null) { r.dias += o.dias; r.recibidos++; }
  });
  const verC = puede_(ses, 'ver_costos');
  const lr = Object.keys(rutas).map(function (k) { const r = rutas[k]; r.costo = redondear_(r.costo); r.faltante = redondear_(r.faltante); r.diasPromedio = r.recibidos ? redondear_(r.dias / r.recibidos, 1) : null; delete r.dias; return r; })
    .sort(function (a, b) { return b.costo - a.costo; });
  if (!verC) lr.concat(lista).concat(transito).forEach(function (x) { delete x.costo; delete x.faltante; });
  return { desde: R.desde, hasta: R.hasta, rutas: lr, estados: estados, traslados: lista.sort(function (a, b) { return b.id - a.id; }).slice(0, 500), enTransito: transito,
    totales: { traslados: lista.length, unidades: lr.reduce(function (s, r) { return s + r.unidades; }, 0), costo: verC ? redondear_(lr.reduce(function (s, r) { return s + r.costo; }, 0)) : undefined } };
}

/** Cuentas por cobrar y por pagar entre tiendas: lo pendiente hoy (matriz deudora × acreedora) y lo generado en el período. f {desde, hasta} */
function reporteEntreTiendas(token, f) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['reportes', 'interempresa']);
  f = f || {};
  const R = rangoReporte_(f);
  const pend = {}, periodo = {}, sedes = {}, docs = [];
  Repo.filas('INTEREMPRESA').forEach(function (x) {
    const deu = txt_(x.SEDE_DEUDORA), acr = txt_(x.SEDE_ACREEDORA);
    if (!visibleSede_(ses, deu) && !visibleSede_(ses, acr)) return;
    sedes[deu] = sedes[deu] || { sede: deu, debe: 0, leDeben: 0 }; sedes[acr] = sedes[acr] || { sede: acr, debe: 0, leDeben: 0 };
    const k = deu + '|' + acr, m = num_(x.MONTO_USD);
    if (txt_(x.ESTADO) === 'PENDIENTE') { pend[k] = (pend[k] || 0) + m; sedes[deu].debe += m; sedes[acr].leDeben += m; }
    if (R.dentro(x.FECHA)) {
      periodo[k] = (periodo[k] || 0) + m;
      docs.push({ fecha: diaTxt_(x.FECHA), documento: txt_(x.DOCUMENTO), origen: txt_(x.ORIGEN_DOC), deudora: deu, acreedora: acr, monto: redondear_(m), estado: txt_(x.ESTADO) });
    }
  });
  const lista = Object.keys(sedes).sort();
  const matriz = lista.map(function (d) { return { deudora: d, celdas: lista.map(function (a) { return redondear_(pend[d + '|' + a] || 0); }), total: redondear_(sedes[d].debe) }; });
  return { desde: R.desde, hasta: R.hasta, sedes: lista, matriz: matriz,
    saldos: lista.map(function (s) { const x = sedes[s]; return { sede: s, debe: redondear_(x.debe), leDeben: redondear_(x.leDeben), neto: redondear_(x.leDeben - x.debe) }; }),
    periodo: Object.keys(periodo).map(function (k) { return { deudora: k.split('|')[0], acreedora: k.split('|')[1], monto: redondear_(periodo[k]) }; }).sort(function (a, b) { return b.monto - a.monto; }),
    documentos: docs.reverse().slice(0, 300), total: redondear_(Object.keys(pend).reduce(function (s, k) { return s + pend[k]; }, 0)) };
}

/** Resumen por proveedor: compras y pagos del período, saldo hoy, venta y utilidad de sus artículos, devoluciones, garantías y pedidos de clientes sin existencia. f {desde, hasta, sede} */
function reporteProveedores(token, f) {
  const ses = sesion_(token);
  exigir_(ses, 'reportes');
  f = f || {};
  const R = rangoReporte_(f), enSede = claveSede_(ses, f);
  const verC = puede_(ses, 'ver_costos'), verCxp = puede_(ses, 'cxp');
  const P = {};
  const de = function (n) { n = txt_(n) || '—'; return P[n] = P[n] || { proveedor: n, compras: 0, nCompras: 0, pagos: 0, saldo: 0, unidades: 0, venta: 0, costo: 0, devueltas: 0, garantias: 0, perdidas: 0, inventario: 0 }; };
  Repo.filas('COMPRAS').forEach(function (c) { if (txt_(c.ESTADO) !== 'ANULADA' && enSede(c.SEDE) && R.dentro(c.FECHA)) { const x = de(c.PROVEEDOR); x.compras += num_(c.TOTAL); x.nCompras++; } });
  const zonas = {};
  sedes_().forEach(function (s) { if (enSede(s.codigo)) zonas[s.zona] = true; });
  if (verCxp) {
    Repo.filas('CXP_ABONOS').forEach(function (a) { if (txt_(a.TIPO) === 'PAGO' && txt_(a.ESTADO) !== 'ANULADO' && zonas[txt_(a.ZONA)] && R.dentro(a.FECHA)) de(a.PROVEEDOR).pagos += num_(a.MONTO_USD); });
    Repo.filas('CXP_DOCS').forEach(function (d) { if (txt_(d.ESTADO) !== 'ANULADO' && zonas[txt_(d.ZONA)]) de(d.PROVEEDOR).saldo += num_(d.SALDO); });
    Repo.filas('CXP_ABONOS').forEach(function (a) { if (txt_(a.ESTADO) !== 'ANULADO' && zonas[txt_(a.ZONA)] && num_(a.SIN_APLICAR) > 0) de(a.PROVEEDOR).saldo -= num_(a.SIN_APLICAR); });
  }
  const items = {};
  Repo.filas('ITEMS').forEach(function (i) { items[num_(i.ID)] = i; });
  const notas = {};
  Repo.filas('NOTAS').forEach(function (n) { if (notaVendida_(n) && enSede(n.SEDE) && R.dentro(n.FECHA)) notas[num_(n.ID)] = n; });
  Repo.filas('NOTAS_DET').forEach(function (d) {
    const n = notas[num_(d.NOTA_ID)];
    if (!n) return;
    const it = items[num_(d.ITEM_ID)] || {}, x = de(it.PROVEEDOR);
    const q = num_(d.CANTIDAD) - num_(d.DEVUELTA);
    x.devueltas += num_(d.DEVUELTA);
    if (q <= 0) return;
    const v = valorLinea_(d, n);
    const sinIva = num_(n.IVA_USD) > 0 && num_(n.TOTAL_USD) > 0 ? 1 - num_(n.IVA_USD) / num_(n.TOTAL_USD) : 1;
    x.unidades += q; x.venta += q * v.valor * sinIva; x.costo += q * v.costo;
  });
  Repo.filas('GARANTIAS').forEach(function (g) {
    if (!num_(g.ID) || !enSede(g.SEDE) || !R.dentro(g.FECHA)) return;
    const x = de(g.PROVEEDOR); x.garantias += num_(g.CANTIDAD);
    if (g.ESTADO === 'RECHAZADA') x.perdidas += num_(g.CANTIDAD) * num_(g.COSTO);
  });
  const perd = {};
  Repo.filas('VENTAS_PERDIDAS').forEach(function (p) { if (enSede(p.SEDE) && R.dentro(p.FECHA)) { const it = items[num_(p.ITEM_ID)] || {}; perd[txt_(it.PROVEEDOR) || '—'] = (perd[txt_(it.PROVEEDOR) || '—'] || 0) + (num_(p.CANTIDAD) || 1); } });
  const v = Repo.hoja('EXISTENCIAS').getDataRange().getValues();
  const h = v.shift().map(String);
  v.forEach(function (r) {
    const it = items[num_(r[0])];
    if (!it) return;
    h.forEach(function (s, j) { if (j && s && s !== ALMACEN_TRANSITO && enSede(s) && num_(r[j]) > 0) de(it.PROVEEDOR).inventario += num_(r[j]) * num_(it.COSTO_1); });
  });
  const colores = {};
  proveedores_().forEach(function (p) { colores[p.nombre] = p.color; });
  const lista = Object.keys(P).map(function (k) {
    const x = P[k];
    ['compras', 'pagos', 'saldo', 'venta', 'costo', 'perdidas', 'inventario'].forEach(function (c) { x[c] = redondear_(x[c]); });
    x.utilidad = redondear_(x.venta - x.costo); x.margen = x.venta ? redondear_(x.utilidad / x.venta * 100, 1) : 0;
    x.solicitados = perd[k] || 0; x.color = colores[k] || '';
    x.rotacion = x.inventario ? redondear_(x.costo / x.inventario, 2) : null;
    if (!verC) ['costo', 'utilidad', 'margen', 'perdidas', 'inventario', 'rotacion'].forEach(function (c) { delete x[c]; });
    if (!verCxp) { delete x.pagos; delete x.saldo; }
    return x;
  }).filter(function (x) { return x.compras || x.venta || x.saldo || x.unidades || x.garantias || x.solicitados || x.inventario; })
    .sort(function (a, b) { return b.venta - a.venta; });
  const tot = {};
  ['compras', 'pagos', 'saldo', 'unidades', 'venta', 'costo', 'utilidad', 'garantias', 'solicitados', 'perdidas', 'inventario'].forEach(function (c) {
    if (lista.length && lista[0][c] === undefined) return;
    tot[c] = redondear_(lista.reduce(function (s, x) { return s + num_(x[c]); }, 0));
  });
  if (tot.venta && tot.utilidad !== undefined) tot.margen = redondear_(tot.utilidad / tot.venta * 100, 1);
  return { desde: R.desde, hasta: R.hasta, filas: lista, totales: tot, verCostos: verC, verCxp: verCxp };
}

/** Más vendidos. f {desde, hasta, sede, por: ARTICULO | PROVEEDOR | CATEGORIA, orden: UNIDADES | VENTA, limite} — con el reparto por tienda. */
function reporteMasVendidos(token, f) {
  const ses = sesion_(token);
  exigir_(ses, 'reportes');
  f = f || {};
  const R = rangoReporte_(f), enSede = claveSede_(ses, f);
  const por = ['ARTICULO', 'PROVEEDOR', 'CATEGORIA'].indexOf(txt_(f.por)) >= 0 ? txt_(f.por) : 'ARTICULO';
  const orden = txt_(f.orden) === 'VENTA' ? 'venta' : 'unidades';
  const verC = puede_(ses, 'ver_costos');
  const notas = {};
  Repo.filas('NOTAS').forEach(function (n) { if (notaVendida_(n) && enSede(n.SEDE) && R.dentro(n.FECHA)) notas[num_(n.ID)] = n; });
  const det = Repo.filas('NOTAS_DET').filter(function (d) { return notas[num_(d.NOTA_ID)]; });
  const info = itemsPorId_(det.map(function (d) { return d.ITEM_ID; }));
  const g = {}, sedes = {};
  det.forEach(function (d) {
    const n = notas[num_(d.NOTA_ID)], q = num_(d.CANTIDAD) - num_(d.DEVUELTA);
    if (q <= 0) return;
    const it = info[String(num_(d.ITEM_ID))] || { art: {} };
    const k = por === 'ARTICULO' ? String(num_(d.ITEM_ID)) : por === 'PROVEEDOR' ? txt_(it.PROVEEDOR) || '—' : txt_(it.art.CATEGORIA) || 'SIN CATEGORÍA';
    const x = g[k] = g[k] || { clave: k, unidades: 0, venta: 0, costo: 0, notas: {}, porSede: {} };
    if (por === 'ARTICULO') Object.assign(x, { codigoInterno: txt_(it.CODIGO_INTERNO), proveedor: txt_(it.PROVEEDOR), codigoProveedor: txt_(it.CODIGO_PROVEEDOR), descripcion: txt_(it.art.DESCRIPCION), aplicacion: txt_(it.art.APLICACION) });
    const v = valorLinea_(d, n);
    const sinIva = num_(n.IVA_USD) > 0 && num_(n.TOTAL_USD) > 0 ? 1 - num_(n.IVA_USD) / num_(n.TOTAL_USD) : 1;
    const s = txt_(n.SEDE);
    x.unidades += q; x.venta += q * v.valor * sinIva; x.costo += q * v.costo; x.notas[num_(n.ID)] = true;
    x.porSede[s] = (x.porSede[s] || 0) + q; sedes[s] = true;
  });
  const lista = Object.keys(g).map(function (k) {
    const x = g[k];
    x.venta = redondear_(x.venta); x.costo = redondear_(x.costo); x.utilidad = redondear_(x.venta - x.costo);
    x.margen = x.venta ? redondear_(x.utilidad / x.venta * 100, 1) : 0; x.notas = Object.keys(x.notas).length;
    if (!verC) { delete x.costo; delete x.utilidad; delete x.margen; }
    return x;
  }).sort(function (a, b) { return b[orden] - a[orden]; });
  const tot = { unidades: lista.reduce(function (s, x) { return s + x.unidades; }, 0), venta: redondear_(lista.reduce(function (s, x) { return s + x.venta; }, 0)) };
  let acum = 0;
  lista.forEach(function (x) { acum += x[orden]; x.pct = tot[orden] ? redondear_(x[orden] / tot[orden] * 100, 1) : 0; x.acumulado = tot[orden] ? redondear_(acum / tot[orden] * 100, 1) : 0; });
  return { desde: R.desde, hasta: R.hasta, por: por, orden: orden, sedes: Object.keys(sedes).sort(), filas: lista.slice(0, Math.min(500, num_(f.limite) || 100)), total: lista.length, totales: tot, verCostos: verC };
}
