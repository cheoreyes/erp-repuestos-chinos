/* Demo local de la versión Supabase: la pantalla real + el servidor (motor) sobre la base que dejaron las pruebas.
   Uso: node erp-supabase/test/servidor-local.mjs <carpeta de la base PGlite> [puerto]  → http://127.0.0.1:8767 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { Motor } from '../servidor/motor.mjs';
import { atender, CORS } from '../servidor/manejador.mjs';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(aqui, '..', 'src');
const [dir, puerto = '8767'] = process.argv.slice(2);
const db = new PGlite(dir);
await db.exec(`do $$ begin create role anon; exception when duplicate_object then null; end $$;
  do $$ begin create role authenticated; exception when duplicate_object then null; end $$;`);
await db.exec(fs.readFileSync(path.join(aqui, '..', 'sql', '01_esquema.sql'), 'utf8'));
const driver = {
  consulta: async (sql, p) => (await db.query(sql, p || [])).rows,
  transaccion: fn => db.transaction(tx => fn(async (sql, p) => (await tx.query(sql, p || [])).rows)),
};
const fuente = fs.readdirSync(src).filter(f => f.endsWith('.gs')).sort().map(f => fs.readFileSync(path.join(src, f), 'utf8')).join('\n;\n');
const tipos = JSON.parse(fs.readFileSync(path.join(aqui, '..', 'servidor', 'tipos.json'), 'utf8'));
const motor = new Motor({ fuente, tipos, driver });
const permitidas = new Set(JSON.parse(fs.readFileSync(path.join(aqui, '..', 'supabase', 'functions', 'erp', 'fuente.js'), 'utf8').match(/PERMITIDAS = (\[.*\]);/)[1]));

const leer = f => fs.readFileSync(path.join(src, f), 'utf8');
const pagina = () => leer('Index.html')
  .replace("<?!= include('Estilos'); ?>", () => leer('Estilos.html'))
  .replace("<?!= include('App'); ?>", () => `<script>window.__ERP_SERVIDOR = '/erp';
window.google = { script: { run: new Proxy({}, { get: (_, k) => k.startsWith('with') ? (f => (k === 'withFailureHandler' ? (window.__malG = f) : 0, google.script.run)) : () => setTimeout(() => window.__malG(new Error('En la demo local no hay Google: ' + k)), 10) }) } };</script>\n` + leer('App.html'))
  .replace(/<\?!= include\('(\w+)'\); \?>/g, (_, f) => leer(f + '.html'));

http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(200, CORS); return res.end(); }
  // E17: fotos de la demo (en memoria).
  if (req.method === 'GET' && req.url.startsWith('/fotos/')) {
    const f = motor.almacen.mapa && motor.almacen.mapa.get(decodeURIComponent(req.url.slice(7)));
    if (!f) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': f.tipo, 'Access-Control-Allow-Origin': '*' }); return res.end(Buffer.from(f.bytes));
  }
  if (req.method === 'POST' && req.url === '/erp') {
    let b = ''; for await (const c of req) b += c;
    const t0 = Date.now();
    let cuerpo; try { cuerpo = JSON.parse(b); } catch { cuerpo = null; }
    const r = await atender(motor, cuerpo, permitidas);
    console.log(`${cuerpo && cuerpo.fn} ${Date.now() - t0} ms ${r.ok ? '' : '✗ ' + r.error}`);
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, CORS));
    return res.end(JSON.stringify(r));
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(pagina());
}).listen(Number(puerto), '127.0.0.1', () => console.log('Demo Supabase en http://127.0.0.1:' + puerto));
