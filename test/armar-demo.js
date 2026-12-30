/* Arma una página local que ejecuta la interfaz real contra el simulador (sin Google).
   Uso: node test/armar-demo.js <estado.js generado por prueba.js> <salida.html> */
'use strict';
const fs = require('fs'), path = require('path');
const [estado, salida] = process.argv.slice(2);
const src = path.join(__dirname, '..', 'src');
const leer = f => fs.readFileSync(path.join(src, f), 'utf8');
const gs = fs.readdirSync(src).filter(f => f.endsWith('.gs')).map(f => `<script>/* ${f} */\n${leer(f)}\n</script>`).join('\n');
const puente = `<script src="${path.basename(path.join(__dirname, 'gas-mock.js'))}"></script>
<script src="${path.basename(estado)}"></script>
${gs}
<script>
_gasMock.cargar(window.__ESTADO);
function tieneFecha(x){ if (x instanceof Date) return true; if (x && typeof x === 'object') return Object.keys(x).some(k => tieneFecha(x[k])); return false; }
window.google = { script: { run: (function crear(ok, mal) {
  return new Proxy({}, { get(_, k) {
    if (k === 'withSuccessHandler') return f => crear(f, mal);
    if (k === 'withFailureHandler') return f => crear(ok, f);
    return (...a) => setTimeout(() => {
      try {
        const r = window[k](...a);
        if (tieneFecha(r)) throw new Error('El servidor devolvió una fecha (Date) en ' + k + ': Apps Script no puede enviarla al navegador.');
        ok && ok(r === undefined ? null : JSON.parse(JSON.stringify(r)));
      } catch (e) { console.error(k, e); mal && mal(e); }
    }, 40);
  } });
})() } };
</script>`;
let html = leer('Index.html')
  .replace("<?!= include('Estilos'); ?>", () => leer('Estilos.html'))
  .replace("<?!= include('App'); ?>", () => puente + '\n' + leer('App.html'))
  .replace(/<\?!= include\('(\w+)'\); \?>/g, (_, f) => leer(f + '.html'));
fs.writeFileSync(salida, html);
fs.copyFileSync(path.join(__dirname, 'gas-mock.js'), path.join(path.dirname(salida), 'gas-mock.js'));
console.log('Demo: ' + salida);
