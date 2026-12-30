/**
 * ERP Repuestos Chinos v2 — Panel de inicio: ventas, inventario, tránsito, compras, cobranza, alertas de costo y pendientes.
 * Los montos solo se envían a quien tiene "indicadores" y "ver_costos".
 */

function getPanel(token, sede) {
  const ses = sesion_(token);
  sede = txt_(sede);
  if (sede && !visibleSede_(ses, sede)) throw new Error('No tienes acceso a ' + sede + '.');
  const enSede = function (s) { s = txt_(s); return sede ? s === sede : visibleSede_(ses, s); };
  const dinero = puede_(ses, 'indicadores') && puede_(ses, 'ver_costos');
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const iniMes = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
  const r = { sede: sede || 'TODAS', fecha: diaTxt_(new Date()), dinero: dinero };

  // Ventas del día y del mes, pedidos en espera y cuentas por cobrar
  if (puede_(ses, 'venta_crear') || puede_(ses, 'venta_ver') || puede_(ses, 'cxc')) {
    const todas = puede_(ses, 'venta_ver') || puede_(ses, 'indicadores');
    const v = { hoyN: 0, hoy: 0, hoyDivisas: 0, mesN: 0, mes: 0, utilidadHoy: 0, utilidadMes: 0, espera: 0, enCaja: 0, presupuestos: 0, porCobrar: 0, vencido: 0, clientesDeuda: 0 };
    const deudores = {}, ahora = new Date();
    Repo.filas('NOTAS').forEach(function (n) {
      if (!enSede(n.SEDE)) return;
      if (!todas && !tieneSede_(ses, txt_(n.SEDE))) return;
      const f = fecha_(n.FECHA);
      if (n.TIPO === 'VENTA' && (n.ESTADO === 'PAGADA' || n.ESTADO === 'CREDITO')) {
        if (f >= iniMes) { v.mesN++; v.mes += num_(n.TOTAL_USD) + num_(n.AJUSTE_USD); v.utilidadMes += utilidadNota_(n); }
        if (f >= hoy) { v.hoyN++; v.hoy += num_(n.TOTAL_USD) + num_(n.AJUSTE_USD); v.hoyDivisas += num_(n.FRACCION_DIVISA) * num_(n.TOTAL_P1); v.utilidadHoy += utilidadNota_(n); }
      }
      if (n.ESTADO === 'EN_ESPERA' && fecha_(n.RESERVA_HASTA) > ahora) { v.espera++; if (txt_(n.ENVIADA_CAJA) === 'SI') v.enCaja++; }
      if (n.ESTADO === 'PRESUPUESTO') v.presupuestos++;
      if (n.ESTADO === 'CREDITO') {
        v.porCobrar += num_(n.SALDO_USD); deudores[num_(n.CLIENTE_ID)] = true;
        const ve = fecha_(n.VENCE);
        if (ve && ve < hoy) v.vencido += num_(n.SALDO_USD);
      }
    });
    v.clientesDeuda = Object.keys(deudores).length;
    ['hoy', 'hoyDivisas', 'mes', 'utilidadHoy', 'utilidadMes', 'porCobrar', 'vencido'].forEach(function (k) { v[k] = redondear_(v[k]); });
    if (!dinero) { delete v.utilidadHoy; delete v.utilidadMes; }
    if (!puede_(ses, 'cxc') && !dinero) { delete v.porCobrar; delete v.vencido; }
    v.propias = false;
    v.soloHoy = !todas;
    if (!todas) {
      // Vendedor o cajero: solo las ventas del día de su tienda y lo cobrado hoy por método y punto de venta.
      ['mesN', 'mes', 'utilidadMes', 'utilidadHoy'].forEach(function (k) { delete v[k]; });
      const met = {}, hoyISO = diaISO_(new Date()), nom = {}, banco = {};
      metodosPago_().forEach(function (m) { nom[m.codigo] = m.nombre; });
      // Banco de cada punto de venta (la cuenta donde el banco liquida el lote).
      puntosVenta_().forEach(function (pv) { if (pv.cuenta) banco[pv.sede + '|' + pv.terminal] = pv.cuenta; });
      const h = Repo.anuales('PAGOS').filter(function (x) { return x.slice(-4) === String(new Date().getFullYear()); });
      h.forEach(function (hj) {
        Repo.filas(hj).forEach(function (p) {
          if (p.ESTADO !== 'ACTIVO' || !enSede(p.SEDE) || !tieneSede_(ses, txt_(p.SEDE)) || diaISO_(p.FECHA) !== hoyISO) return;
          const k = txt_(p.METODO) + (txt_(p.TERMINAL) ? ' · ' + txt_(p.TERMINAL) : '');
          met[k] = met[k] || { metodo: (nom[txt_(p.METODO)] || txt_(p.METODO)) + (txt_(p.TERMINAL) ? ' · ' + txt_(p.TERMINAL) : ''), moneda: txt_(p.MONEDA), monto: 0, usd: 0, n: 0,
            banco: txt_(p.TERMINAL) ? banco[txt_(p.SEDE) + '|' + txt_(p.TERMINAL)] || '' : '' };
          met[k].monto += num_(p.MONTO); met[k].usd += num_(p.MONTO_USD); met[k].n++;
        });
      });
      v.cobrosHoy = Object.keys(met).map(function (k) { const x = met[k]; x.monto = redondear_(x.monto); x.usd = redondear_(x.usd); return x; })
        .sort(function (a, b) { return b.usd - a.usd; });
    }
    r.ventas = v;
  }

  // Inventario por almacén (a Costo 1)
  const costo = {};
  if (dinero) Repo.filas('ITEMS').forEach(function (i) { costo[num_(i.ID)] = num_(i.COSTO_1); });
  const ex = Repo.hoja('EXISTENCIAS').getDataRange().getValues();
  const h = ex.shift().map(String);
  const cols = [];
  h.forEach(function (k, i) { if (i > 0 && k !== ALMACEN_TRANSITO && enSede(k)) cols.push(i); });
  const iT = h.indexOf(ALMACEN_TRANSITO);
  let valor = 0, unidades = 0, negativos = 0, sinStock = 0, tUnid = 0, tValor = 0;
  ex.forEach(function (fila) {
    const id = num_(fila[0]); if (!id) return;
    const k = costo[id] || 0;
    let suma = 0;
    cols.forEach(function (i) { const q = num_(fila[i]); suma += q; if (q > 0) { valor += q * k; unidades += q; } else if (q < 0) negativos++; });
    if (suma <= 0) sinStock++;
    if (iT >= 0) { const q = num_(fila[iT]); if (q > 0) { tUnid += q; tValor += q * k; } }
  });
  r.inventario = { unidades: unidades, negativos: negativos, items: ex.length, sinStock: sinStock };
  r.transito = { unidades: tUnid };
  if (dinero) { r.inventario.valor = redondear_(valor); r.transito.valor = redondear_(tValor); }

  // Compras y cuentas por pagar
  if (puede_(ses, 'compra_ver') || puede_(ses, 'cxp')) {
    let mes = 0, mesN = 0, saldo = 0, porVencer = 0, vencido = 0, descMes = 0;
    const en7 = sumarDias_(hoy, 8);
    Repo.filas('COMPRAS').forEach(function (c) {
      if (c.ESTADO === 'ANULADA' || !enSede(c.SEDE)) return;
      if (fecha_(c.FECHA) >= iniMes) { mes += num_(c.TOTAL); mesN++; descMes += num_(c.DESCUENTO); }
    });
    // Deuda con proveedores: cuenta corriente de las zonas de las tiendas visibles (incluye el histórico importado).
    const zonasP = zonas_().filter(function (z) { return z.sedes.some(enSede); }).map(function (z) { return z.codigo; });
    Repo.filas('CXP_DOCS').forEach(function (d) {
      if (txt_(d.ESTADO) !== 'PENDIENTE' || zonasP.indexOf(txt_(d.ZONA)) < 0) return;
      const s = num_(d.SALDO);
      if (s <= 0.009) return;
      saldo += s;
      const ve = fecha_(d.VENCE);
      if (ve && ve < hoy) vencido += s; else if (ve && ve < en7) porVencer += s;
    });
    r.compras = { mesN: mesN };
    if (dinero || puede_(ses, 'cxp')) Object.assign(r.compras, { mes: redondear_(mes), descuentosMes: redondear_(descMes), saldo: redondear_(saldo), porVencer: redondear_(porVencer), vencido: redondear_(vencido) });
  }

  // Alertas de costo pendientes (subió / bajó)
  if (puede_(ses, 'alertas_costo')) {
    const pend = Repo.filas('HIST_PRECIOS').filter(function (x) { return txt_(x.CAMPO) === 'COSTO_1' && !bool_(x.REVISADA) && num_(x.ANTERIOR) > 0; });
    r.alertas = {
      total: pend.length,
      suben: pend.filter(function (x) { return num_(x.NUEVO) > num_(x.ANTERIOR); }).length,
      bajan: pend.filter(function (x) { return num_(x.NUEVO) < num_(x.ANTERIOR); }).length,
      ultimas: listarAlertasCosto(token, { pendientes: true, limite: 6 }),
    };
  }

  // Pendientes de inventario
  const tras = Repo.filas('TRASLADOS');
  r.pendientes = {
    ajustes: puede_(ses, 'ajuste_aprobar') ? Repo.filas('AJUSTES').filter(function (a) { return a.ESTADO === 'PENDIENTE' && enSede(a.SEDE); }).length : null,
    traslados: puede_(ses, 'traslado_recibir') ? tras.filter(function (t) { return t.ESTADO === 'EN_TRANSITO' && enSede(t.DESTINO); }).length : null,
    enviados: puede_(ses, 'traslado_emitir') ? tras.filter(function (t) { return t.ESTADO === 'EN_TRANSITO' && enSede(t.ORIGEN); }).length : null,
    solicitudes: puede_(ses, 'traslado_emitir') ? tras.filter(function (t) { return t.ESTADO === 'SOLICITADO' && enSede(t.ORIGEN); }).length : null,
    misSolicitudes: puede_(ses, 'traslado_solicitar') ? tras.filter(function (t) { return t.ESTADO === 'SOLICITADO' && enSede(t.DESTINO); }).length : null,
    cierres: puede_(ses, 'caja_supervisar') ? Repo.filas('CAJAS').filter(function (c) {
      return c.ESTADO === 'CERRADA' && !txt_(c.REVISADA_POR) && enSede(c.SEDE) && !mismoUsuario_(cerroCaja_(c), ses.usuario) &&
        (Math.abs(num_(c.DIF_USD)) > TOL_CAJA || Math.abs(num_(c.DIF_BS)) > TOL_CAJA);
    }).length : null,
    cajasAbiertas: puede_(ses, 'caja_supervisar') ? Repo.filas('CAJAS').filter(function (c) { return c.ESTADO === 'ABIERTA' && enSede(c.SEDE) && diaISO_(c.FECHA_APERTURA) !== diaISO_(new Date()); }).length : null,
    garantias: puede_(ses, 'garantias') ? Repo.filas('GARANTIAS').filter(function (g) { return ['PENDIENTE', 'ENVIADA'].indexOf(g.ESTADO) >= 0 && enSede(g.SEDE); }).length : null,
    zelleProveedor: puede_(ses, 'zelle_aplicar') ? listarZelleProveedor(token, { pendientes: true }).length : null,
    lotes: puede_(ses, 'bancos') ? listarLotes(token, { estado: 'PENDIENTE', sede: sede }).filter(function (l) { return !l.abierto; }).length : null,
    lotesAtrasados: puede_(ses, 'conciliar') ? (function () {
      const l = lotes_(ses, { estado: 'PENDIENTE' }).filter(function (x) { return x.atrasado; });
      return { n: l.length, monto: redondear_(l.reduce(function (s, x) { return s + x.monto; }, 0)), dias: num_(config_('PDV_DIAS_AVISO', '2')) };
    })() : null,
    pagosSN: (puede_(ses, 'bancos') || puede_(ses, 'cxc')) && asegurarPagosSN_(false) ? (function () {
      const dias = num_(config_('PSN_DIAS_AVISO', '3')), hoy = Date.parse(diaISO_(new Date()));
      const l = Repo.filas('PAGOS_SN').filter(function (x) { return txt_(x.ESTADO) === 'PENDIENTE' && (!txt_(x.ZONA) || visibleZona_(ses, txt_(x.ZONA))); });
      return { n: l.length, viejos: l.filter(function (x) { return (hoy - Date.parse(isoDia_(x.FECHA))) / 86400000 > dias; }).length, dias: dias };
    })() : null,
    diferencias: puede_(ses, 'ajuste_aprobar') ? tras.filter(function (t) { return t.DIFERENCIA_RESUELTA === 'PENDIENTE' && (enSede(t.ORIGEN) || enSede(t.DESTINO)); }).length : null,
  };
  if (puede_(ses, 'caja')) r.miCaja = cajaResumen_(cajaAbiertaSede_(sede || sedeCaja_(ses, '')));
  return r;
}
