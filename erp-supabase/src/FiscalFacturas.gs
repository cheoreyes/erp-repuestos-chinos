/* ═════════════ Entrega 13 (versión Supabase): facturas fiscales ═════════════
 * La factura es un documento aparte de la nota:
 * - puede ir a nombre de otro cliente y llevar otros productos (renglones genéricos del libro 177);
 * - puede cubrir uno o varios pagos en Bs (punto, transferencia, pago móvil, pago sin notificar), de una o varias notas;
 * - puede ser a crédito y sin nota (por ejemplo, para que el cliente tramite su pago con retención).
 * El número y el control los da la máquina fiscal. Cada renglón 177 sale del libro de inventario del RIF de la tienda.
 */

const TIPOS_PAGO_FACTURABLES = ['PDV', 'TRANSFERENCIA', 'PAGO_MOVIL', 'SIN_NOTIFICAR'];

function metodosPorCodigo_() {
  const m = {};
  metodosPago_().forEach(function (x) { m[x.codigo] = x; });
  return m;
}
function pagoFacturable_(p, metodos) {
  const m = metodos[txt_(p.METODO)];
  return txt_(p.ESTADO) === 'ACTIVO' && txt_(p.MONEDA) === 'BS' && !!m && TIPOS_PAGO_FACTURABLES.indexOf(m.tipo) >= 0 && num_(p.MONTO) > 0;
}
/** Pagos ya cubiertos por una factura activa: 'HOJA:ID' → factura. */
function pagosFacturados_() {
  const m = {};
  Repo.filas('FACTURA_PAGOS').forEach(function (x) { if (txt_(x.ESTADO) === 'ACTIVO') m[txt_(x.HOJA) + ':' + num_(x.PAGO_ID)] = num_(x.FACTURA_ID); });
  return m;
}
/** Notas facturadas completas al estilo anterior (factura activa sin pagos asociados). */
function notasFacturadasEnteras_() {
  const conPagos = {}, r = {};
  Repo.filas('FACTURA_PAGOS').forEach(function (x) { if (txt_(x.ESTADO) === 'ACTIVO') conPagos[num_(x.FACTURA_ID)] = true; });
  Repo.filas('FACTURAS').forEach(function (f) {
    if (f.ESTADO === 'ACTIVA' && num_(f.NOTA_ID) && !conPagos[num_(f.ID)]) r[num_(f.NOTA_ID)] = txt_(f.NUMERO_FACTURA);
  });
  return r;
}
function pagoResumen_(p, hoja, metodos) {
  const m = metodos[txt_(p.METODO)] || { nombre: txt_(p.METODO) };
  return { hoja: hoja, id: num_(p.ID), fecha: fechaTxt_(p.FECHA), dia: diaISO_(p.FECHA), sede: txt_(p.SEDE), notaId: num_(p.NOTA_ID), nota: txt_(p.NUMERO),
    clienteId: num_(p.CLIENTE_ID), metodo: m.nombre, banco: txt_(p.BANCO) || txt_(p.TERMINAL) || txt_(p.CUENTA), referencia: txt_(p.REFERENCIA),
    montoBs: num_(p.MONTO), tasa: num_(p.TASA), montoUsd: num_(p.MONTO_USD), tipo: txt_(p.TIPO) };
}

/** Bandeja «Por facturar»: pagos en Bs que aún no tienen factura. filtro: {sede, desde, hasta} */
function fiscalPorFacturar(token, filtro) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['facturar', 'fiscal']);
  asegurarFiscal_();
  filtro = filtro || {};
  const metodos = metodosPorCodigo_(), hechos = pagosFacturados_(), enteras = notasFacturadasEnteras_();
  const r = [], clientes = {};
  Repo.anuales('PAGOS').forEach(function (h) {
    Repo.filas(h).forEach(function (p) {
      if (!pagoFacturable_(p, metodos)) return;
      const sede = txt_(p.SEDE);
      if (!visibleSede_(ses, sede) || (filtro.sede && sede !== filtro.sede)) return;
      const d = diaISO_(p.FECHA);
      if ((filtro.desde && d < filtro.desde) || (filtro.hasta && d > filtro.hasta)) return;
      if (hechos[h + ':' + num_(p.ID)] || enteras[num_(p.NOTA_ID)]) return;
      const x = pagoResumen_(p, h, metodos);
      if (x.clienteId && !clientes[x.clienteId]) { const c = Repo.buscar('CLIENTES', 'ID', x.clienteId); clientes[x.clienteId] = c ? txt_(c.NOMBRE) : ''; }
      x.cliente = x.clienteId ? clientes[x.clienteId] : 'CONSUMIDOR FINAL';
      r.push(x);
    });
  });
  return r.sort(function (a, b) { return a.dia < b.dia ? 1 : a.dia > b.dia ? -1 : b.id - a.id; }).slice(0, 600);
}

/** Pagos pedidos ([{hoja, id}]) con su fila, comprobando que se pueden facturar juntos. */
function pagosParaFactura_(ses, lista) {
  const metodos = metodosPorCodigo_(), hechos = pagosFacturados_();
  return (lista || []).map(function (x) {
    const h = txt_(x.hoja);
    if (!/^PAGOS(_\d{4})?$/.test(h)) throw new Error('Pago no válido.');
    const p = Repo.buscar(h, 'ID', num_(x.id));
    if (!p) throw new Error('No existe el pago ' + x.id + '.');
    if (!pagoFacturable_(p, metodos)) throw new Error('El pago de ' + txt_(p.NUMERO) + ' no es un pago en Bs facturable (punto, transferencia o pago móvil).');
    if (hechos[h + ':' + num_(p.ID)]) throw new Error('El pago de ' + txt_(p.NUMERO) + ' (ref. ' + txt_(p.REFERENCIA) + ') ya está en otra factura.');
    exigirSede_(ses, txt_(p.SEDE));
    p._hoja = h;
    return p;
  });
}

/** Lo que va en una factura nueva: tienda, RIF, pagos, notas, total en Bs y cliente propuesto. ctx: {notaId} | {pagos:[…]} | {credito:true, sede} */
function contextoFactura_(ses, ctx) {
  ctx = ctx || {};
  const metodos = metodosPorCodigo_();
  let sede = txt_(ctx.sede), pagos = [], notas = [], totalBs = 0, tasa = 0, clienteId = 0, origen = 'CREDITO';
  if (num_(ctx.notaId)) {
    const n = nota_(ctx.notaId);
    if (n.TIPO !== 'VENTA' || ['PAGADA', 'CREDITO'].indexOf(n.ESTADO) < 0) throw new Error('Solo se facturan notas de entrega pagadas o a crédito (' + n.NUMERO + ' está ' + String(n.ESTADO).toLowerCase() + ').');
    if (Math.abs(num_(n.AJUSTE_USD)) > 0.005 || Repo.buscarTodos('DEVOLUCIONES', 'NOTA_ID', num_(n.ID)).length) throw new Error('La nota ' + n.NUMERO + ' tiene devoluciones o cambios: ya no se puede facturar.');
    if (notasFacturadasEnteras_()[num_(n.ID)]) throw new Error('La nota ' + n.NUMERO + ' ya tiene la factura ' + txt_(n.FACTURA) + '.');
    sede = txt_(n.SEDE);
    const hechos = pagosFacturados_();
    pagos = pagosDe_('NOTA_ID', num_(n.ID)).filter(function (p) { return pagoFacturable_(p, metodos) && !hechos[p._hoja + ':' + num_(p.ID)]; });
    const yaTiene = Repo.filas('FACTURA_PAGOS').some(function (x) { return txt_(x.ESTADO) === 'ACTIVO' && num_(x.NOTA_ID) === num_(n.ID); });
    if (!pagos.length && yaTiene) throw new Error('Los pagos en Bs de la nota ' + n.NUMERO + ' ya están facturados.');
    notas = [n];
    clienteId = num_(n.CLIENTE_ID);
    tasa = num_(n.TASA);
    origen = 'NOTA';
    totalBs = pagos.length ? pagos.reduce(function (s, p) { return s + num_(p.MONTO); }, 0) : desgloseFactura_(n, ivaVentaPct_()).totalBs;
  } else if ((ctx.pagos || []).length) {
    pagos = pagosParaFactura_(ses, ctx.pagos);
    sede = txt_(pagos[0].SEDE);
    const rif = rifDeSede_(sede);
    pagos.forEach(function (p) { if (rifDeSede_(txt_(p.SEDE)) !== rif) throw new Error('Los pagos elegidos son de tiendas con RIF distinto: no van en la misma factura.'); });
    const vistas = {};
    pagos.forEach(function (p) { const id = num_(p.NOTA_ID); if (id && !vistas[id]) { vistas[id] = true; notas.push(nota_(id)); } });
    clienteId = num_(pagos[0].CLIENTE_ID) || (notas[0] ? num_(notas[0].CLIENTE_ID) : 0);
    tasa = num_(pagos[0].TASA);
    origen = 'PAGOS';
    totalBs = pagos.reduce(function (s, p) { return s + num_(p.MONTO); }, 0);
  } else {
    if (!sede) throw new Error('Elige la tienda de la factura.');
    exigirSede_(ses, sede);
    totalBs = num_(ctx.totalBs);
  }
  if (!tasa) tasa = tasaBcvOficial_(diaISO_(new Date()));
  // Retenciones de IVA cobradas con las notas (forma de pago «Retención de IVA») que aún no tienen factura.
  const hechos2 = pagosFacturados_(), retPagos = [];
  notas.forEach(function (n) {
    pagosDe_('NOTA_ID', num_(n.ID)).forEach(function (p) {
      const m = metodos[txt_(p.METODO)];
      if (m && m.tipo === 'RETENCION' && txt_(p.ESTADO) === 'ACTIVO' && !hechos2[p._hoja + ':' + num_(p.ID)]) retPagos.push(p);
    });
  });
  const pagadoBs = redondear_(pagos.reduce(function (s, p) { return s + num_(p.MONTO); }, 0));
  const retCobroBs = redondear_(retPagos.reduce(function (s, p) { return s + num_(p.MONTO); }, 0));
  if (retCobroBs && pagos.length) totalBs = pagadoBs + retCobroBs;
  return { sede: sede, rif: rifDeSede_(sede), pagos: pagos, retPagos: retPagos, pagadoBs: pagadoBs, retCobroBs: retCobroBs, notas: notas, totalBs: redondear_(totalBs), tasa: tasa,
    clienteId: clienteId, origen: origen };
}

/** Total y retención de la factura. Sin retención en el cobro, una retención indicada al facturar sube el total (el cliente pagó el neto). */
function totalesRetencion_(c, retPct, totalCredito, especial) {
  const i = ivaVentaPct_() / 100;
  let T = c.origen === 'CREDITO' ? redondear_(num_(totalCredito)) : c.totalBs, retBs = 0, pct = 0;
  if (c.retCobroBs > 0) {
    retBs = c.retCobroBs;
    const iva = T * i / (1 + i);
    pct = iva > 0 ? redondear_(retBs / iva * 100, 0) : 0;
  } else if (especial && num_(retPct) > 0) {
    pct = Math.min(100, num_(retPct));
    if (c.pagos.length) T = redondear_(c.pagadoBs / (1 - pct / 100 * i / (1 + i)));
    retBs = redondear_(T * i / (1 + i) * pct / 100);
  }
  return { totalBs: T, retBs: retBs, retPct: pct, netoBs: redondear_(T - retBs) };
}

function libroActivo_(rif) {
  if (!rif) return false;
  const ini = inicioFiscal_(rif);
  return !!ini && periodoDe_(new Date()) >= ini;
}

/**
 * Renglones 177 propuestos para una base en Bs: primero los códigos de lo vendido (equivalencias recordadas) con existencia,
 * luego los demás con más existencia en Bs. Se toman unidades hasta acercarse a base / margen objetivo y la base se reparte
 * en proporción al costo (mismo margen en todos los renglones).
 */
function proponerRenglones_(rif, totalBs, codigosInternos) {
  const ivaPct = ivaVentaPct_();
  const base = redondear_(totalBs / (1 + ivaPct / 100));
  const r = { base: base, iva: redondear_(totalBs - base), ivaPct: ivaPct, renglones: [], aviso: '' };
  if (!(base > 0)) return r;
  const lib = calcularLibroFiscal_(rif, periodoDe_(new Date()));
  const disp = {};
  Object.keys(lib.filas).forEach(function (c) { const f = lib.filas[c]; if (f.finU > 0 && f.finBs > 0) disp[c] = { u: f.finU, costo: costoSalida_(f, f.outU, 1), bs: f.finBs }; });
  const eq = {};
  Repo.filas('FISCAL_EQUIV').forEach(function (e) { if (normRif_(e.RIF) === rif) eq[txt_(e.CODIGO_INTERNO)] = txt_(e.CODIGO); });
  const orden = [], usados = {};
  (codigosInternos || []).forEach(function (ci) { const c = eq[ci]; if (c && disp[c] && !usados[c]) { usados[c] = true; orden.push(c); } });
  Object.keys(disp).filter(function (c) { return !usados[c]; }).sort(function (a, b) { return disp[b].bs - disp[a].bs; }).forEach(function (c) { orden.push(c); });
  const margen = Math.max(1, num_(config_('FISCAL_MARGEN', '1.15')) || 1.15);
  const objetivo = base / margen;
  let acum = 0;
  const lineas = [];
  for (let i = 0; i < orden.length && lineas.length < 12 && acum < objetivo * 0.97; i++) {
    const c = orden[i], d = disp[c];
    const q = Math.min(d.u, Math.floor((objetivo - acum) / d.costo + 1e-9));
    if (q < 1) continue;
    lineas.push({ codigo: c, cantidad: q, costoU: d.costo });
    acum += q * d.costo;
  }
  if (!lineas.length) {
    const barato = orden.filter(function (c) { return disp[c].costo <= base; }).sort(function (a, b) { return disp[b].costo - disp[a].costo; })[0];
    if (!barato) { r.aviso = 'No hay existencia en el libro 177 con costo menor que la base de la factura: elige los renglones a mano.'; return r; }
    lineas.push({ codigo: barato, cantidad: 1, costoU: disp[barato].costo });
    acum = disp[barato].costo;
  }
  r.renglones = repartirBase_(lineas.map(function (l) {
    return { codigo: l.codigo, descripcion: lib.codigos[l.codigo] ? txt_(lib.codigos[l.codigo].DESCRIPCION) : '', cantidad: l.cantidad, costoU: redondear_(l.costoU, 4),
      costoBs: redondear_(l.cantidad * l.costoU), existencia: disp[l.codigo].u };
  }), base, r.iva);
  r.margen = acum > 0 ? redondear_(base / acum, 4) : 0;
  return r;
}
/** Reparte la base y el IVA en proporción al costo de cada renglón; el último absorbe el redondeo. */
function repartirBase_(renglones, base, iva) {
  const costo = renglones.reduce(function (s, l) { return s + l.costoBs; }, 0);
  let rb = base, ri = iva;
  renglones.forEach(function (l, i) {
    const ult = i === renglones.length - 1;
    l.baseBs = ult ? redondear_(rb) : redondear_(costo > 0 ? base * l.costoBs / costo : base / renglones.length);
    l.ivaBs = ult ? redondear_(ri) : redondear_(base > 0 ? iva * l.baseBs / base : 0);
    l.totalBs = redondear_(l.baseBs + l.ivaBs);
    rb -= l.baseBs; ri -= l.ivaBs;
  });
  return renglones;
}

function codigosInternosDeNotas_(notas) {
  const r = [];
  notas.forEach(function (n) {
    Repo.buscarTodos('NOTAS_DET', 'NOTA_ID', num_(n.ID)).forEach(function (d) {
      const it = Repo.buscar('ITEMS', 'ID', num_(d.ITEM_ID));
      if (it && r.indexOf(txt_(it.CODIGO_INTERNO)) < 0) r.push(txt_(it.CODIGO_INTERNO));
    });
  });
  return r;
}

/** Lo que muestra el diálogo de la factura antes de emitirla. ctx: {notaId} | {pagos:[{hoja,id}]} | {credito:true, sede, totalBs} */
function prepararFactura(token, ctx) {
  const ses = sesion_(token);
  exigir_(ses, 'facturar');
  asegurarFiscal_();
  const c = contextoFactura_(ses, ctx);
  const metodos = metodosPorCodigo_();
  let cliente = null;
  if (c.clienteId) { const f = Repo.buscar('CLIENTES', 'ID', c.clienteId); if (f) cliente = { id: num_(f.ID), nombre: txt_(f.NOMBRE), tipoDoc: txt_(f.TIPO_DOC) || 'V', documento: txt_(f.DOCUMENTO), contribuyente: txt_(f.CONTRIBUYENTE) || 'NATURAL' }; }
  const especial = !!cliente && esEspecial_(Repo.buscar('CLIENTES', 'ID', cliente.id));
  const retDef = num_(config_('RETENCION_IVA_PCT', '75')) || 75;
  const tr = totalesRetencion_(c, especial ? retDef : 0, c.totalBs, especial);
  c.totalBs = tr.totalBs;
  const activo = libroActivo_(c.rif);
  const prop = activo ? proponerRenglones_(c.rif, c.totalBs, codigosInternosDeNotas_(c.notas))
    : { base: redondear_(c.totalBs / (1 + ivaVentaPct_() / 100)), ivaPct: ivaVentaPct_(), renglones: [], aviso: '' };
  prop.iva = redondear_(c.totalBs - prop.base);
  return { sede: c.sede, rif: c.rif, libroActivo: activo, origen: c.origen, totalBs: c.totalBs, tasa: c.tasa, cliente: cliente,
    notas: c.notas.map(function (n) { return { id: num_(n.ID), numero: txt_(n.NUMERO), totalUsd: num_(n.TOTAL_USD), cliente: txt_(n.CLIENTE_NOMBRE) }; }),
    pagos: c.pagos.map(function (p) { return pagoResumen_(p, p._hoja, metodos); }),
    base: prop.base, iva: prop.iva, ivaPct: prop.ivaPct, renglones: prop.renglones, aviso: prop.aviso, margen: prop.margen || 0,
    diasCredito: num_(config_('DIAS_CREDITO_CLIENTE', '15')) || 15,
    especial: especial, retPctDefecto: retDef, retCobroBs: c.retCobroBs, pagadoBs: c.pagadoBs, retBs: tr.retBs, retPct: tr.retPct, netoBs: tr.netoBs };
}

/** Vuelve a proponer renglones (al cambiar el total de una factura a crédito, o al pedir otra propuesta). */
function proponerRenglonesFactura(token, sede, totalBs, notaIds) {
  const ses = sesion_(token);
  exigir_(ses, 'facturar');
  asegurarFiscal_();
  exigirSede_(ses, sede);
  const rif = rifDeSede_(sede);
  if (!libroActivo_(rif)) return { renglones: [], base: redondear_(num_(totalBs) / (1 + ivaVentaPct_() / 100)) };
  const notas = (notaIds || []).map(function (id) { return nota_(id); });
  return proponerRenglones_(rif, num_(totalBs), codigosInternosDeNotas_(notas));
}

/** Costo 177 de un código (existencia y costo promedio del mes en curso), para agregar un renglón a mano. */
function costoCodigoFiscal(token, sede, codigo) {
  const ses = sesion_(token);
  exigir_(ses, 'facturar');
  const rif = rifDeSede_(sede);
  const lib = calcularLibroFiscal_(rif, periodoDe_(new Date()));
  const c = txt_(codigo).toUpperCase(), f = lib.filas[c];
  if (!lib.codigos[c]) throw new Error('El código ' + c + ' no existe en el libro 177.');
  return { codigo: c, descripcion: txt_(lib.codigos[c].DESCRIPCION), existencia: f ? f.finU : 0, costoU: f && f.finU > 0 ? redondear_(costoSalida_(f, f.outU, 1), 4) : 0 };
}

/**
 * Emite la factura fiscal.
 * datos: {notaId | pagos | credito, sede, totalBs (solo a crédito sin pagos), clienteId, numero, control, condicion, dias, observacion,
 *         renglones: [{codigo, cantidad, baseBs}]}
 */
function emitirFacturaFiscal(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'facturar');
  asegurarFiscal_();
  datos = datos || {};
  const numero = txt_(datos.numero).toUpperCase().replace(/\s+/g, '');
  const control = txt_(datos.control).toUpperCase().replace(/\s+/g, '');
  if (!numero) throw new Error('Escribe el número de factura que dio la máquina fiscal.');
  if (!control) throw new Error('Escribe el número de control de la factura.');
  return conLock_(function () {
    const c = contextoFactura_(ses, datos);
    const cliRet = num_(datos.clienteId) ? Repo.buscar('CLIENTES', 'ID', num_(datos.clienteId)) : null;
    if (num_(datos.retPct) > 0 && !c.retCobroBs && !esEspecial_(cliRet)) throw new Error('Solo un cliente contribuyente especial retiene IVA.');
    const tr = totalesRetencion_(c, datos.retPct, datos.totalBs, esEspecial_(cliRet));
    const retEnt = tr.retBs && !c.retPagos.length && txt_(datos.retEstado) === 'ENTREGADA' ? datosComprobante_(datos.retComprobante, datos.retFecha) : null;
    if (retEnt) comprobanteLibre_(retEnt.comp, num_(cliRet && cliRet.ID), 0);
    c.totalBs = tr.totalBs;
    if (!(c.totalBs > 0)) throw new Error('Escribe el total en Bs de la factura.');
    const sede = c.sede;
    ses.sede = sede;
    const repetida = Repo.filas('FACTURAS').find(function (f) {
      return f.ESTADO === 'ACTIVA' && txt_(f.SEDE) === sede && (txt_(f.NUMERO_FACTURA) === numero || txt_(f.NUMERO_CONTROL) === control);
    });
    if (repetida) throw new Error('En ' + sede + ' ya existe la factura ' + repetida.NUMERO_FACTURA + ' (control ' + repetida.NUMERO_CONTROL + '). Revisa los números.');
    if (!num_(datos.clienteId)) throw new Error('Elige o registra el cliente de la factura (cédula o RIF).');
    const cliente = clienteFila_(datos.clienteId);
    if (limpiarDoc_(cliente.DOCUMENTO).replace(/\D/g, '').length < 9) {
      throw new Error('Para facturar, el cliente ' + txt_(cliente.NOMBRE) + ' necesita el RIF completo (9 dígitos, ej. V-12345678-9): edítalo en Clientes.');
    }
    const ivaPct = ivaVentaPct_();
    const baseBs = redondear_(c.totalBs / (1 + ivaPct / 100)), ivaBs = redondear_(c.totalBs - baseBs);
    // Renglones 177 (si el libro del RIF ya arrancó).
    const activo = libroActivo_(c.rif);
    let renglones = [], costoBs = 0;
    const periodo = periodoDe_(new Date());
    if (activo) {
      exigirPeriodoAbierto_(c.rif, periodo);
      const lib = calcularLibroFiscal_(c.rif, periodo);
      const junto = {};
      renglones = (datos.renglones || []).map(function (l) {
        const cod = txt_(l.codigo).toUpperCase(), q = num_(l.cantidad), b = redondear_(num_(l.baseBs));
        if (!lib.codigos[cod]) throw new Error('El código ' + cod + ' no existe en el libro 177.');
        if (!(q > 0) || Math.round(q) !== q) throw new Error('La cantidad de ' + cod + ' debe ser un número entero mayor que cero.');
        const f = lib.filas[cod] || { finU: 0, finBs: 0 };
        const antes = junto[cod] || 0;
        junto[cod] = antes + q;
        if (junto[cod] > f.finU) throw new Error('El código ' + cod + ' tiene ' + f.finU + ' en existencia fiscal; no alcanza para ' + junto[cod] + '.');
        const costo = redondear_(costoSalida_(f, (f.outU || 0) + antes, q));
        if (b + 0.005 < costo) throw new Error('El renglón ' + cod + ' queda por debajo de su costo (Bs ' + costo.toFixed(2) + ').');
        return { codigo: cod, descripcion: txt_(lib.codigos[cod].DESCRIPCION), cantidad: q, costoBs: costo, baseBs: b };
      });
      if (!renglones.length) throw new Error('Agrega los renglones 177 de la factura.');
      const suma = renglones.reduce(function (s, l) { return s + l.baseBs; }, 0);
      if (Math.abs(suma - baseBs) > 0.05) throw new Error('Los renglones suman Bs ' + suma.toFixed(2) + ' y la base de la factura es Bs ' + baseBs.toFixed(2) + '.');
      renglones[renglones.length - 1].baseBs = redondear_(renglones[renglones.length - 1].baseBs + baseBs - suma);
      let ri = ivaBs;
      renglones.forEach(function (l, i) {
        l.ivaBs = i === renglones.length - 1 ? redondear_(ri) : redondear_(ivaBs * l.baseBs / baseBs);
        ri -= l.ivaBs; l.totalBs = redondear_(l.baseBs + l.ivaBs);
      });
      costoBs = redondear_(renglones.reduce(function (s, l) { return s + l.costoBs; }, 0));
    }
    const credito = (txt_(datos.condicion) || (c.origen === 'CREDITO' ? 'CREDITO' : 'CONTADO')) === 'CREDITO';
    const dias = credito ? Math.max(0, num_(datos.dias)) : 0;
    const metodos = metodosPorCodigo_();
    const tipoPago = c.pagos.map(function (p) { const m = metodos[txt_(p.METODO)]; return (m ? m.nombre : txt_(p.METODO)) + (txt_(p.BANCO) || txt_(p.TERMINAL) ? ' ' + (txt_(p.BANCO) || txt_(p.TERMINAL)) : ''); })
      .filter(function (x, i, a) { return a.indexOf(x) === i; }).join(' / ');
    const id = Repo.siguiente('FACTURA');
    const hoy = new Date();
    const fila = {
      ID: id, FECHA: hoy, NOTA_ID: c.notas.length === 1 ? num_(c.notas[0].ID) : '', NOTA_NUMERO: c.notas.map(function (n) { return txt_(n.NUMERO); }).join(', '), SEDE: sede,
      CLIENTE_ID: num_(cliente.ID), CLIENTE_DOC: (txt_(cliente.TIPO_DOC) || 'V') + '-' + txt_(cliente.DOCUMENTO), CLIENTE_NOMBRE: txt_(cliente.NOMBRE),
      NUMERO_FACTURA: numero, NUMERO_CONTROL: control, IVA_PCT: ivaPct, TASA: c.tasa,
      TOTAL_USD: c.tasa ? redondear_(c.totalBs / c.tasa) : 0, BASE_USD: c.tasa ? redondear_(baseBs / c.tasa) : 0, IVA_USD: c.tasa ? redondear_(ivaBs / c.tasa) : 0,
      TOTAL_BS: c.totalBs, BASE_BS: baseBs, IVA_BS: ivaBs, ESTADO: 'ACTIVA', USUARIO: ses.usuario,
      RIF: c.rif ? rifFiscal_(c.rif).rif : '', ORIGEN: c.origen, CONDICION: credito ? 'CREDITO' : 'CONTADO', DIAS: credito ? dias : '', VENCE: credito ? sumarDias_(hoy, dias) : '',
      NOTAS: c.notas.map(function (n) { return num_(n.ID); }).join(','), COSTO_BS: activo ? costoBs : '', SALDO_BS: credito ? tr.netoBs : 0,
      OBSERVACION: txt_(datos.observacion), TIPO_PAGO: tipoPago + (tr.retBs ? (tipoPago ? ' / ' : '') + 'Retención IVA ' + tr.retPct + ' %' : ''), RET_PCT: tr.retPct || '', RET_BS: tr.retBs || '',
    };
    Repo.insertar('FACTURAS', [fila]);
    if (renglones.length) {
      Repo.insertar('FACTURAS_DET', renglones.map(function (l) {
        return { FACTURA_ID: id, CODIGO: l.codigo, DESCRIPCION: l.descripcion, CANTIDAD: l.cantidad, COSTO_BS: l.costoBs, BASE_BS: l.baseBs, IVA_BS: l.ivaBs, TOTAL_BS: l.totalBs };
      }));
      const id0 = Repo.reservar('FISCAL_MOV', renglones.length) + 1;
      Repo.insertarLotes('FISCAL_MOV', renglones.map(function (l, i) {
        return { ID: id0 + i, RIF: fila.RIF, FECHA: hoy, PERIODO: periodo, CODIGO: l.codigo, TIPO: 'SALIDA', CANTIDAD: l.cantidad, COSTO_BS: l.costoBs,
          DOCUMENTO: 'FACT ' + numero + ' · ' + fila.CLIENTE_NOMBRE, MOTIVO: 'Factura ' + numero + ' control ' + control, USUARIO: ses.usuario, ESTADO: 'ACTIVO', REGISTRADO: hoy, FACTURA_ID: id };
      }));
    }
    // Retención: la del cobro se enlaza a la factura; la indicada al facturar se registra como pendiente.
    if (tr.retBs) {
      const ivaFila = ivaBs;
      if (c.retPagos.length) {
        c.retPagos.forEach(function (p) {
          const ex = retencionDePago_(p._hoja, num_(p.ID));
          const extra = { FACTURA_ID: id, FACTURA: numero, PCT: tr.retPct, IVA_BS: ivaFila, CLIENTE_ID: num_(cliente.ID), CLIENTE_DOC: fila.CLIENTE_DOC, CLIENTE_NOMBRE: fila.CLIENTE_NOMBRE };
          if (ex) Repo.actualizar('RETENCIONES', ex._fila, extra); else crearRetencionDePago_(ses, p, p._hoja, extra);
        });
      } else {
        Repo.insertar('RETENCIONES', [{ ID: Repo.siguiente('RETENCION'), FECHA: hoy, SEDE: sede, RIF: fila.RIF, CLIENTE_ID: num_(cliente.ID), CLIENTE_DOC: fila.CLIENTE_DOC,
          CLIENTE_NOMBRE: fila.CLIENTE_NOMBRE, NOTA_ID: fila.NOTA_ID, NOTA_NUMERO: fila.NOTA_NUMERO, FACTURA_ID: id, FACTURA: numero, PCT: tr.retPct, IVA_BS: ivaFila,
          MONTO_BS: tr.retBs, ESTADO: retEnt ? 'ENTREGADA' : 'PENDIENTE', COMPROBANTE: retEnt ? retEnt.comp : '', FECHA_COMPROBANTE: retEnt ? retEnt.fecha : '',
          ENTREGADA_POR: retEnt ? ses.usuario : '', USUARIO: ses.usuario, REGISTRADA: hoy }]);
      }
    }
    const todosPagos = c.pagos.concat(c.retPagos);
    if (todosPagos.length) {
      Repo.insertar('FACTURA_PAGOS', todosPagos.map(function (p) {
        return { FACTURA_ID: id, PAGO_ID: num_(p.ID), HOJA: p._hoja, NOTA_ID: num_(p.NOTA_ID), NOTA_NUMERO: txt_(p.NUMERO), MONTO_BS: num_(p.MONTO), ESTADO: 'ACTIVO' };
      }));
    }
    // Las notas no cambian de cliente ni de productos: solo se anota la factura y el IVA (para calcular su utilidad sin él).
    c.notas.forEach(function (n) {
      const parte = c.pagos.length ? c.pagos.filter(function (p) { return num_(p.NOTA_ID) === num_(n.ID); }).reduce(function (s, p) { return s + num_(p.MONTO); }, 0) : c.totalBs;
      const ivaUsd = num_(n.TASA) ? redondear_(ivaBs * (parte / c.totalBs) / num_(n.TASA)) : 0;
      const cambios = { IVA_USD: redondear_(num_(n.IVA_USD) + ivaUsd) };
      if (!txt_(n.FACTURA)) { cambios.FACTURA = numero; cambios.CONTROL_FISCAL = control; }
      Repo.actualizar('NOTAS', n._fila, cambios);
    });
    auditar_(ses, 'VENTAS', 'FACTURA_FISCAL', numero, { control: control, totalBs: c.totalBs, cliente: fila.CLIENTE_DOC, origen: c.origen, notas: fila.NOTA_NUMERO,
      pagos: c.pagos.length, renglones: renglones.length, condicion: fila.CONDICION });
    return facturaObj_(fila);
  });
}

/** Detalle de una factura: renglones 177 y pagos que cubre. */
function detalleFactura(token, id) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['facturar', 'venta_ver', 'fiscal']);
  asegurarFiscal_();
  const f = Repo.buscar('FACTURAS', 'ID', num_(id));
  if (!f || !visibleSede_(ses, txt_(f.SEDE))) throw new Error('No existe la factura.');
  const r = facturaObj_(f);
  r.retenciones = Repo.buscarTodos('RETENCIONES', 'FACTURA_ID', num_(id)).filter(function (x) { return txt_(x.ESTADO) !== 'ANULADA'; }).map(retencionObj_);
  r.renglones = Repo.buscarTodos('FACTURAS_DET', 'FACTURA_ID', num_(id)).map(function (d) {
    return { codigo: txt_(d.CODIGO), descripcion: txt_(d.DESCRIPCION), cantidad: num_(d.CANTIDAD), costoBs: num_(d.COSTO_BS), baseBs: num_(d.BASE_BS), ivaBs: num_(d.IVA_BS), totalBs: num_(d.TOTAL_BS) };
  });
  const metodos = metodosPorCodigo_();
  r.pagos = Repo.buscarTodos('FACTURA_PAGOS', 'FACTURA_ID', num_(id)).filter(function (x) { return txt_(x.ESTADO) === 'ACTIVO' || f.ESTADO !== 'ACTIVA'; }).map(function (x) {
    const p = Repo.buscar(txt_(x.HOJA), 'ID', num_(x.PAGO_ID));
    return p ? pagoResumen_(p, txt_(x.HOJA), metodos) : { nota: txt_(x.NOTA_NUMERO), montoBs: num_(x.MONTO_BS) };
  });
  return r;
}

/** Al anular una factura: sus renglones vuelven al libro y sus pagos quedan otra vez por facturar. */
function deshacerFacturaFiscal_(ses, f, motivo) {
  asegurarFiscal_();
  const entregada = Repo.buscarTodos('RETENCIONES', 'FACTURA_ID', num_(f.ID)).find(function (r) { return txt_(r.ESTADO) === 'ENTREGADA'; });
  if (entregada) throw new Error('La retención de esta factura ya se entregó (comprobante ' + txt_(entregada.COMPROBANTE) + '): primero márcala como pendiente.');
  const movs = Repo.filas('FISCAL_MOV').filter(function (m) { return num_(m.FACTURA_ID) === num_(f.ID) && txt_(m.ESTADO) !== 'ANULADO'; });
  if (movs.length) exigirPeriodoAbierto_(normRif_(movs[0].RIF), txt_(movs[0].PERIODO));
  movs.forEach(function (m) { Repo.actualizar('FISCAL_MOV', m._fila, { ESTADO: 'ANULADO', ANULADO_POR: ses.usuario, MOTIVO_ANULACION: motivo }); });
  Repo.buscarTodos('FACTURA_PAGOS', 'FACTURA_ID', num_(f.ID)).forEach(function (x) { if (txt_(x.ESTADO) === 'ACTIVO') Repo.actualizar('FACTURA_PAGOS', x._fila, { ESTADO: 'ANULADO' }); });
  // Retenciones: la del cobro sigue viva sin factura; la indicada al facturar se anula (si ya se entregó, no se puede anular la factura).
  Repo.buscarTodos('RETENCIONES', 'FACTURA_ID', num_(f.ID)).forEach(function (r) {
    if (txt_(r.ESTADO) === 'ANULADA') return;
    if (txt_(r.HOJA)) Repo.actualizar('RETENCIONES', r._fila, { FACTURA_ID: '', FACTURA: '' });
    else Repo.actualizar('RETENCIONES', r._fila, { ESTADO: 'ANULADA', OBSERVACION: 'Factura anulada: ' + motivo });
  });
}

/* ═════════════ Retención de IVA (contribuyentes especiales) ═════════════
 * En el cobro, la retención es una forma de pago en Bs que no entra a la caja ni al banco: queda pendiente hasta que el cliente
 * entrega el comprobante. También se puede indicar al emitir la factura (factura a crédito o pagos ya registrados sin retención).
 */
function asegurarMetodoRetencion_() {
  if (Repo.filas('METODOS_PAGO').some(function (m) { return txt_(m.CODIGO) === 'RETENCION_IVA'; })) return;
  const m = METODOS_INICIALES.filter(function (x) { return x[0] === 'RETENCION_IVA'; })[0];
  Repo.insertar('METODOS_PAGO', [{ CODIGO: m[0], NOMBRE: m[1], GRUPO: m[2], MONEDA: m[3], TIPO: m[4], PIDE: m[5], ACTIVO: m[6], ORDEN: m[7] }]);
  CacheService.getScriptCache().remove('METODOS');
}
function esEspecial_(cli) { return !!cli && txt_(cli.CONTRIBUYENTE).toUpperCase() === 'ESPECIAL'; }

/** En el cobro: solo un contribuyente especial retiene, y como máximo el 100 % del IVA de la venta. T: total de la venta en $. */
function validarRetencionCobro_(pagos, cli, T) {
  const ret = (pagos || []).filter(function (p) { return p.tipo === 'RETENCION'; });
  if (!ret.length) return;
  if (!esEspecial_(cli)) throw new Error('Solo un cliente contribuyente especial puede retener IVA. Revisa el tipo de contribuyente del cliente.');
  const i = ivaVentaPct_() / 100;
  const ivaUsd = T * i / (1 + i), usd = ret.reduce(function (s, p) { return s + p.usd; }, 0);
  if (usd > ivaUsd + 0.01) throw new Error('La retención (Bs ' + ret.reduce(function (s, p) { return s + p.monto; }, 0).toFixed(2) + ') es mayor que el IVA de la venta.');
}

function retencionObj_(r) {
  return { id: num_(r.ID), fecha: fechaTxt_(r.FECHA), dia: diaISO_(r.FECHA), sede: txt_(r.SEDE), rif: txt_(r.RIF), clienteId: num_(r.CLIENTE_ID), clienteDoc: txt_(r.CLIENTE_DOC),
    cliente: txt_(r.CLIENTE_NOMBRE), nota: txt_(r.NOTA_NUMERO), pagoId: num_(r.PAGO_ID), hoja: txt_(r.HOJA), facturaId: num_(r.FACTURA_ID), factura: txt_(r.FACTURA),
    pct: num_(r.PCT), ivaBs: num_(r.IVA_BS), montoBs: num_(r.MONTO_BS), estado: txt_(r.ESTADO), comprobante: txt_(r.COMPROBANTE), fechaComprobante: isoDia_(r.FECHA_COMPROBANTE),
    entregadaPor: txt_(r.ENTREGADA_POR), observacion: txt_(r.OBSERVACION) };
}

/** Valida el comprobante de retención: 14 dígitos y fecha. La fecha se guarda como texto yyyy-mm-dd (no cambia de día por la zona horaria). */
function datosComprobante_(comprobante, fecha) {
  const comp = txt_(comprobante).replace(/\D/g, '');
  if (comp.length !== 14) throw new Error('El número de comprobante de retención tiene 14 dígitos (año, mes y correlativo).');
  const fc = isoDia_(fecha);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fc)) throw new Error('Indica la fecha del comprobante de retención.');
  return { comp: comp, fecha: fc };
}
function comprobanteLibre_(comp, clienteId, idRet) {
  if (!Repo.existe('RETENCIONES')) return;
  const repetido = Repo.filas('RETENCIONES').find(function (x) { return txt_(x.ESTADO) === 'ENTREGADA' && txt_(x.COMPROBANTE) === comp && num_(x.CLIENTE_ID) === num_(clienteId) && num_(x.ID) !== num_(idRet || 0); });
  if (repetido) throw new Error('El comprobante ' + comp + ' de este cliente ya está anotado en otra retención (' + (txt_(repetido.FACTURA) || txt_(repetido.NOTA_NUMERO)) + ').');
}
/** Retenciones del cobro que se marcaron entregadas en el mismo cobro: se crean ya con su comprobante. */
function retencionesEntregadasCobro_(ses, pagos, filas, hoja) {
  pagos.forEach(function (p, i) {
    if (!p.retEntregada) return;
    asegurarFiscal_();
    comprobanteLibre_(p.retEntregada.comp, num_(filas[i].CLIENTE_ID), 0);
    crearRetencionDePago_(ses, filas[i], hoja, { ESTADO: 'ENTREGADA', COMPROBANTE: p.retEntregada.comp, FECHA_COMPROBANTE: p.retEntregada.fecha, ENTREGADA_POR: ses.usuario });
  });
}

/** Fila de retención de un pago del cobro (se crea al facturarlo o al marcarlo entregado). */
function retencionDePago_(hoja, pagoId) {
  return Repo.filas('RETENCIONES').find(function (r) { return txt_(r.HOJA) === hoja && num_(r.PAGO_ID) === num_(pagoId) && txt_(r.ESTADO) !== 'ANULADA'; }) || null;
}
function crearRetencionDePago_(ses, p, hoja, extra) {
  const cli = num_(p.CLIENTE_ID) ? Repo.buscar('CLIENTES', 'ID', num_(p.CLIENTE_ID)) : null;
  const n = num_(p.NOTA_ID) ? Repo.buscar('NOTAS', 'ID', num_(p.NOTA_ID)) : null;
  const i = ivaVentaPct_() / 100;
  const ivaBs = n ? redondear_(num_(n.TOTAL_USD) * num_(p.TASA) * i / (1 + i)) : 0;
  const fila = Object.assign({ ID: Repo.siguiente('RETENCION'), FECHA: fecha_(p.FECHA) || new Date(), SEDE: txt_(p.SEDE), RIF: rifDeSede_(txt_(p.SEDE)) ? rifFiscal_(rifDeSede_(txt_(p.SEDE))).rif : '',
    CLIENTE_ID: num_(p.CLIENTE_ID), CLIENTE_DOC: cli ? (txt_(cli.TIPO_DOC) || 'V') + '-' + txt_(cli.DOCUMENTO) : '', CLIENTE_NOMBRE: cli ? txt_(cli.NOMBRE) : '',
    NOTA_ID: num_(p.NOTA_ID), NOTA_NUMERO: txt_(p.NUMERO), PAGO_ID: num_(p.ID), HOJA: hoja, PCT: ivaBs ? redondear_(num_(p.MONTO) / ivaBs * 100, 0) : '', IVA_BS: ivaBs,
    MONTO_BS: num_(p.MONTO), ESTADO: 'PENDIENTE', USUARIO: ses.usuario, REGISTRADA: new Date() }, extra || {});
  Repo.insertar('RETENCIONES', [fila]);
  return fila;
}

/** Retenciones pendientes y entregadas. filtro: {estado, desde, hasta, sede} */
function fiscalRetenciones(token, filtro) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['facturar', 'fiscal', 'cxc']);
  asegurarFiscal_();
  filtro = filtro || {};
  const metodos = metodosPorCodigo_(), r = [], vistos = {};
  Repo.filas('RETENCIONES').forEach(function (x) {
    if (txt_(x.ESTADO) === 'ANULADA') return;
    if (txt_(x.HOJA)) {
      const p = Repo.buscar(txt_(x.HOJA), 'ID', num_(x.PAGO_ID));
      if (!p || txt_(p.ESTADO) !== 'ACTIVO') return;
      vistos[txt_(x.HOJA) + ':' + num_(x.PAGO_ID)] = true;
    }
    r.push(retencionObj_(x));
  });
  // Retenciones del cobro que aún no tienen fila (sin factura ni comprobante).
  Repo.anuales('PAGOS').forEach(function (h) {
    Repo.filas(h).forEach(function (p) {
      const m = metodos[txt_(p.METODO)];
      if (!m || m.tipo !== 'RETENCION' || txt_(p.ESTADO) !== 'ACTIVO' || vistos[h + ':' + num_(p.ID)]) return;
      const cli = num_(p.CLIENTE_ID) ? Repo.buscar('CLIENTES', 'ID', num_(p.CLIENTE_ID)) : null;
      r.push({ id: 0, fecha: fechaTxt_(p.FECHA), dia: diaISO_(p.FECHA), sede: txt_(p.SEDE), clienteId: num_(p.CLIENTE_ID), clienteDoc: cli ? (txt_(cli.TIPO_DOC) || 'V') + '-' + txt_(cli.DOCUMENTO) : '',
        cliente: cli ? txt_(cli.NOMBRE) : '', nota: txt_(p.NUMERO), pagoId: num_(p.ID), hoja: h, facturaId: 0, factura: '', pct: 0, montoBs: num_(p.MONTO), estado: 'PENDIENTE', comprobante: '' });
    });
  });
  return r.filter(function (x) {
    if (!visibleSede_(ses, x.sede) || (filtro.sede && x.sede !== filtro.sede)) return false;
    if (filtro.estado && x.estado !== filtro.estado) return false;
    if (filtro.desde && x.dia < filtro.desde) return false;
    if (filtro.hasta && x.dia > filtro.hasta) return false;
    return true;
  }).sort(function (a, b) { return a.dia < b.dia ? 1 : a.dia > b.dia ? -1 : b.id - a.id; });
}

/** Marca una retención como entregada (con el número de comprobante) o la devuelve a pendiente. ref: {id} | {hoja, pagoId} */
function marcarRetencion(token, ref, datos) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['facturar', 'fiscal', 'cxc']);
  asegurarFiscal_();
  datos = datos || {};
  return conLock_(function () {
    let r = num_(ref && ref.id) ? Repo.buscar('RETENCIONES', 'ID', num_(ref.id)) : retencionDePago_(txt_(ref && ref.hoja), num_(ref && ref.pagoId));
    if (!r && ref && ref.hoja) {
      const h = txt_(ref.hoja);
      if (!/^PAGOS(_\d{4})?$/.test(h)) throw new Error('Retención no válida.');
      const p = Repo.buscar(h, 'ID', num_(ref.pagoId));
      if (!p || txt_(p.ESTADO) !== 'ACTIVO') throw new Error('No existe esa retención.');
      exigirSede_(ses, txt_(p.SEDE));
      crearRetencionDePago_(ses, p, h);
      r = retencionDePago_(h, num_(p.ID));
    }
    if (!r || txt_(r.ESTADO) === 'ANULADA') throw new Error('No existe esa retención.');
    exigirSede_(ses, txt_(r.SEDE));
    if (datos.pendiente) {
      if (txt_(r.ESTADO) !== 'ENTREGADA') throw new Error('La retención ya está pendiente.');
      Repo.actualizar('RETENCIONES', r._fila, { ESTADO: 'PENDIENTE', COMPROBANTE: '', FECHA_COMPROBANTE: '', ENTREGADA_POR: '' });
      auditar_(ses, 'FISCAL', 'RETENCION_PENDIENTE', txt_(r.NOTA_NUMERO) || txt_(r.FACTURA), { comprobante: txt_(r.COMPROBANTE) });
      return retencionObj_(Repo.buscar('RETENCIONES', 'ID', num_(r.ID)));
    }
    const k = datosComprobante_(datos.comprobante, datos.fecha), comp = k.comp, fc = k.fecha;
    comprobanteLibre_(comp, num_(r.CLIENTE_ID), num_(r.ID));
    Repo.actualizar('RETENCIONES', r._fila, { ESTADO: 'ENTREGADA', COMPROBANTE: comp, FECHA_COMPROBANTE: fc, ENTREGADA_POR: ses.usuario, OBSERVACION: txt_(datos.observacion) || txt_(r.OBSERVACION) });
    auditar_(ses, 'FISCAL', 'RETENCION_ENTREGADA', txt_(r.FACTURA) || txt_(r.NOTA_NUMERO), { comprobante: comp, montoBs: num_(r.MONTO_BS) });
    return retencionObj_(Repo.buscar('RETENCIONES', 'ID', num_(r.ID)));
  });
}
