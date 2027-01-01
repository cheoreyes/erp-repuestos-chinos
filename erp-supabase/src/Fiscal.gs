/* ═════════════ Entrega 12 (versión Supabase): módulo Fiscal ═════════════
 * Libro de inventario según el art. 177 del Reglamento de la Ley de ISLR, uno por cada RIF de las tiendas.
 * - Códigos genéricos (CTAG-1, CAMP-530…) propios del libro, aparte de los artículos del ERP.
 * - Arranque: se importa el Excel del libro de un mes cerrado; su existencia final es la inicial del mes siguiente.
 * - Entradas: compras con factura de las tiendas de ese RIF. En «Compras por clasificar» se asigna el código 177
 *   a cada artículo (se recuerda) y se escribe la base imponible en Bs de la factura, que se reparte entre las líneas.
 * - Salidas (facturas fiscales) llegan en la Entrega 13; aquí, retiros, autoconsumo y entradas manuales con motivo.
 * - Salidas: primero salen las unidades de existencia inicial a su costo inicial; las que pasen de ella, al promedio
 *   (inicial Bs + entradas Bs) / (inicial und + entradas und). El costo promedio unitario del cierre (final Bs / final und)
 *   pasa al mes siguiente como costo inicial.
 */

const TIPOS_FISCAL = { INICIAL: 'Existencia inicial', ENTRADA: 'Entrada', SALIDA: 'Salida', RETIRO: 'Retiro', AUTOCONSUMO: 'Autoconsumo' };
const TIPOS_FISCAL_MANUAL = ['ENTRADA', 'RETIRO', 'AUTOCONSUMO'];

function asegurarFiscal_() {
  ['FISCAL_CODIGOS', 'FISCAL_PERIODOS', 'FISCAL_MOV', 'FISCAL_EQUIV', 'FISCAL_COMPRAS', 'FACTURAS', 'FACTURAS_DET', 'FACTURA_PAGOS', 'RETENCIONES', 'FISCAL_CXP_PAGOS'].forEach(function (t) {
    if (!Repo.existe(t) || TABLAS[t].some(function (c) { return Repo.encabezados(t).indexOf(c) < 0; })) crearTabla_(Repo.libro(), t, TABLAS[t], COLUMNAS_TEXTO[t]);
  });
}

function periodoDe_(d) { d = fecha_(d); return d ? Utilities.formatDate(d, zona_(), 'yyyy-MM') : ''; }
function periodoSig_(p, n) {
  const a = Number(p.slice(0, 4)), m = Number(p.slice(5, 7)) - 1 + (n === undefined ? 1 : n);
  const y = a + Math.floor(m / 12), mm = ((m % 12) + 12) % 12 + 1;
  return y + '-' + (mm < 10 ? '0' : '') + mm;
}
const MESES_FISCAL = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
function periodoTxt_(p) { return p ? MESES_FISCAL[Number(p.slice(5, 7)) - 1] + ' ' + p.slice(0, 4) : ''; }
function normRif_(r) { return txt_(r).toUpperCase().replace(/[^A-Z0-9]/g, ''); }

/** Los RIF de las tiendas (Configuración → Tiendas), cada uno con su razón social, dirección y tiendas. */
function rifsFiscal_() {
  const m = {};
  sedes_().forEach(function (s) {
    const k = normRif_(s.rif);
    if (!k) return;
    if (!m[k]) m[k] = { rif: s.rif, clave: k, razon: s.razon || s.nombre, direccion: s.direccion, sedes: [] };
    m[k].sedes.push(s.codigo);
  });
  return Object.keys(m).map(function (k) { return m[k]; });
}
function rifFiscal_(rif) {
  const k = normRif_(rif);
  const r = rifsFiscal_().find(function (x) { return x.clave === k; });
  if (!r) throw new Error('Ninguna tienda tiene el RIF ' + rif + ' (Configuración → Tiendas).');
  return r;
}
function rifDeSede_(sede) {
  const s = sedes_().find(function (x) { return x.codigo === sede; });
  return s ? normRif_(s.rif) : '';
}

function periodosFiscal_(rif) {
  return Repo.filas('FISCAL_PERIODOS').filter(function (p) { return normRif_(p.RIF) === rif; });
}
function inicioFiscal_(rif) {
  const p = periodosFiscal_(rif).find(function (x) { return txt_(x.INICIO) === 'SI'; });
  return p ? txt_(p.PERIODO) : '';
}
function periodoCerrado_(rif, periodo) {
  return periodosFiscal_(rif).some(function (x) { return txt_(x.PERIODO) === periodo && txt_(x.ESTADO) === 'CERRADO'; });
}
function exigirPeriodoAbierto_(rif, periodo) {
  const ini = inicioFiscal_(rif);
  if (!ini) throw new Error('Primero importa el libro 177 del mes anterior al arranque (Fiscal → Importar libro).');
  if (periodo < ini) throw new Error('El libro fiscal arranca en ' + periodoTxt_(ini) + ': no se registran movimientos de ' + periodoTxt_(periodo) + '.');
  if (periodoCerrado_(rif, periodo)) throw new Error(periodoTxt_(periodo) + ' ya está cerrado en el libro fiscal.');
}

function codigosFiscal_(rif) {
  const m = {};
  Repo.filas('FISCAL_CODIGOS').forEach(function (c) { if (normRif_(c.RIF) === rif) m[txt_(c.CODIGO)] = c; });
  return m;
}

/** Libro de un mes: existencia inicial, entradas, salidas, retiros, autoconsumo y final, en unidades y Bs, por código. */
/** Costo de sacar q unidades después de haber sacado ya 'hechas' en el mes: primero las de existencia inicial, luego al promedio. */
function costoSalida_(f, hechas, q) {
  const quedanIni = Math.max(0, f.iniU - hechas);
  const deIni = Math.min(q, quedanIni);
  return deIni * f.costoIni + (q - deIni) * f.prom;
}

function calcularLibroFiscal_(rif, periodo) {
  const ini = inicioFiscal_(rif);
  const codigos = codigosFiscal_(rif);
  const movs = Repo.filas('FISCAL_MOV').filter(function (m) { return normRif_(m.RIF) === rif && txt_(m.ESTADO) !== 'ANULADO'; });
  const porPeriodo = {};
  movs.forEach(function (m) { const p = txt_(m.PERIODO); (porPeriodo[p] = porPeriodo[p] || []).push(m); });
  let saldo = {};   // código → {u, bs}
  let filas = {};
  if (!ini || periodo < ini) return { filas: [], codigos: codigos };
  for (let p = ini; p <= periodo; p = periodoSig_(p)) {
    filas = {};
    const fila = function (c) {
      if (!filas[c]) { const s = saldo[c] || { u: 0, bs: 0 }; filas[c] = { codigo: c, iniU: s.u, iniBs: s.bs, entU: 0, entBs: 0, salU: 0, retU: 0, autU: 0 }; }
      return filas[c];
    };
    Object.keys(saldo).forEach(fila);
    (porPeriodo[p] || []).forEach(function (m) {
      const f = fila(txt_(m.CODIGO)), u = num_(m.CANTIDAD), bs = num_(m.COSTO_BS);
      if (m.TIPO === 'INICIAL') { f.iniU += u; f.iniBs += bs; }
      else if (m.TIPO === 'ENTRADA') { f.entU += u; f.entBs += bs; }
      else if (m.TIPO === 'SALIDA') f.salU += u;
      else if (m.TIPO === 'RETIRO') f.retU += u;
      else if (m.TIPO === 'AUTOCONSUMO') f.autU += u;
    });
    saldo = {};
    Object.keys(filas).forEach(function (c) {
      const f = filas[c];
      // Salidas: primero la existencia inicial a su costo inicial; lo que pase de ella, al promedio de inicial + entradas.
      const u = f.iniU + f.entU, bs = f.iniBs + f.entBs;
      f.prom = u > 0 ? bs / u : 0;
      f.costoIni = f.iniU > 0 ? f.iniBs / f.iniU : f.prom;
      const outU = f.salU + f.retU + f.autU;
      const outBs = costoSalida_(f, 0, outU);
      f.salBs = outU ? redondear_(outBs * f.salU / outU) : 0; f.retBs = outU ? redondear_(outBs * f.retU / outU) : 0;
      f.autBs = outU ? redondear_(redondear_(outBs) - f.salBs - f.retBs) : 0;
      f.finU = f.iniU + f.entU - outU;
      f.finBs = redondear_(f.iniBs + f.entBs - f.salBs - f.retBs - f.autBs);
      if (f.finU === 0) f.finBs = 0;
      f.costo = f.finU > 0 ? f.finBs / f.finU : f.prom;   // costo promedio unitario: pasa al mes siguiente como costo inicial
      f.outU = outU;
      saldo[c] = { u: f.finU, bs: f.finBs };
    });
  }
  return { filas: filas, codigos: codigos };
}

/* ───────────── Consultas ───────────── */

function fiscalInicio(token) {
  const ses = sesion_(token);
  exigir_(ses, 'fiscal');
  asegurarFiscal_();
  return rifsFiscal_().map(function (r) {
    const ps = periodosFiscal_(r.clave);
    const inicio = inicioFiscal_(r.clave);
    const cerrados = ps.filter(function (x) { return txt_(x.ESTADO) === 'CERRADO'; }).map(function (x) { return txt_(x.PERIODO); }).sort();
    // Mes de trabajo: el primero abierto desde el arranque.
    let actual = inicio;
    while (actual && cerrados.indexOf(actual) >= 0) actual = periodoSig_(actual);
    return { rif: r.rif, clave: r.clave, razon: r.razon, direccion: r.direccion, sedes: r.sedes, inicio: inicio, cerrados: cerrados, actual: actual,
      hoy: periodoDe_(new Date()), pendientes: inicio ? comprasFiscalPendientes_(r, inicio).length : 0 };
  });
}

/** todos: también los códigos sin movimiento (para el Excel del libro). */
function fiscalLibro(token, rif, periodo, todos) {
  const ses = sesion_(token);
  exigir_(ses, 'fiscal');
  asegurarFiscal_();
  const r = rifFiscal_(rif);
  const lib = calcularLibroFiscal_(r.clave, periodo);
  const filas = Object.keys(lib.filas).map(function (c) {
    const f = lib.filas[c], d = lib.codigos[c];
    return { codigo: c, descripcion: d ? txt_(d.DESCRIPCION) : '(código sin descripción)', iniU: f.iniU, entU: f.entU, salU: f.salU, retU: f.retU, autU: f.autU, finU: f.finU,
      costo: redondear_(f.costo, 4), costoIni: redondear_(f.costoIni, 4), costoEnt: f.entU ? redondear_(f.entBs / f.entU, 4) : 0, iniBs: redondear_(f.iniBs), entBs: redondear_(f.entBs), salBs: f.salBs, retBs: f.retBs, autBs: f.autBs, finBs: f.finBs };
  });
  if (todos) Object.keys(lib.codigos).forEach(function (c) {
    if (lib.filas[c]) return;
    filas.push({ codigo: c, descripcion: txt_(lib.codigos[c].DESCRIPCION), iniU: 0, entU: 0, salU: 0, retU: 0, autU: 0, finU: 0, costo: 0, costoIni: 0, costoEnt: 0, iniBs: 0, entBs: 0, salBs: 0, retBs: 0, autBs: 0, finBs: 0 });
  });
  filas.sort(function (a, b) { return a.descripcion < b.descripcion ? -1 : a.descripcion > b.descripcion ? 1 : (a.codigo < b.codigo ? -1 : 1); });
  const tot = { iniU: 0, entU: 0, salU: 0, retU: 0, autU: 0, finU: 0, iniBs: 0, entBs: 0, salBs: 0, retBs: 0, autBs: 0, finBs: 0 };
  filas.forEach(function (f) { Object.keys(tot).forEach(function (k) { tot[k] += f[k]; }); });
  Object.keys(tot).forEach(function (k) { tot[k] = redondear_(tot[k]); });
  // Control del mes: compras con factura de las tiendas del RIF contra lo registrado en el libro.
  const control = { facturas: 0, baseUsd: 0, registradas: 0, baseBs: 0, pendientes: 0, excluidas: 0 };
  const fc = fiscalComprasDe_(r.clave);
  comprasConFactura_(r).forEach(function (c) {
    if (periodoDe_(c.FECHA_FACTURA || c.FECHA) !== periodo) return;
    control.facturas++; control.baseUsd += num_(c.BASE);
    const x = fc[num_(c.ID)];
    if (x && x.ESTADO === 'REGISTRADA') { control.registradas++; control.baseBs += num_(x.BASE_BS); }
    else if (x && x.ESTADO === 'EXCLUIDA') control.excluidas++;
    else control.pendientes++;
  });
  control.baseUsd = redondear_(control.baseUsd); control.baseBs = redondear_(control.baseBs);
  return { rif: r.rif, razon: r.razon, direccion: r.direccion, periodo: periodo, nombre: periodoTxt_(periodo), inicio: inicioFiscal_(r.clave),
    cerrado: periodoCerrado_(r.clave, periodo), filas: filas, totales: tot, control: control };
}

/** periodo: 'aaaa-mm' o (E18) {desde, hasta} en aaaa-mm-dd. */
function fiscalMovimientos(token, rif, periodo, codigo) {
  const ses = sesion_(token);
  exigir_(ses, 'fiscal');
  asegurarFiscal_();
  const k = rifFiscal_(rif).clave;
  const cods = codigosFiscal_(k);
  return Repo.filas('FISCAL_MOV').filter(function (m) {
    const enPeriodo = periodo && typeof periodo === 'object'
      ? (function (d) { return !!d && (!periodo.desde || d >= periodo.desde) && (!periodo.hasta || d <= periodo.hasta); })(diaISO_(m.FECHA))
      : txt_(m.PERIODO) === periodo;
    return normRif_(m.RIF) === k && enPeriodo && m.TIPO !== 'INICIAL' && (!codigo || txt_(m.CODIGO) === codigo);
  }).sort(function (a, b) { return num_(b.ID) - num_(a.ID); }).slice(0, 500).map(function (m) {
    const d = cods[txt_(m.CODIGO)];
    return { id: num_(m.ID), fecha: diaISO_(m.FECHA), codigo: txt_(m.CODIGO), descripcion: d ? txt_(d.DESCRIPCION) : '', tipo: txt_(m.TIPO), tipoTxt: TIPOS_FISCAL[m.TIPO] || m.TIPO,
      cantidad: num_(m.CANTIDAD), costoBs: num_(m.COSTO_BS), documento: txt_(m.DOCUMENTO), motivo: txt_(m.MOTIVO), usuario: txt_(m.USUARIO),
      estado: txt_(m.ESTADO), compraId: num_(m.COMPRA_ID), anuladoPor: txt_(m.ANULADO_POR), motivoAnulacion: txt_(m.MOTIVO_ANULACION) };
  });
}

/** Búsqueda de códigos 177 de un RIF por código o descripción (palabras combinadas con *). */
function fiscalCodigos(token, rif, q) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['fiscal', 'facturar']);
  asegurarFiscal_();
  const k = rifFiscal_(rif).clave;
  const t = normBusqueda_(q).split('*').map(function (s) { return s.trim(); }).filter(String);
  const r = [];
  Repo.filas('FISCAL_CODIGOS').some(function (c) {
    if (normRif_(c.RIF) !== k || txt_(c.ACTIVO) === 'NO') return false;
    const texto = normBusqueda_(txt_(c.CODIGO) + ' ' + txt_(c.DESCRIPCION));
    if (t.length && !t.every(function (x) { return texto.indexOf(x) >= 0; })) return false;
    r.push({ codigo: txt_(c.CODIGO), descripcion: txt_(c.DESCRIPCION) });
    return r.length >= 60;
  });
  return r;
}

/* ───────────── Importar el libro (arranque) ───────────── */

/**
 * Importa el libro 177 de un mes (el Excel del contador): su existencia final y su costo en Bs quedan como
 * existencia inicial del mes siguiente, que pasa a ser el arranque del libro. Se puede repetir mientras ese mes siga abierto.
 * datos: {rif, mes: 'yyyy-mm' (el mes del Excel), filas: [{codigo, descripcion, unidades, bs}], archivo}
 */
function fiscalImportar(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'fiscal');
  asegurarFiscal_();
  const r = rifFiscal_(datos.rif);
  const mes = txt_(datos.mes);
  if (!/^\d{4}-\d{2}$/.test(mes)) throw new Error('Indica el mes del libro que importas.');
  const arranque = periodoSig_(mes);
  const filas = (datos.filas || []).map(function (f) {
    return { codigo: txt_(f.codigo).toUpperCase(), descripcion: txt_(f.descripcion).toUpperCase(), u: num_(f.unidades), bs: redondear_(num_(f.bs)) };
  }).filter(function (f) { return f.codigo && f.codigo !== 'TOTAL GENERAL'; });
  if (!filas.length) throw new Error('El archivo no trae códigos.');
  const vistos = {};
  filas.forEach(function (f) {
    if (vistos[f.codigo]) throw new Error('El código ' + f.codigo + ' está repetido en el archivo.');
    vistos[f.codigo] = true;
    if (f.u < 0 || f.bs < 0) throw new Error('El código ' + f.codigo + ' tiene existencia negativa.');
    if (f.u === 0 && f.bs !== 0) f.bs = 0;
  });
  return conLock_(function () {
    const ini = inicioFiscal_(r.clave);
    if (ini && ini !== arranque) {
      const movs = Repo.filas('FISCAL_MOV').some(function (m) { return normRif_(m.RIF) === r.clave && m.TIPO !== 'INICIAL' && txt_(m.ESTADO) !== 'ANULADO'; });
      if (movs) throw new Error('El libro de ' + r.rif + ' ya arrancó en ' + periodoTxt_(ini) + ' y tiene movimientos: no se puede cambiar el arranque.');
    }
    if (periodoCerrado_(r.clave, arranque)) throw new Error(periodoTxt_(arranque) + ' ya está cerrado: no se puede reemplazar su existencia inicial.');
    // Catálogo de códigos: se agregan los nuevos y se actualiza la descripción.
    const cods = codigosFiscal_(r.clave), nuevos = [];
    filas.forEach(function (f) {
      const c = cods[f.codigo];
      if (!c) nuevos.push({ RIF: r.rif, CODIGO: f.codigo, DESCRIPCION: f.descripcion, ACTIVO: 'SI', CREADO: new Date(), USUARIO: ses.usuario });
      else if (f.descripcion && txt_(c.DESCRIPCION) !== f.descripcion) Repo.actualizar('FISCAL_CODIGOS', c._fila, { DESCRIPCION: f.descripcion });
    });
    if (nuevos.length) Repo.insertarLotes('FISCAL_CODIGOS', nuevos);
    // Existencia inicial: se anula la importada antes y se graba la nueva.
    Repo.filas('FISCAL_MOV').forEach(function (m) {
      if (normRif_(m.RIF) === r.clave && m.TIPO === 'INICIAL' && txt_(m.ESTADO) !== 'ANULADO')
        Repo.actualizar('FISCAL_MOV', m._fila, { ESTADO: 'ANULADO', ANULADO_POR: ses.usuario, MOTIVO_ANULACION: 'Reemplazada por una nueva importación' });
    });
    const conSaldo = filas.filter(function (f) { return f.u !== 0; });
    const id0 = Repo.reservar('FISCAL_MOV', conSaldo.length) + 1;
    const fecha = new Date(Number(arranque.slice(0, 4)), Number(arranque.slice(5, 7)) - 1, 1);
    Repo.insertarLotes('FISCAL_MOV', conSaldo.map(function (f, i) {
      return { ID: id0 + i, RIF: r.rif, FECHA: fecha, PERIODO: arranque, CODIGO: f.codigo, TIPO: 'INICIAL', CANTIDAD: f.u, COSTO_BS: f.bs,
        DOCUMENTO: 'LIBRO ' + periodoTxt_(mes), MOTIVO: 'Existencia final de ' + periodoTxt_(mes), USUARIO: ses.usuario, ESTADO: 'ACTIVO', REGISTRADO: new Date() };
    }));
    // Período de arranque.
    periodosFiscal_(r.clave).forEach(function (p) { if (txt_(p.INICIO) === 'SI') Repo.actualizar('FISCAL_PERIODOS', p._fila, { INICIO: '' }); });
    const p = periodosFiscal_(r.clave).find(function (x) { return txt_(x.PERIODO) === arranque; });
    if (p) Repo.actualizar('FISCAL_PERIODOS', p._fila, { INICIO: 'SI', ARCHIVO: txt_(datos.archivo), USUARIO: ses.usuario, FECHA: new Date() });
    else Repo.insertar('FISCAL_PERIODOS', [{ RIF: r.rif, PERIODO: arranque, ESTADO: 'ABIERTO', INICIO: 'SI', ARCHIVO: txt_(datos.archivo), USUARIO: ses.usuario, FECHA: new Date() }]);
    const u = conSaldo.reduce(function (s, f) { return s + f.u; }, 0), bs = conSaldo.reduce(function (s, f) { return s + f.bs; }, 0);
    auditar_(ses, 'FISCAL', 'IMPORTAR_LIBRO', r.rif + ' ' + mes, { codigos: filas.length, nuevos: nuevos.length, conExistencia: conSaldo.length, unidades: u, bs: redondear_(bs), archivo: txt_(datos.archivo) });
    return { arranque: arranque, nombre: periodoTxt_(arranque), codigos: filas.length, nuevos: nuevos.length, conExistencia: conSaldo.length, unidades: u, bs: redondear_(bs) };
  });
}

/* ───────────── Compras con factura → entradas ───────────── */

function comprasConFactura_(r) {
  return Repo.filas('COMPRAS').filter(function (c) {
    return (txt_(c.TIPO_DOC) || 'FACTURA') === 'FACTURA' && r.sedes.indexOf(txt_(c.SEDE)) >= 0;
  });
}
function fiscalComprasDe_(rif) {
  const m = {};
  Repo.filas('FISCAL_COMPRAS').forEach(function (x) { if (normRif_(x.RIF) === rif) m[num_(x.COMPRA_ID)] = x; });
  return m;
}
/** Compras con factura desde el arranque que aún no se registraron ni se excluyeron del libro. */
function comprasFiscalPendientes_(r, inicio) {
  const fc = fiscalComprasDe_(r.clave);
  return comprasConFactura_(r).filter(function (c) {
    if (txt_(c.ESTADO) === 'ANULADA') return false;
    if (periodoDe_(c.FECHA_FACTURA || c.FECHA) < inicio) return false;
    const x = fc[num_(c.ID)];
    return !x || (x.ESTADO !== 'REGISTRADA' && x.ESTADO !== 'EXCLUIDA');
  });
}

/** Bandeja: pendientes por clasificar y alertas (compras anuladas cuya entrada sigue en el libro). */
function fiscalCompras(token, rif) {
  const ses = sesion_(token);
  exigir_(ses, 'fiscal');
  asegurarFiscal_();
  const r = rifFiscal_(rif);
  const inicio = inicioFiscal_(r.clave);
  if (!inicio) return { inicio: '', pendientes: [], registradas: [], alertas: [] };
  const fc = fiscalComprasDe_(r.clave);
  const resumen = function (c) {
    const x = fc[num_(c.ID)];
    return { id: num_(c.ID), numero: txt_(c.NUMERO), sede: txt_(c.SEDE), proveedor: txt_(c.PROVEEDOR), factura: txt_(c.FACTURA), fechaFactura: diaISO_(c.FECHA_FACTURA || c.FECHA),
      periodo: periodoDe_(c.FECHA_FACTURA || c.FECHA), baseUsd: num_(c.BASE), total: num_(c.TOTAL), estadoCompra: txt_(c.ESTADO),
      estado: x ? txt_(x.ESTADO) : 'PENDIENTE', baseBs: x ? num_(x.BASE_BS) : 0, motivo: x ? txt_(x.MOTIVO) : '', usuario: x ? txt_(x.USUARIO) : '' };
  };
  const todas = comprasConFactura_(r).filter(function (c) { return periodoDe_(c.FECHA_FACTURA || c.FECHA) >= inicio; });
  const pend = comprasFiscalPendientes_(r, inicio).map(resumen).sort(function (a, b) { return a.fechaFactura < b.fechaFactura ? -1 : 1; });
  const hechas = todas.filter(function (c) { const x = fc[num_(c.ID)]; return x && (x.ESTADO === 'REGISTRADA' || x.ESTADO === 'EXCLUIDA'); })
    .map(resumen).sort(function (a, b) { return a.fechaFactura < b.fechaFactura ? 1 : -1; }).slice(0, 200);
  const alertas = hechas.filter(function (c) { return c.estado === 'REGISTRADA' && c.estadoCompra === 'ANULADA'; });
  return { inicio: inicio, pendientes: pend, registradas: hechas, alertas: alertas };
}

function lineasCompraFiscal_(c, rif) {
  const det = Repo.buscarTodos('COMPRAS_DET', 'COMPRA_ID', num_(c.ID));
  const items = {}, arts = {}, eq = {}, eqOtro = {};
  Repo.filas('FISCAL_EQUIV').forEach(function (e) {
    if (normRif_(e.RIF) === rif) eq[txt_(e.CODIGO_INTERNO)] = txt_(e.CODIGO);
    else if (!eqOtro[txt_(e.CODIGO_INTERNO)]) eqOtro[txt_(e.CODIGO_INTERNO)] = txt_(e.CODIGO);
  });
  det.forEach(function (d) { const it = Repo.buscar('ITEMS', 'ID', num_(d.ITEM_ID)); if (it) items[num_(d.ITEM_ID)] = it; });
  Object.keys(items).forEach(function (k) {
    const ci = txt_(items[k].CODIGO_INTERNO);
    if (!arts[ci]) arts[ci] = Repo.buscar('ARTICULOS', 'CODIGO_INTERNO', ci);
  });
  const cods = codigosFiscal_(rif);
  return det.map(function (d, i) {
    const it = items[num_(d.ITEM_ID)] || {}, ci = txt_(it.CODIGO_INTERNO), a = arts[ci] || {};
    let sug = eq[ci] || '';
    if (!sug && eqOtro[ci] && cods[eqOtro[ci]]) sug = eqOtro[ci];
    const neto = Math.max(0, num_(d.IMPORTE) - num_(d.DESCUENTO) + num_(d.AJUSTE));
    return { n: i, itemId: num_(d.ITEM_ID), codigoInterno: ci, codigoProveedor: txt_(it.CODIGO_PROVEEDOR), descripcion: txt_(a.DESCRIPCION), cantidad: num_(d.CANTIDAD),
      netoUsd: redondear_(neto, 4), codigo: sug, codigoDesc: sug && cods[sug] ? txt_(cods[sug].DESCRIPCION) : '', recordado: !!eq[ci] };
  });
}

/** BCV oficial del día de la factura (sin el ajuste manual de la tasa usada). */
function tasaBcvOficial_(iso) {
  let t = 0, primera = 0;
  Repo.filas('TASAS').forEach(function (r) {
    const d = isoDia_(r.FECHA), x = num_(r.TASA_BCV) || num_(r.TASA_USADA);
    if (!(x > 0)) return;
    if (!primera) primera = x;
    if (d && d <= iso) t = x;
  });
  return t || primera;
}

function fiscalCompra(token, compraId) {
  const ses = sesion_(token);
  exigir_(ses, 'fiscal');
  asegurarFiscal_();
  const c = Repo.buscar('COMPRAS', 'ID', num_(compraId));
  if (!c) throw new Error('No existe la compra.');
  const rif = rifDeSede_(txt_(c.SEDE));
  if (!rif) throw new Error('La tienda ' + c.SEDE + ' no tiene RIF (Configuración → Tiendas).');
  const ff = diaISO_(c.FECHA_FACTURA || c.FECHA);
  const tasa = tasaBcvOficial_(ff);
  const x = fiscalComprasDe_(rif)[num_(c.ID)];
  return { id: num_(c.ID), numero: txt_(c.NUMERO), sede: txt_(c.SEDE), rif: rifFiscal_(rif).rif, proveedor: txt_(c.PROVEEDOR), factura: txt_(c.FACTURA), fechaFactura: ff,
    periodo: periodoDe_(c.FECHA_FACTURA || c.FECHA), baseUsd: num_(c.BASE), iva: num_(c.IVA), total: num_(c.TOTAL), estadoCompra: txt_(c.ESTADO),
    tasa: tasa, baseBsPropuesta: redondear_(num_(c.BASE) * tasa), estado: x ? txt_(x.ESTADO) : 'PENDIENTE', baseBs: x ? num_(x.BASE_BS) : 0,
    lineas: lineasCompraFiscal_(c, rif) };
}

/**
 * Registra en el libro la entrada de una compra con factura.
 * datos: {compraId, baseBs, lineas: [{n, codigo}]} (n = posición de la línea en la compra).
 * La base en Bs se reparte entre las líneas según su costo neto en $; cada artículo recuerda su código 177.
 */
function fiscalRegistrarEntrada(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'fiscal');
  asegurarFiscal_();
  return conLock_(function () {
    const c = Repo.buscar('COMPRAS', 'ID', num_(datos.compraId));
    if (!c) throw new Error('No existe la compra.');
    if (txt_(c.ESTADO) === 'ANULADA') throw new Error('La compra ' + c.NUMERO + ' está anulada.');
    if ((txt_(c.TIPO_DOC) || 'FACTURA') !== 'FACTURA') throw new Error('Solo las compras con factura entran al libro fiscal.');
    const rif = rifDeSede_(txt_(c.SEDE));
    if (!rif) throw new Error('La tienda ' + c.SEDE + ' no tiene RIF (Configuración → Tiendas).');
    const r = rifFiscal_(rif);
    const periodo = periodoDe_(c.FECHA_FACTURA || c.FECHA);
    exigirPeriodoAbierto_(rif, periodo);
    const fc = fiscalComprasDe_(rif)[num_(c.ID)];
    if (fc && fc.ESTADO === 'REGISTRADA') throw new Error('La compra ' + c.NUMERO + ' ya está en el libro fiscal.');
    const baseBs = redondear_(num_(datos.baseBs));
    if (!(baseBs > 0)) throw new Error('Escribe la base imponible en Bs de la factura.');
    const lineas = lineasCompraFiscal_(c, rif);
    const cods = codigosFiscal_(rif);
    const asign = {};
    (datos.lineas || []).forEach(function (l) { asign[num_(l.n)] = txt_(l.codigo).toUpperCase(); });
    lineas.forEach(function (l) {
      const k = asign[l.n] || l.codigo;
      if (!k) throw new Error('Falta el código 177 de ' + (l.descripcion || l.codigoInterno) + '.');
      if (!cods[k]) throw new Error('El código ' + k + ' no existe en el libro de ' + r.rif + '.');
      l.codigo = k;
    });
    const totalUsd = lineas.reduce(function (s, l) { return s + l.netoUsd; }, 0);
    let resto = baseBs;
    const id0 = Repo.reservar('FISCAL_MOV', lineas.length) + 1;
    const fecha = fecha_(c.FECHA_FACTURA || c.FECHA);
    const movs = lineas.map(function (l, i) {
      const bs = i === lineas.length - 1 ? redondear_(resto) : redondear_(totalUsd > 0 ? baseBs * l.netoUsd / totalUsd : baseBs / lineas.length);
      resto -= bs;
      return { ID: id0 + i, RIF: r.rif, FECHA: fecha, PERIODO: periodo, CODIGO: l.codigo, TIPO: 'ENTRADA', CANTIDAD: l.cantidad, COSTO_BS: bs,
        DOCUMENTO: 'FACT ' + txt_(c.FACTURA) + ' · ' + txt_(c.PROVEEDOR), COMPRA_ID: num_(c.ID), ITEM_ID: l.itemId, CODIGO_INTERNO: l.codigoInterno,
        MOTIVO: 'Compra ' + txt_(c.NUMERO), USUARIO: ses.usuario, ESTADO: 'ACTIVO', REGISTRADO: new Date() };
    });
    Repo.insertarLotes('FISCAL_MOV', movs);
    // Equivalencias artículo → código 177 de este RIF.
    const eqs = {};
    Repo.filas('FISCAL_EQUIV').forEach(function (e) { if (normRif_(e.RIF) === rif) eqs[txt_(e.CODIGO_INTERNO)] = e; });
    const nuevas = [], hechos = {};
    lineas.forEach(function (l) {
      if (!l.codigoInterno || hechos[l.codigoInterno]) return;
      hechos[l.codigoInterno] = true;
      const e = eqs[l.codigoInterno];
      if (!e) nuevas.push({ RIF: r.rif, CODIGO_INTERNO: l.codigoInterno, CODIGO: l.codigo, USUARIO: ses.usuario, FECHA: new Date() });
      else if (txt_(e.CODIGO) !== l.codigo) Repo.actualizar('FISCAL_EQUIV', e._fila, { CODIGO: l.codigo, USUARIO: ses.usuario, FECHA: new Date() });
    });
    if (nuevas.length) Repo.insertar('FISCAL_EQUIV', nuevas);
    // Entrega 14: IVA de la factura en Bs (16 % de la base si no se escribe) para la cuenta por pagar fiscal.
    const ivaBs = datos.ivaBs === undefined || datos.ivaBs === '' || datos.ivaBs === null ? redondear_(baseBs * ivaVentaPct_() / 100) : redondear_(num_(datos.ivaBs));
    if (ivaBs < 0) throw new Error('El IVA no puede ser negativo.');
    const reg = { RIF: r.rif, NUMERO: txt_(c.NUMERO), PROVEEDOR: txt_(c.PROVEEDOR), FACTURA: txt_(c.FACTURA), FECHA_FACTURA: fecha, PERIODO: periodo,
      BASE_USD: num_(c.BASE), BASE_BS: baseBs, IVA_BS: ivaBs, TOTAL_BS: redondear_(baseBs + ivaBs), TASA: num_(c.BASE) ? redondear_(baseBs / num_(c.BASE), 4) : '', ESTADO: 'REGISTRADA', MOTIVO: '', USUARIO: ses.usuario, FECHA: new Date() };
    if (fc) Repo.actualizar('FISCAL_COMPRAS', fc._fila, reg);
    else Repo.insertar('FISCAL_COMPRAS', [Object.assign({ COMPRA_ID: num_(c.ID) }, reg)]);
    auditar_(ses, 'FISCAL', 'ENTRADA_COMPRA', txt_(c.NUMERO), { rif: r.rif, periodo: periodo, baseBs: baseBs, lineas: movs.length });
    return { lineas: movs.length, baseBs: baseBs, periodo: periodo };
  });
}

/** Marca una compra con factura como «no va al libro» (por ejemplo, no es mercancía), con motivo. */
function fiscalExcluirCompra(token, compraId, motivo) {
  const ses = sesion_(token);
  exigir_(ses, 'fiscal');
  asegurarFiscal_();
  motivo = txt_(motivo);
  if (motivo.length < 5) throw new Error('Escribe por qué esta factura no va al libro.');
  return conLock_(function () {
    const c = Repo.buscar('COMPRAS', 'ID', num_(compraId));
    if (!c) throw new Error('No existe la compra.');
    const rif = rifDeSede_(txt_(c.SEDE));
    const r = rifFiscal_(rif);
    const fc = fiscalComprasDe_(rif)[num_(c.ID)];
    if (fc && fc.ESTADO === 'REGISTRADA') throw new Error('La compra ya está en el libro: anula primero su entrada.');
    const reg = { RIF: r.rif, NUMERO: txt_(c.NUMERO), PROVEEDOR: txt_(c.PROVEEDOR), FACTURA: txt_(c.FACTURA), FECHA_FACTURA: fecha_(c.FECHA_FACTURA || c.FECHA),
      PERIODO: periodoDe_(c.FECHA_FACTURA || c.FECHA), BASE_USD: num_(c.BASE), BASE_BS: '', TASA: '', ESTADO: 'EXCLUIDA', MOTIVO: motivo, USUARIO: ses.usuario, FECHA: new Date() };
    if (fc) Repo.actualizar('FISCAL_COMPRAS', fc._fila, reg);
    else Repo.insertar('FISCAL_COMPRAS', [Object.assign({ COMPRA_ID: num_(c.ID) }, reg)]);
    auditar_(ses, 'FISCAL', 'EXCLUIR_COMPRA', txt_(c.NUMERO), { motivo: motivo });
    return true;
  });
}

/** Saca del libro la entrada de una compra (o vuelve a dejar pendiente una excluida), si su mes sigue abierto. */
function fiscalAnularEntrada(token, compraId, motivo) {
  const ses = sesion_(token);
  exigir_(ses, 'fiscal');
  asegurarFiscal_();
  motivo = txt_(motivo);
  if (motivo.length < 5) throw new Error('Escribe el motivo.');
  return conLock_(function () {
    const c = Repo.buscar('COMPRAS', 'ID', num_(compraId));
    if (!c) throw new Error('No existe la compra.');
    const rif = rifDeSede_(txt_(c.SEDE));
    const fc = fiscalComprasDe_(rif)[num_(c.ID)];
    if (!fc) throw new Error('La compra no está en el libro fiscal.');
    if (fc.ESTADO === 'REGISTRADA' && Repo.existe('FISCAL_CXP_PAGOS') && Repo.filas('FISCAL_CXP_PAGOS').some(function (x) { return num_(x.COMPRA_ID) === num_(c.ID) && txt_(x.ESTADO) === 'ACTIVO'; })) {
      throw new Error('La factura ' + txt_(c.FACTURA) + ' tiene pagos cruzados en Cuentas por pagar fiscales: quítalos primero.');
    }
    if (fc.ESTADO === 'REGISTRADA') {
      exigirPeriodoAbierto_(rif, txt_(fc.PERIODO));
      const movs = Repo.filas('FISCAL_MOV').filter(function (m) { return num_(m.COMPRA_ID) === num_(c.ID) && m.TIPO === 'ENTRADA' && txt_(m.ESTADO) !== 'ANULADO'; });
      exigirSinNegativos_(rif, txt_(fc.PERIODO), movs.map(function (m) { return { codigo: txt_(m.CODIGO), cantidad: num_(m.CANTIDAD) }; }));
      movs.forEach(function (m) { Repo.actualizar('FISCAL_MOV', m._fila, { ESTADO: 'ANULADO', ANULADO_POR: ses.usuario, MOTIVO_ANULACION: motivo }); });
    }
    Repo.actualizar('FISCAL_COMPRAS', fc._fila, { ESTADO: 'ANULADA', MOTIVO: motivo, USUARIO: ses.usuario, FECHA: new Date() });
    auditar_(ses, 'FISCAL', 'ANULAR_ENTRADA', txt_(c.NUMERO), { motivo: motivo, estadoAnterior: txt_(fc.ESTADO) });
    return true;
  });
}

/** Comprueba que quitar estas unidades (por código) no deje existencia negativa en el mes ni en los siguientes abiertos. */
function exigirSinNegativos_(rif, periodo, salidas) {
  const quitar = {};
  salidas.forEach(function (s) { quitar[s.codigo] = (quitar[s.codigo] || 0) + s.cantidad; });
  let p = periodo;
  const hoy = periodoDe_(new Date());
  const hasta = hoy > periodo ? hoy : periodo;
  for (; p <= hasta; p = periodoSig_(p)) {
    const lib = calcularLibroFiscal_(rif, p).filas;
    Object.keys(quitar).forEach(function (k) {
      const f = lib[k] || { finU: 0 };
      if (f.finU - quitar[k] < 0) throw new Error('El código ' + k + ' quedaría con existencia negativa en ' + periodoTxt_(p) + ' (hay ' + f.finU + ').');
    });
  }
}

/* ───────────── Movimientos manuales, códigos y cierre ───────────── */

/** Entrada manual, retiro o autoconsumo, con motivo. datos: {rif, fecha 'yyyy-mm-dd', codigo, tipo, cantidad, costoBs (solo entradas), documento, motivo} */
function fiscalMovimientoManual(token, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'fiscal');
  asegurarFiscal_();
  const r = rifFiscal_(datos.rif);
  const tipo = txt_(datos.tipo).toUpperCase();
  if (TIPOS_FISCAL_MANUAL.indexOf(tipo) < 0) throw new Error('Tipo de movimiento no válido.');
  const cantidad = num_(datos.cantidad);
  if (!(cantidad > 0) || Math.round(cantidad) !== cantidad) throw new Error('La cantidad debe ser un número entero mayor que cero.');
  const motivo = txt_(datos.motivo);
  if (motivo.length < 5) throw new Error('Escribe el motivo del movimiento.');
  const codigo = txt_(datos.codigo).toUpperCase();
  if (!codigosFiscal_(r.clave)[codigo]) throw new Error('El código ' + codigo + ' no existe en el libro de ' + r.rif + '.');
  const fecha = datos.fecha ? new Date(datos.fecha + 'T12:00:00') : new Date();
  const periodo = periodoDe_(fecha);
  const costoBs = tipo === 'ENTRADA' ? redondear_(num_(datos.costoBs)) : 0;
  if (tipo === 'ENTRADA' && !(costoBs > 0)) throw new Error('Escribe el costo total en Bs de la entrada.');
  return conLock_(function () {
    exigirPeriodoAbierto_(r.clave, periodo);
    if (tipo !== 'ENTRADA') exigirSinNegativos_(r.clave, periodo, [{ codigo: codigo, cantidad: cantidad }]);
    const id = Repo.siguiente('FISCAL_MOV');
    Repo.insertar('FISCAL_MOV', [{ ID: id, RIF: r.rif, FECHA: fecha, PERIODO: periodo, CODIGO: codigo, TIPO: tipo, CANTIDAD: cantidad, COSTO_BS: costoBs,
      DOCUMENTO: txt_(datos.documento), MOTIVO: motivo, USUARIO: ses.usuario, ESTADO: 'ACTIVO', REGISTRADO: new Date() }]);
    auditar_(ses, 'FISCAL', 'MOVIMIENTO_' + tipo, codigo, { rif: r.rif, periodo: periodo, cantidad: cantidad, costoBs: costoBs, motivo: motivo });
    return { id: id };
  });
}

/** Anula un movimiento manual (las entradas de compras se anulan desde la compra). */
function fiscalAnularMovimiento(token, id, motivo) {
  const ses = sesion_(token);
  exigir_(ses, 'fiscal');
  asegurarFiscal_();
  motivo = txt_(motivo);
  if (motivo.length < 5) throw new Error('Escribe el motivo.');
  return conLock_(function () {
    const m = Repo.buscar('FISCAL_MOV', 'ID', num_(id));
    if (!m || txt_(m.ESTADO) === 'ANULADO') throw new Error('El movimiento no existe o ya está anulado.');
    if (m.TIPO === 'INICIAL' || num_(m.COMPRA_ID)) throw new Error('Este movimiento se corrige desde su origen (importación o compra).');
    if (m.TIPO === 'SALIDA') throw new Error('Las salidas se anulan con su factura.');
    const rif = normRif_(m.RIF);
    exigirPeriodoAbierto_(rif, txt_(m.PERIODO));
    if (m.TIPO === 'ENTRADA') exigirSinNegativos_(rif, txt_(m.PERIODO), [{ codigo: txt_(m.CODIGO), cantidad: num_(m.CANTIDAD) }]);
    Repo.actualizar('FISCAL_MOV', m._fila, { ESTADO: 'ANULADO', ANULADO_POR: ses.usuario, MOTIVO_ANULACION: motivo });
    auditar_(ses, 'FISCAL', 'ANULAR_MOVIMIENTO', txt_(m.CODIGO), { id: num_(id), motivo: motivo });
    return true;
  });
}

/** Crea un código 177 nuevo: prefijo (CTAG, CAMP, VAR…) y el siguiente número libre de ese prefijo. */
function fiscalCrearCodigo(token, rif, prefijo, descripcion) {
  const ses = sesion_(token);
  exigir_(ses, 'fiscal');
  asegurarFiscal_();
  const r = rifFiscal_(rif);
  prefijo = txt_(prefijo).toUpperCase().replace(/[^A-Z]/g, '');
  descripcion = txt_(descripcion).toUpperCase();
  if (!prefijo) throw new Error('Indica el prefijo del código (por ejemplo CTAG).');
  if (descripcion.length < 3) throw new Error('Escribe la descripción.');
  return conLock_(function () {
    const cods = codigosFiscal_(r.clave);
    let max = 0;
    Object.keys(cods).forEach(function (k) { const m = /^([A-Z]+)-(\d+)$/.exec(k); if (m && m[1] === prefijo) max = Math.max(max, Number(m[2])); });
    const codigo = prefijo + '-' + (max + 1);
    Repo.insertar('FISCAL_CODIGOS', [{ RIF: r.rif, CODIGO: codigo, DESCRIPCION: descripcion, ACTIVO: 'SI', CREADO: new Date(), USUARIO: ses.usuario }]);
    auditar_(ses, 'FISCAL', 'CREAR_CODIGO', codigo, { rif: r.rif, descripcion: descripcion });
    return { codigo: codigo, descripcion: descripcion };
  });
}

/** Cierra un mes del libro: no deja compras pendientes de ese mes y exige el mes anterior cerrado. */
function fiscalCerrarPeriodo(token, rif, periodo) {
  const ses = sesion_(token);
  exigir_(ses, 'fiscal');
  asegurarFiscal_();
  const r = rifFiscal_(rif);
  return conLock_(function () {
    exigirPeriodoAbierto_(r.clave, periodo);
    const ini = inicioFiscal_(r.clave);
    if (periodo !== ini && !periodoCerrado_(r.clave, periodoSig_(periodo, -1))) throw new Error('Primero cierra ' + periodoTxt_(periodoSig_(periodo, -1)) + '.');
    if (periodo >= periodoDe_(new Date())) throw new Error(periodoTxt_(periodo) + ' todavía no termina.');
    const pend = comprasFiscalPendientes_(r, ini).filter(function (c) { return periodoDe_(c.FECHA_FACTURA || c.FECHA) === periodo; });
    if (pend.length) throw new Error('Quedan ' + pend.length + ' compras con factura de ' + periodoTxt_(periodo) + ' por clasificar (' + pend.slice(0, 3).map(function (c) { return c.NUMERO; }).join(', ') + (pend.length > 3 ? '…' : '') + ').');
    const p = periodosFiscal_(r.clave).find(function (x) { return txt_(x.PERIODO) === periodo; });
    const cambios = { ESTADO: 'CERRADO', CERRADO_POR: ses.usuario, FECHA_CIERRE: new Date() };
    if (p) Repo.actualizar('FISCAL_PERIODOS', p._fila, cambios);
    else Repo.insertar('FISCAL_PERIODOS', [Object.assign({ RIF: r.rif, PERIODO: periodo, INICIO: '', USUARIO: ses.usuario, FECHA: new Date() }, cambios)]);
    auditar_(ses, 'FISCAL', 'CERRAR_MES', r.rif + ' ' + periodo, {});
    return true;
  });
}

/** Reabre el último mes cerrado (solo un administrador). */
function fiscalReabrirPeriodo(token, rif, periodo, motivo) {
  const ses = sesion_(token);
  if (!esAdmin_(ses)) throw new Error('Solo un administrador reabre un mes del libro fiscal.');
  asegurarFiscal_();
  const r = rifFiscal_(rif);
  motivo = txt_(motivo);
  if (motivo.length < 5) throw new Error('Escribe por qué se reabre el mes.');
  return conLock_(function () {
    if (periodoCerrado_(r.clave, periodoSig_(periodo))) throw new Error('Primero reabre ' + periodoTxt_(periodoSig_(periodo)) + '.');
    const p = periodosFiscal_(r.clave).find(function (x) { return txt_(x.PERIODO) === periodo && txt_(x.ESTADO) === 'CERRADO'; });
    if (!p) throw new Error(periodoTxt_(periodo) + ' no está cerrado.');
    Repo.actualizar('FISCAL_PERIODOS', p._fila, { ESTADO: 'ABIERTO', CERRADO_POR: '', FECHA_CIERRE: '' });
    auditar_(ses, 'FISCAL', 'REABRIR_MES', r.rif + ' ' + periodo, { motivo: motivo });
    return true;
  });
}
