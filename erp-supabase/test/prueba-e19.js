// Entrega 19: membrete, pie y logo por tienda y documento; equivalentes en Bs a la BCV y $ a la implícita en finanzas.
{
  console.log('\n— Entrega 19: impresión y equivalentes —');
  // Membrete y pie.
  let im = R(`guardarImpresion(__A, ${J({ sede: 'AV', doc: '', membrete: 'REPUESTOS AVIADORES C.A.\nRIF J-12345678-9\n  Av. Aviadores, Maracay  ' })})`);
  ok(im.AV && im.AV.membrete === 'REPUESTOS AVIADORES C.A.\nRIF J-12345678-9\nAv. Aviadores, Maracay', 'el membrete de la tienda se guarda limpio, una línea por renglón');
  im = R(`guardarImpresion(__A, ${J({ sede: 'AV', doc: 'NOTA', membrete: '', pie: 'Garantía de 30 días.' })})`);
  ok(im.AV.docs.NOTA && im.AV.docs.NOTA.pie === 'Garantía de 30 días.' && im.AV.membrete, 'cada documento guarda su pie sin tocar el membrete de la tienda');
  falla(() => R(`guardarImpresion(__A, ${J({ sede: 'AV', doc: 'OTRO', pie: 'x' })})`), 'Documento desconocido', 'solo documentos conocidos');
  falla(() => R(`guardarImpresion(__A, ${J({ sede: 'ZZ', doc: '' })})`), 'No existe la tienda', 'solo tiendas que existen');
  falla(() => R(`guardarImpresion(__V, ${J({ sede: 'AV', doc: '', membrete: 'x' })})`), 'No tienes permiso', 'el vendedor no configura la impresión');
  ok(R('datosIniciales_(sesion_(__V)).impresion').AV.docs.NOTA.pie === 'Garantía de 30 días.', 'la configuración de impresión llega a todos en los datos iniciales');
  // Logo.
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  im = R(`subirLogoSede(__A, "AV", ${J('data:image/png;base64,' + png)}, "image/png")`);
  ok(/logos\/AV\/\d+-\d+\.png/.test(im.AV.logo), 'el logo se sube a Storage en logos/<tienda>/');
  const ruta1 = R(`txt_(filaImpresion_('AV', '').LOGO)`);
  im = R(`subirLogoSede(__A, "AV", ${J(png)}, "image/png")`);
  ok(R(`txt_(filaImpresion_('AV', '').LOGO)`) !== ruta1, 'subir otro logo reemplaza el anterior');
  falla(() => R(`subirLogoSede(__A, "AV", ${J(png)}, "image/gif")`), 'PNG o JPG', 'el logo debe ser PNG o JPG');
  falla(() => R(`subirLogoSede(__A, "AV", ${J('A'.repeat(1500000))}, "image/png")`), 'más de 1 MB', 'el logo no pasa de 1 MB');
  im = R('borrarLogoSede(__A, "AV")');
  ok(!im.AV.logo && im.AV.membrete, 'quitar el logo deja el membrete');

  // Equivalentes en el estado financiero: hoy todo se convierte con las tasas de hoy.
  const hoy = R('diaISO_(new Date())'), th = R('historialTasas_().en(new Date())');
  const ef = R(`estadoFinanciero(__A,{desde:"${hoy}",hasta:"${hoy}"})`);
  const E = ef.equiv, Rr = ef.resultados;
  ok(E && E.bs && E.impl && E.hoy && E.hoy.bcv === th.bcv, 'el estado financiero trae los equivalentes y las tasas de hoy');
  ok(Math.abs(E.bs.resultados.gastosOperativos - Rr.gastosOperativos * th.bcv) < 1 && Math.abs(E.impl.resultados.gastosOperativos - Rr.gastosOperativos * th.bcv / th.impl) < 0.05,
    'gastos del día: Bs = $ × BCV del día y $ a implícita = $ × BCV ÷ implícita');
  ok(Math.abs(E.bs.flujo.cobrado - ef.flujo.cobrado * th.bcv) <= Math.max(1, ef.flujo.cobrado * th.bcv * 1e-5) && Math.abs(E.bs.flujo.pagosProveedores - ef.flujo.pagosProveedores * th.bcv) <= Math.max(1, ef.flujo.pagosProveedores * th.bcv * 1e-5), 'el flujo también trae su equivalente en Bs');
  // Relación de gastos.
  const lg = R(`listarGastos(__A,{desde:"${hoy}",hasta:"${hoy}"})`);
  const g0 = lg.filas.find(g => g.estado !== 'ANULADO');
  ok(g0 && Math.abs(g0.bsBcv - g0.parte * th.bcv) < 0.02 && lg.totales.bsBcv > 0, 'cada gasto de la relación trae su equivalente en Bs a la BCV de su día');
  // Cierre de mes.
  const cm = R(`resumenCierreMes(__A, ${J(hoy.slice(0, 7))})`);
  ok(cm.equiv && cm.equiv.bs.ventas !== undefined && cm.equiv.bs.notas === undefined, 'el resumen del mes trae el total en Bs a BCV y $ a implícita (sin conteos)');
}
