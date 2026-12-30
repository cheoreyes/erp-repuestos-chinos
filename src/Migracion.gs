/**
 * ERP Repuestos Chinos v2 — Migración única desde "BD RCH Automatizado".
 * Ejecutar desde el editor: migrarDesdeBDAnterior()   (no toca el libro de origen)
 *
 * Cómo se traduce la base anterior al modelo nuevo:
 *  - PROVEEDOR + CONFIGURACION_PROVEEDOR (modalidad NORMAL) → PROVEEDORES con reposición, implícito
 *    (se aplica si es distinto de 1), margen 1 = margen 2 = margen, IVA de venta y un color.
 *  - T_COD_PUENTE agrupa códigos equivalentes bajo un código interno RCH → un ARTÍCULO con varios ÍTEMS.
 *    Los códigos sin RCH reciben un código interno nuevo (RCH000815…).
 *  - Cada fila de CHINOSBD es un ÍTEM: código del proveedor = CODIGO, Costo 1 = COSTOACT,
 *    Precio 2 = PRECIO (precio actual, pago en Bs), Precio 1 = PRECIO ÷ implícito (mismo margen sin el diferencial).
 *  - Existencias por tienda + kárdex SALDO_INICIAL.
 */

const MAPA_STOCK_ORIGEN = { CANTIDADAV: 'AV', CANTIDADSJ: 'SJ', CANTIDADBQ: 'BQ', CANTIDADBQO: 'BQO' };

function migrarDesdeBDAnterior(forzar) {
  const origenId = config_('BD_ORIGEN_ID', '');
  if (!origenId) throw new Error('Configura BD_ORIGEN_ID en la hoja CONFIG.');
  if (Repo.hoja('ITEMS').getLastRow() > 1 && forzar !== true) {
    throw new Error('ITEMS ya tiene datos. Para repetir la migración ejecuta migrarDesdeBDAnterior(true): se vacían catálogo, existencias y kárdex.');
  }
  const origen = SpreadsheetApp.openById(origenId);
  const tabla = function (nombre) {
    const sh = origen.getSheetByName(nombre);
    if (!sh) throw new Error('El libro de origen no tiene la hoja ' + nombre);
    const v = sh.getDataRange().getValues();
    const h = v.shift().map(function (x) { return String(x).trim(); });
    return v.map(function (r) { const o = {}; h.forEach(function (k, i) { o[k] = r[i]; }); return o; });
  };
  return ejecutarMigracion_(tabla);
}

/** Lógica separada para poder probarla con otra fuente de datos (CSV en las pruebas locales). */
function ejecutarMigracion_(tabla) {
  const informe = { proveedores: 0, proveedoresSinConfig: [], articulos: 0, agrupados: 0, items: 0, duplicados: [], sinCodigo: 0,
    sinProveedor: 0, existencias: 0, kardex: 0, negativos: 0, modalidadesNoMigradas: [] };
  const ahora = new Date();
  const limpio = function (v) { const t = txt_(v); return t === 'NA' || t === 'NE' ? '' : t; };

  // 1. Proveedores con su configuración de precios (modalidad NORMAL).
  const cfg = {};
  tabla('CONFIGURACION_PROVEEDOR').forEach(function (c) {
    const m = txt_(c.NOMBRE).toUpperCase() || 'NORMAL';
    if (m === 'NORMAL') cfg[String(num_(c.PROVEEDOR_ID))] = c;
    else informe.modalidadesNoMigradas.push(String(num_(c.PROVEEDOR_ID)) + ':' + m);
  });
  const provPorNombre = {};
  const provs = tabla('PROVEEDOR').filter(function (p) { return txt_(p.NOMBRE); }).map(function (p, n) {
    const c = cfg[String(num_(p.ID))];
    const nombre = txt_(p.NOMBRE).toUpperCase().replace(/\s+/g, ' ');
    if (!c) informe.proveedoresSinConfig.push(nombre);
    const imp = c ? num_(c.IMPLICITO) || 1 : 1;
    const o = {
      NOMBRE: nombre, RAZON_SOCIAL: txt_(p.RAZON_SOCIAL), RIF: '', COLOR: COLORES_PROVEEDOR[n % COLORES_PROVEEDOR.length],
      REPOSICION: c ? num_(c.REPOSICION) || 1 : 1, APLICA_IMPLICITO: Math.abs(imp - 1) > 1e-9, IMPLICITO: imp,
      MARGEN_1: c ? num_(c.MARGEN) || 1 : 1, MARGEN_2: c ? num_(c.MARGEN) || 1 : 1, IVA_VENTA: c ? num_(c.IVA) || 1 : 1,
      IVA_COMPRAS: 0, DESCUENTO_COMPRAS: 0, DIAS_CREDITO: 0, ACTIVO: true, OBSERVACION: '',
    };
    provPorNombre[nombre] = o;
    return o;
  });
  informe.proveedores = provs.length;

  // 2. Código interno RCH (agrupa equivalentes de distintos proveedores).
  const rch = {};
  let maxRch = 0;
  try {
    tabla('T_COD_PUENTE').forEach(function (r) {
      const c = txt_(r.CODIGO_CHINOSBD), n = txt_(r.CODIGO_NUEVO).toUpperCase();
      if (!c || !n) return;
      rch[c.toUpperCase()] = n;
      const m = /^RCH(\d+)$/.exec(n); if (m) maxRch = Math.max(maxRch, Number(m[1]));
    });
  } catch (e) { informe.avisoRch = e.message; }
  let seqRch = maxRch;

  // 3. Artículos, ítems, existencias y kárdex inicial.
  const tiendas = Object.keys(MAPA_STOCK_ORIGEN).map(function (k) { return MAPA_STOCK_ORIGEN[k]; });
  const almacenes = almacenes_();
  const arts = {}, ordenArts = [], items = [], exis = [], kard = [], cats = {};
  const vistos = {};
  let idItem = 0, idK = 0;
  tabla('CHINOSBD').forEach(function (r) {
    const codigo = txt_(r.CODIGO);
    if (!codigo) { informe.sinCodigo++; return; }
    let proveedor = txt_(r.PROVEEDOR).toUpperCase().replace(/\s+/g, ' ');
    if (!proveedor || proveedor === 'NA') { proveedor = 'SIN PROVEEDOR'; informe.sinProveedor++; }
    if (!provPorNombre[proveedor]) {
      provPorNombre[proveedor] = { NOMBRE: proveedor, COLOR: COLORES_PROVEEDOR[provs.length % COLORES_PROVEEDOR.length], REPOSICION: 1, APLICA_IMPLICITO: false,
        IMPLICITO: 1, MARGEN_1: 1, MARGEN_2: 1, IVA_VENTA: 1, IVA_COMPRAS: 0, DESCUENTO_COMPRAS: 0, DIAS_CREDITO: 0, ACTIVO: true, OBSERVACION: 'Creado en la migración' };
      provs.push(provPorNombre[proveedor]);
      informe.proveedoresSinConfig.push(proveedor);
    }
    const clave = proveedor + '|' + codigo.toUpperCase();
    if (vistos[clave]) { informe.duplicados.push(proveedor + ' ' + codigo); return; }
    vistos[clave] = true;

    let ci = rch[codigo.toUpperCase()];
    if (!ci) ci = 'RCH' + ('000000' + (++seqRch)).slice(-6);
    if (!arts[ci]) {
      const cat = limpio(r.CATEGORIA).toUpperCase();
      if (cat) cats[cat] = true;
      arts[ci] = { CODIGO_INTERNO: ci, DESCRIPCION: txt_(r.ARTICULO).toUpperCase(), APLICACION: limpio(r.APLICACION).toUpperCase(), MEDIDA: limpio(r.MEDIDAS),
        CATEGORIA: cat, OBSERVACION: limpio(r.OBSERVACIONES), ACTIVO: true, CREADO: ahora, ACTUALIZADO: ahora, ACTUALIZADO_POR: 'migracion' };
      ordenArts.push(ci);
    } else informe.agrupados++;

    const p = provPorNombre[proveedor];
    const prov = proveedorObj_(p);
    const c1 = num_(r.COSTOACT);
    const calc = calcularPrecios_(prov, c1);
    const precio = num_(r.PRECIO);
    const id = ++idItem;
    items.push({
      ID: id, CODIGO_INTERNO: ci, PROVEEDOR: proveedor, CODIGO_PROVEEDOR: codigo.toUpperCase(),
      COSTO_1: calc.costo1, COSTO_2: calc.costo2, COSTO_REPOS: num_(r.COSTOREPOSICION) || calc.costoRepos,
      PRECIO_1: redondear_(precio / calc.implicito), PRECIO_2: redondear_(precio), COSTO_ANT: num_(r.COSTOANT),
      FECHA_COSTO: ahora, ACTIVO: true, ACTUALIZADO: ahora, ACTUALIZADO_POR: 'migracion',
    });
    const ex = { ITEM_ID: id };
    almacenes.forEach(function (a) { ex[a] = 0; });
    Object.keys(MAPA_STOCK_ORIGEN).forEach(function (col) {
      const sede = MAPA_STOCK_ORIGEN[col];
      if (almacenes.indexOf(sede) < 0) return;
      const q = num_(r[col]);
      ex[sede] = q;
      if (q !== 0) {
        if (q < 0) informe.negativos++;
        kard.push({ ID: ++idK, FECHA: ahora, ITEM_ID: id, ALMACEN: sede, TIPO: 'SALDO_INICIAL', DOCUMENTO: 'MIGRACION',
          ENTRADA: q > 0 ? q : 0, SALIDA: q < 0 ? -q : 0, SALDO: q, COSTO: calc.costo1, USUARIO: 'migracion', OBSERVACION: 'Saldo inicial desde BD RCH Automatizado' });
      }
    });
    exis.push(ex);
  });

  ['PROVEEDORES', 'ARTICULOS', 'ITEMS', 'EXISTENCIAS', 'CATEGORIAS', 'HIST_PRECIOS'].forEach(function (t) { Repo.vaciar(t); });
  Repo.anuales('KARDEX').forEach(function (t) { Repo.vaciar(t); });
  Repo.insertarLotes('PROVEEDORES', provs);
  Repo.insertarLotes('ARTICULOS', ordenArts.map(function (ci) { return arts[ci]; }));
  Repo.insertarLotes('ITEMS', items);
  Repo.insertarLotes('EXISTENCIAS', exis);
  Repo.insertarLotes(Repo.anual('KARDEX', ahora), kard);
  Repo.insertar('CATEGORIAS', Object.keys(cats).sort().map(function (c) { return { NOMBRE: c }; }));
  Repo.fijarSecuencia('ITEM', idItem);
  Repo.fijarSecuencia('KARDEX', idK);
  Repo.fijarSecuencia('CODIGO_INTERNO', seqRch);
  limpiarCaches_();
  tocarCatalogo_();

  Object.assign(informe, {
    proveedores: provs.length, articulos: ordenArts.length, items: items.length, existencias: exis.length, kardex: kard.length, categorias: Object.keys(cats).length,
    duplicadosTotal: informe.duplicados.length, duplicados: informe.duplicados.slice(0, 50), ultimoCodigoInterno: 'RCH' + ('000000' + seqRch).slice(-6),
  });
  auditar_({ usuario: 'migracion', sede: '' }, 'MIGRACION', 'EJECUTAR', '', informe);
  console.log(JSON.stringify(informe));
  return informe;
}
