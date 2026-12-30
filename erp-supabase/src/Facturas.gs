/**
 * ERP Repuestos Chinos v2 — Convertir una nota de entrega en factura (IVA incluido).
 *
 * La factura se imprime en la máquina fiscal; aquí se anotan su número y su número de control.
 * Monto: total de la venta en Bs a la tasa del día de la nota. Base = total / (1 + IVA); IVA = total − base.
 * Se facturan notas PAGADAS o A CRÉDITO. Si la nota no tiene cliente, se pide al facturar y queda en la nota.
 * Una nota facturada no se anula sin anular antes su factura.
 */

function ivaVentaPct_() { return num_(config_('IVA_VENTA_PCT', '16')); }

/** Base, IVA y total en $ y en Bs de una nota (IVA incluido en el total). */
function desgloseFactura_(n, ivaPct) {
  const total = num_(n.TOTAL_USD), tasa = num_(n.TASA);
  const totalBs = redondear_(total * tasa);
  const baseBs = redondear_(totalBs / (1 + ivaPct / 100));
  const base = redondear_(total / (1 + ivaPct / 100));
  return { ivaPct: ivaPct, tasa: tasa, total: total, base: base, iva: redondear_(total - base), totalBs: totalBs, baseBs: baseBs, ivaBs: redondear_(totalBs - baseBs) };
}

function facturaObj_(f) {
  return {
    id: num_(f.ID), fecha: fechaTxt_(f.FECHA), notaId: num_(f.NOTA_ID), nota: txt_(f.NOTA_NUMERO), sede: txt_(f.SEDE),
    clienteId: num_(f.CLIENTE_ID), clienteDoc: txt_(f.CLIENTE_DOC), clienteNombre: txt_(f.CLIENTE_NOMBRE),
    numero: txt_(f.NUMERO_FACTURA), control: txt_(f.NUMERO_CONTROL), ivaPct: num_(f.IVA_PCT), tasa: num_(f.TASA),
    total: num_(f.TOTAL_USD), base: num_(f.BASE_USD), iva: num_(f.IVA_USD), totalBs: num_(f.TOTAL_BS), baseBs: num_(f.BASE_BS), ivaBs: num_(f.IVA_BS),
    estado: txt_(f.ESTADO), usuario: txt_(f.USUARIO), anuladaPor: txt_(f.ANULADA_POR), motivoAnulacion: txt_(f.MOTIVO_ANULACION),
    rif: txt_(f.RIF), origen: txt_(f.ORIGEN) || 'NOTA', condicion: txt_(f.CONDICION) || 'CONTADO', vence: diaISO_(f.VENCE), saldoBs: num_(f.SALDO_BS),
    costoBs: num_(f.COSTO_BS), observacion: txt_(f.OBSERVACION), tipoPago: txt_(f.TIPO_PAGO),
    retPct: num_(f.RET_PCT), retBs: num_(f.RET_BS),
  };
}

/** La factura activa de una nota, o null. */
function facturaDeNota_(notaId) {
  const f = Repo.buscarTodos('FACTURAS', 'NOTA_ID', num_(notaId)).filter(function (x) { return x.ESTADO === 'ACTIVA'; })[0];
  return f || null;
}

/** Vista previa del desglose para el diálogo de facturar. */
function previaFactura(token, notaId) {
  const ses = sesion_(token);
  exigir_(ses, 'facturar');
  const n = nota_(notaId);
  exigirSede_(ses, txt_(n.SEDE));
  return desgloseFactura_(n, ivaVentaPct_());
}

/** datos: {numero, control, clienteId (obligatorio si la nota es de consumidor final)} */
function facturarNota(token, notaId, datos) {
  const ses = sesion_(token);
  exigir_(ses, 'facturar');
  datos = datos || {};
  const numero = txt_(datos.numero).toUpperCase().replace(/\s+/g, '');
  const control = txt_(datos.control).toUpperCase().replace(/\s+/g, '');
  if (!numero) throw new Error('Escribe el número de factura que dio la máquina fiscal.');
  if (!control) throw new Error('Escribe el número de control de la factura.');
  return conLock_(function () {
    const n = nota_(notaId);
    const sede = txt_(n.SEDE);
    exigirSede_(ses, sede);
    ses.sede = sede;
    if (n.TIPO !== 'VENTA' || ['PAGADA', 'CREDITO'].indexOf(n.ESTADO) < 0) throw new Error('Solo se facturan notas de entrega pagadas o a crédito (' + n.NUMERO + ' está ' + String(n.ESTADO).toLowerCase() + ').');
    if (txt_(n.FACTURA) || facturaDeNota_(n.ID)) throw new Error('La nota ' + n.NUMERO + ' ya tiene la factura ' + txt_(n.FACTURA) + '.');
    if (Math.abs(num_(n.AJUSTE_USD)) > 0.005 || Repo.buscarTodos('DEVOLUCIONES', 'NOTA_ID', num_(n.ID)).length) throw new Error('La nota ' + n.NUMERO + ' tiene devoluciones o cambios: ya no se puede facturar.');
    const repetida = Repo.filas('FACTURAS').find(function (f) {
      return f.ESTADO === 'ACTIVA' && txt_(f.SEDE) === sede && (txt_(f.NUMERO_FACTURA) === numero || txt_(f.NUMERO_CONTROL) === control);
    });
    if (repetida) throw new Error('En ' + sede + ' ya existe la factura ' + repetida.NUMERO_FACTURA + ' (control ' + repetida.NUMERO_CONTROL + ') en la nota ' + repetida.NOTA_NUMERO + '. Revisa los números.');

    let cliente = num_(n.CLIENTE_ID) ? clienteFila_(n.CLIENTE_ID) : null;
    const cambiosNota = {};
    if (!cliente) {
      if (!num_(datos.clienteId)) throw new Error('La nota es de consumidor final: elige o registra el cliente (cédula o RIF) para la factura.');
      cliente = clienteFila_(datos.clienteId);
      cambiosNota.CLIENTE_ID = num_(cliente.ID);
      cambiosNota.CLIENTE_DOC = (txt_(cliente.TIPO_DOC) || 'V') + '-' + txt_(cliente.DOCUMENTO);
      cambiosNota.CLIENTE_NOMBRE = txt_(cliente.NOMBRE);
    }
    if (limpiarDoc_(cliente.DOCUMENTO).replace(/\D/g, '').length < 9) {
      throw new Error('Para facturar, el cliente ' + txt_(cliente.NOMBRE) + ' necesita el RIF completo (9 dígitos, ej. V-12345678-9): edítalo en Clientes.');
    }
    const d = desgloseFactura_(n, ivaVentaPct_());
    const id = Repo.siguiente('FACTURA');
    const fila = {
      ID: id, FECHA: new Date(), NOTA_ID: num_(n.ID), NOTA_NUMERO: txt_(n.NUMERO), SEDE: sede, CLIENTE_ID: num_(cliente.ID),
      CLIENTE_DOC: (txt_(cliente.TIPO_DOC) || 'V') + '-' + txt_(cliente.DOCUMENTO), CLIENTE_NOMBRE: txt_(cliente.NOMBRE),
      NUMERO_FACTURA: numero, NUMERO_CONTROL: control, IVA_PCT: d.ivaPct, TASA: d.tasa,
      TOTAL_USD: d.total, BASE_USD: d.base, IVA_USD: d.iva, TOTAL_BS: d.totalBs, BASE_BS: d.baseBs, IVA_BS: d.ivaBs,
      ESTADO: 'ACTIVA', USUARIO: ses.usuario,
    };
    Repo.insertar('FACTURAS', [fila]);
    cambiosNota.FACTURA = numero;
    cambiosNota.CONTROL_FISCAL = control;
    cambiosNota.IVA_USD = d.iva;   // la utilidad de la nota se calcula sin el IVA
    Repo.actualizar('NOTAS', n._fila, cambiosNota);
    auditar_(ses, 'VENTAS', 'FACTURAR', n.NUMERO, { factura: numero, control: control, totalBs: d.totalBs, cliente: fila.CLIENTE_DOC });
    return facturaObj_(fila);
  });
}

/** Anula la factura (por ejemplo, para corregir un número o anular la venta). La nota queda sin facturar. */
function anularFactura(token, facturaId, motivo) {
  const ses = sesion_(token);
  exigir_(ses, 'venta_anular');
  if (txt_(motivo).length < 5) throw new Error('Explica el motivo de la anulación de la factura.');
  return conLock_(function () {
    const f = Repo.buscar('FACTURAS', 'ID', num_(facturaId));
    if (!f || f.ESTADO !== 'ACTIVA') throw new Error('La factura no existe o ya está anulada.');
    exigirSede_(ses, txt_(f.SEDE));
    ses.sede = txt_(f.SEDE);
    // Entrega 13: los renglones 177 vuelven al libro y los pagos en Bs quedan otra vez por facturar.
    if (Repo.existe('FISCAL_MOV')) deshacerFacturaFiscal_(ses, f, txt_(motivo));
    const pagos = Repo.existe('FACTURA_PAGOS') ? Repo.buscarTodos('FACTURA_PAGOS', 'FACTURA_ID', num_(f.ID)) : [];
    Repo.actualizar('FACTURAS', f._fila, { ESTADO: 'ANULADA', ANULADA_POR: ses.usuario, FECHA_ANULACION: new Date(), MOTIVO_ANULACION: txt_(motivo) });
    const ids = txt_(f.NOTAS) ? txt_(f.NOTAS).split(',').map(num_).filter(Boolean) : (num_(f.NOTA_ID) ? [num_(f.NOTA_ID)] : []);
    const nums = [];
    ids.forEach(function (nid) {
      const n = nota_(nid);
      nums.push(txt_(n.NUMERO));
      if (!txt_(f.ORIGEN)) { Repo.actualizar('NOTAS', n._fila, { FACTURA: '', CONTROL_FISCAL: '', IVA_USD: '' }); return; }
      // Factura fiscal: se descuenta su parte del IVA y, si la nota tiene otra factura activa, queda anotada esa.
      const parte = pagos.length ? pagos.filter(function (p) { return num_(p.NOTA_ID) === nid; }).reduce(function (s, p) { return s + num_(p.MONTO_BS); }, 0) : num_(f.TOTAL_BS);
      const ivaUsd = num_(n.TASA) && num_(f.TOTAL_BS) ? redondear_(num_(f.IVA_BS) * (parte / num_(f.TOTAL_BS)) / num_(n.TASA)) : 0;
      const otra = Repo.filas('FACTURAS').find(function (x) { return x.ESTADO === 'ACTIVA' && num_(x.ID) !== num_(f.ID) && (',' + txt_(x.NOTAS) + ',').indexOf(',' + nid + ',') >= 0; });
      const cambios = { IVA_USD: Math.max(0, redondear_(num_(n.IVA_USD) - ivaUsd)) || '' };
      if (txt_(n.FACTURA) === txt_(f.NUMERO_FACTURA)) { cambios.FACTURA = otra ? txt_(otra.NUMERO_FACTURA) : ''; cambios.CONTROL_FISCAL = otra ? txt_(otra.NUMERO_CONTROL) : ''; }
      Repo.actualizar('NOTAS', n._fila, cambios);
    });
    auditar_(ses, 'VENTAS', 'ANULAR_FACTURA', txt_(f.NUMERO_FACTURA), { notas: nums.join(', '), motivo: txt_(motivo) });
    return { id: num_(f.ID), numero: txt_(f.NUMERO_FACTURA), nota: nums.join(', ') || 'sin nota' };
  });
}

/** Libro de ventas sencillo. filtro: {sede, desde, hasta (yyyy-mm-dd), estado} */
function listarFacturas(token, filtro) {
  const ses = sesion_(token);
  exigirAlguno_(ses, ['facturar', 'venta_ver']);
  filtro = filtro || {};
  const desde = filtro.desde ? new Date(filtro.desde + 'T00:00:00') : null;
  const hasta = filtro.hasta ? new Date(filtro.hasta + 'T23:59:59') : null;
  return Repo.filas('FACTURAS').filter(function (f) {
    if (!visibleSede_(ses, txt_(f.SEDE)) || (filtro.sede && f.SEDE !== filtro.sede)) return false;
    if (filtro.estado && f.ESTADO !== filtro.estado) return false;
    const d = fecha_(f.FECHA);
    if (desde && d < desde) return false;
    if (hasta && d > hasta) return false;
    return true;
  }).sort(function (a, b) { return num_(b.ID) - num_(a.ID); }).slice(0, 1000).map(facturaObj_);
}
