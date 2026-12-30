/**
 * ERP Repuestos Chinos — Panel de inicio: indicadores del día y del mes, pendientes y alertas.
 * Los montos (ventas, utilidad, valor del inventario) solo se envían a quien tiene el permiso correspondiente.
 */

function getPanel(token, sede) {
  const ses = sesion_(token);
  sede = txt_(sede);
  if (sede && !visibleSede_(ses, sede)) throw new Error('No tienes acceso a ' + sede + '.');
  const enSede = function (s) { s = txt_(s); return sede ? s === sede : visibleSede_(ses, s); };
  const money = puede_(ses, 'indicadores');
  const costos = puede_(ses, 'ver_costos') && money;

  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const ayer = sumarDias_(hoy, -1);
  const iniMes = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
  const iniMesAnt = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
  const mismoDiaMesAnt = new Date(hoy.getFullYear(), hoy.getMonth() - 1, hoy.getDate() + 1);
  const ini14 = sumarDias_(hoy, -13);
  const r = { sede: sede || 'TODAS', fecha: diaTxt_(new Date()), dinero: money, costos: costos };

  // Ventas
  const v = { hoy: 0, hoyN: 0, ayer: 0, ayerN: 0, mes: 0, mesN: 0, mesAnt: 0, costoMes: 0, serie: {}, notasMes: {} };
  for (let d = 0; d < 14; d++) v.serie[diaTxt_(sumarDias_(ini14, d))] = 0;
  let cxc = 0, cxcVencido = 0, cxcClientes = {};
  objetos_('NOTAS').forEach(function (n) {
    if (n.ESTADO === 'ANULADA' || !enSede(n.SEDE)) return;
    const f = fecha_(n.FECHA), t = num_(n.TOTAL_USD);
    if (f >= hoy) { v.hoy += t; v.hoyN++; }
    else if (f >= ayer) { v.ayer += t; v.ayerN++; }
    if (f >= iniMes) { v.mes += t; v.mesN++; v.costoMes += num_(n.COSTO_TOTAL); v.notasMes[n.ID] = true; }
    else if (f >= iniMesAnt && f < mismoDiaMesAnt) v.mesAnt += t;
    if (f >= ini14) { const k = diaTxt_(f); if (v.serie[k] !== undefined) v.serie[k] += t; }
    const s = num_(n.SALDO_USD);
    if (s > 0.009) {
      cxc += s; cxcClientes[n.CLIENTE_ID] = true;
      const ve = fecha_(n.VENCE);
      if (ve && ve < new Date()) cxcVencido += s;
    }
  });
  r.ventas = {
    hoyN: v.hoyN, ayerN: v.ayerN, mesN: v.mesN,
    serie: Object.keys(v.serie).map(function (k) { return { dia: k.slice(0, 5), total: money ? redondear_(v.serie[k]) : null }; }),
  };
  if (money) {
    Object.assign(r.ventas, {
      hoy: redondear_(v.hoy), ayer: redondear_(v.ayer), mes: redondear_(v.mes), mesAnt: redondear_(v.mesAnt),
      ticket: v.hoyN ? redondear_(v.hoy / v.hoyN) : 0, ticketMes: v.mesN ? redondear_(v.mes / v.mesN) : 0,
    });
    if (costos) { r.ventas.utilidadMes = redondear_(v.mes - v.costoMes); r.ventas.margenMes = v.mes ? redondear_((v.mes - v.costoMes) / v.mes * 100, 1) : 0; }
    r.cxc = { saldo: redondear_(cxc), vencido: redondear_(cxcVencido), clientes: Object.keys(cxcClientes).length };
  }

  // Más vendidos del mes
  const top = {};
  if (v.mesN) {
    objetos_('NOTAS_DET').forEach(function (d) {
      if (!v.notasMes[d.NOTA_ID]) return;
      const c = txt_(d.CODIGO);
      top[c] = top[c] || { codigo: c, articulo: txt_(d.ARTICULO), cantidad: 0, total: 0 };
      top[c].cantidad += num_(d.CANTIDAD); top[c].total += num_(d.TOTAL);
    });
  }
  r.top = Object.keys(top).map(function (k) { const t = top[k]; t.total = money ? redondear_(t.total) : null; return t; })
    .sort(function (a, b) { return b.cantidad - a.cantidad; }).slice(0, 6);

  // Cobros de hoy por método
  if (money) {
    const nombres = {}; metodosPago_().forEach(function (m) { nombres[m.codigo] = m.nombre; });
    const met = {};
    objetos_('PAGOS').forEach(function (p) {
      if (p.ESTADO === 'ANULADO' || !enSede(p.SEDE) || fecha_(p.FECHA) < hoy) return;
      const k = txt_(p.METODO);
      met[k] = met[k] || { metodo: nombres[k] || k, moneda: txt_(p.MONEDA), monto: 0, usd: 0 };
      met[k].monto += num_(p.MONTO); met[k].usd += num_(p.MONTO_USD);
    });
    r.cobrosHoy = Object.keys(met).map(function (k) { const m = met[k]; m.monto = redondear_(m.monto); m.usd = redondear_(m.usd); return m; })
      .sort(function (a, b) { return b.usd - a.usd; });
  }

  // Compras y cuentas por pagar
  if (puede_(ses, 'cxp') || (puede_(ses, 'compra_ver') && money)) {
    let mes = 0, mesN = 0, saldo = 0, porVencer = 0, vencido = 0;
    const en7 = sumarDias_(hoy, 8);
    objetos_('COMPRAS').forEach(function (c) {
      if (c.ESTADO === 'ANULADA' || !enSede(c.SEDE)) return;
      if (fecha_(c.FECHA) >= iniMes) { mes += num_(c.TOTAL_USD); mesN++; }
      const s = num_(c.SALDO_USD);
      if (s > 0.009) {
        saldo += s;
        const ve = fecha_(c.VENCE);
        if (ve && ve < hoy) vencido += s; else if (ve && ve < en7) porVencer += s;
      }
    });
    r.compras = { mes: redondear_(mes), mesN: mesN, saldo: redondear_(saldo), porVencer: redondear_(porVencer), vencido: redondear_(vencido) };
  }

  // Pendientes de inventario
  r.pendientes = {
    ajustes: puede_(ses, 'ajuste_aprobar') ? objetos_('AJUSTES').filter(function (a) { return a.ESTADO === 'PENDIENTE' && enSede(a.SEDE); }).length : null,
    traslados: puede_(ses, 'traslado_recibir') ? objetos_('TRASLADOS').filter(function (t) { return t.ESTADO === 'EN_TRANSITO' && enSede(t.DESTINO); }).length : null,
  };

  // Inventario: valor a costo y artículos sin existencia en la tienda
  if (costos) {
    const ex = hoja_('EXISTENCIAS').getDataRange().getValues();
    const h = ex.shift().map(String);
    const cols = h.map(function (k, i) { return i > 0 && (sede ? k === sede : visibleSede_(ses, k)) ? i : -1; }).filter(function (i) { return i > 0; });
    const costo = {};
    const sh = hoja_('ARTICULOS'), ha = encabezados_(sh), iC = ha.indexOf('CODIGO'), iK = ha.indexOf('COSTO_ACT');
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, ha.length).getValues().forEach(function (a) { costo[txt_(a[iC])] = num_(a[iK]); });
    let valor = 0, unidades = 0, negativos = 0;
    ex.forEach(function (fila) {
      const k = costo[txt_(fila[0])] || 0;
      cols.forEach(function (i) { const q = num_(fila[i]); if (q > 0) { valor += q * k; unidades += q; } else if (q < 0) negativos++; });
    });
    r.inventario = { valor: redondear_(valor), unidades: unidades, negativos: negativos };
  }
  return r;
}
