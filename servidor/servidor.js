// Versión web con base de datos SQLite. Uso:  node servidor/servidor.js  y abrir http://localhost:8080
const http = require('http');
const fs = require('fs');
const path = require('path');
const { crearMotor } = require('./motor');

const motor = crearMotor(path.join(__dirname, 'datos', 'negocio.db'));
const PUERTO = Number(process.env.PORT) || 8080;

// La pantalla es la misma de la versión de Google; esto reemplaza "google.script.run" por un pedido al servidor.
const PUENTE = `<script>
window.google = { script: { get run() {
  let ok = () => {}, mal = () => {};
  const r = { withSuccessHandler(f) { ok = f; return r; }, withFailureHandler(f) { mal = f; return r; },
    api(...args) { fetch('/run', { method: 'POST', body: JSON.stringify(args) }).then((x) => x.text()).then(ok).catch(mal); } };
  return r; } } };
</script>`;

http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/run') {
    let cuerpo = '';
    req.on('data', (c) => { cuerpo += c; });
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(motor.llamar(...JSON.parse(cuerpo)));
    });
    return;
  }
  const html = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Index.html'), 'utf8').replace('</head>', PUENTE + '</head>');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
}).listen(PUERTO, () => console.log(`Gestor de Negocios (SQLite) en http://localhost:${PUERTO}`));
