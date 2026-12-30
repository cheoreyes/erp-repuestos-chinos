/**
 * ERP Repuestos Chinos — Migración única desde "BD RCH Automatizado".
 * Ejecutar desde el editor: migrarDesdeBDAnterior()
 * Migra: proveedores, configuración de precios, categorías, artículos (con código RCH),
 * existencias por sede y un kárdex de SALDO INICIAL. No toca el libro de origen.
 */

const MAPA_STOCK_ORIGEN = { CANTIDADAV: 'AV', CANTIDADSJ: 'SJ', CANTIDADBQ: 'BQ', CANTIDADBQO: 'BQO' };

function migrarDesdeBDAnterior(forzar) {
  const origenId = config_('BD_ORIGEN_ID', '');
  if (!origenId) throw new Error('Configura BD_ORIGEN_ID en la hoja CONFIG.');
  const destinoTieneDatos = hoja_('ARTICULOS').getLastRow() > 1;
  if (destinoTieneDatos && forzar !== true) {
    throw new Error('ARTICULOS ya tiene datos. Para repetir la migración vacía ARTICULOS, EXISTENCIAS y KARDEX, o ejecuta migrarDesdeBDAnterior(true).');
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

/** Lógica separada para poder probarla con otra fuente de datos. */
function ejecutarMigracion_(tabla) {
  const informe = { proveedores: 0, configPrecio: 0, categorias: 0, articulos: 0, duplicados: [], sinCodigo: 0, existencias: 0, kardex: 0, negativos: 0 };
  const ahora = new Date();

  // 1. Proveedores
  const provs = tabla('PROVEEDOR').filter(function (p) { return txt_(p.NOMBRE); });
  vaciar_('PROVEEDORES');
  agregar_('PROVEEDORES', provs.map(function (p) {
    return { ID: num_(p.ID), NOMBRE: txt_(p.NOMBRE).toUpperCase(), RAZON_SOCIAL: txt_(p.RAZON_SOCIAL), ACTIVO: true };
  }));
  informe.proveedores = provs.length;

  // 2. Configuración de precios (NORMAL = Bs., USDT = cripto, DOLAR = efectivo $)
  const cfg = tabla('CONFIGURACION_PROVEEDOR').filter(function (c) { return txt_(c.PROVEEDOR_ID); });
  vaciar_('CONFIG_PRECIO');
  agregar_('CONFIG_PRECIO', cfg.map(function (c) {
    return { PROVEEDOR_ID: num_(c.PROVEEDOR_ID), MODALIDAD: txt_(c.NOMBRE).toUpperCase() || 'NORMAL', REPOSICION: num_(c.REPOSICION), IMPLICITO: num_(c.IMPLICITO), MARGEN: num_(c.MARGEN), IVA: num_(c.IVA) };
  }));
  informe.configPrecio = cfg.length;

  // 3. Código RCH (código interno que agrupa equivalentes)
  const rch = {};
  try {
    tabla('T_COD_PUENTE').forEach(function (r) { const c = txt_(r.CODIGO_CHINOSBD); if (c) rch[c] = txt_(r.CODIGO_NUEVO); });
  } catch (e) { informe.avisoRch = e.message; }

  // 4. Artículos + existencias
  const sedes = encabezados_(hoja_('EXISTENCIAS')).slice(1);
  const vistos = {};
  const arts = [], exis = [], kard = [], cats = {};
  let idK = 0;
  tabla('CHINOSBD').forEach(function (r) {
    const codigo = txt_(r.CODIGO);
    if (!codigo) { informe.sinCodigo++; return; }
    const clave = codigo.toUpperCase();
    if (vistos[clave]) { informe.duplicados.push(codigo); return; }
    vistos[clave] = true;
    const cat = txt_(r.CATEGORIA) === 'NA' ? '' : txt_(r.CATEGORIA).toUpperCase();
    if (cat) cats[cat] = true;
    const limpio = function (v) { const t = txt_(v); return t === 'NA' ? '' : t; };
    arts.push({
      CODIGO: codigo, CODIGO_RCH: rch[codigo] || '', ARTICULO: txt_(r.ARTICULO).toUpperCase(), APLICACION: limpio(r.APLICACION).toUpperCase(),
      MEDIDAS: limpio(r.MEDIDAS), OBSERVACIONES: limpio(r.OBSERVACIONES), PROVEEDOR: txt_(r.PROVEEDOR).toUpperCase(), CATEGORIA: cat,
      COSTO_ANT: num_(r.COSTOANT), COSTO_ACT: num_(r.COSTOACT), COSTO_REPOS: num_(r.COSTOREPOSICION), PRECIO: num_(r.PRECIO),
      PRECIO_ANT: num_(r.PRECIOANT), ACTIVO: true, ACTUALIZADO: ahora, ACTUALIZADO_POR: 'migracion',
    });
    const ex = { CODIGO: codigo };
    sedes.forEach(function (s) { ex[s] = 0; });
    Object.keys(MAPA_STOCK_ORIGEN).forEach(function (col) {
      const sede = MAPA_STOCK_ORIGEN[col];
      if (sedes.indexOf(sede) < 0) return;
      const q = num_(r[col]);
      ex[sede] = q;
      if (q !== 0) {
        if (q < 0) informe.negativos++;
        kard.push({
          ID: ++idK, FECHA: ahora, CODIGO: codigo, SEDE: sede, TIPO: 'SALDO_INICIAL', DOCUMENTO: 'MIGRACION',
          ENTRADA: q > 0 ? q : 0, SALIDA: q < 0 ? -q : 0, SALDO: q, COSTO: num_(r.COSTOACT), USUARIO: 'migracion', OBSERVACION: 'Saldo inicial desde BD RCH Automatizado',
        });
      }
    });
    exis.push(ex);
  });

  vaciar_('ARTICULOS'); vaciar_('EXISTENCIAS'); vaciar_('KARDEX'); vaciar_('CATEGORIAS');
  agregarPorLotes_('ARTICULOS', arts);
  agregarPorLotes_('EXISTENCIAS', exis);
  agregarPorLotes_('KARDEX', kard);
  agregar_('CATEGORIAS', Object.keys(cats).sort().map(function (c, i) { return { ID: i + 1, NOMBRE: c }; }));
  PropertiesService.getScriptProperties().setProperty('SEQ_KARDEX', String(idK));
  tocarCatalogo_();

  informe.articulos = arts.length;
  informe.existencias = exis.length;
  informe.kardex = kard.length;
  informe.categorias = Object.keys(cats).length;
  informe.duplicadosTotal = informe.duplicados.length;
  informe.duplicados = informe.duplicados.slice(0, 50);
  auditar_({ usuario: 'migracion', sede: '' }, 'MIGRACION', 'EJECUTAR', '', informe);
  console.log(JSON.stringify(informe));
  return informe;
}

function vaciar_(nombre) {
  const sh = hoja_(nombre);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
}

function agregarPorLotes_(nombre, objs) {
  for (let i = 0; i < objs.length; i += 5000) agregar_(nombre, objs.slice(i, i + 5000));
}
