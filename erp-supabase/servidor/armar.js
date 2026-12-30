/* Arma la Edge Function «erp» de Supabase a partir del código del ERP.
   Uso: node erp-supabase/servidor/armar.js
   Resultado: erp-supabase/supabase/functions/erp/ (index.ts, motor.mjs, manejador.mjs, fuente.js). */
'use strict';
const fs = require('fs'), path = require('path');
const base = path.join(__dirname, '..');
const src = path.join(base, 'src');
const destino = path.join(base, 'supabase', 'functions', 'erp');
fs.mkdirSync(destino, { recursive: true });

const archivos = fs.readdirSync(src).filter(f => f.endsWith('.gs')).sort();
const fuente = archivos.map(f => `/* ${f} */\n` + fs.readFileSync(path.join(src, f), 'utf8')).join('\n;\n');

// Funciones públicas (sin «_» al final) que las pantallas nombran: son las únicas que se pueden llamar.
const publicas = new Set();
fuente.replace(/^function ([a-zA-Z][a-zA-Z0-9]*)\s*\(/gm, (_, n) => { if (!/_$/.test(n)) publicas.add(n); });
const html = fs.readdirSync(src).filter(f => f.endsWith('.html')).map(f => fs.readFileSync(path.join(src, f), 'utf8')).join('\n');
const nombradas = new Set();
html.replace(/['"`]([a-zA-Z][a-zA-Z0-9]*)['"`]/g, (_, n) => { nombradas.add(n); });
const NUNCA = new Set(['doGet', 'include', 'instalar']); // solo desde el editor
// Las que llaman Google (sesión del PDF y de la lectura de fotos) y la tarea programada de la tasa BCV.
const DE_SERVIDORES = new Set(['sesionGoogle', 'tasaDiariaAutomatica']);
const permitidas = [...publicas].filter(n => (nombradas.has(n) || DE_SERVIDORES.has(n)) && !NUNCA.has(n)).sort();

const tipos = JSON.parse(fs.readFileSync(path.join(__dirname, 'tipos.json'), 'utf8'));
fs.writeFileSync(path.join(destino, 'fuente.js'),
  '// Generado por servidor/armar.js: no editar a mano.\n' +
  'export const FUENTE = ' + JSON.stringify(fuente) + ';\n' +
  'export const TIPOS = ' + JSON.stringify(tipos) + ';\n' +
  'export const PERMITIDAS = ' + JSON.stringify(permitidas) + ';\n');
['motor.mjs', 'manejador.mjs'].forEach(f => fs.copyFileSync(path.join(__dirname, f), path.join(destino, f)));
console.log(`Edge Function armada: ${archivos.length} archivos .gs, ${permitidas.length} operaciones permitidas (de ${publicas.size} públicas), ${(fuente.length / 1024).toFixed(0)} KB.`);
