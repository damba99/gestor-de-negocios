// Arma firebase/public/index.html: la misma pantalla de siempre, conectada a Firebase (datos.js).
const fs = require('fs');
const path = require('path');

const PUENTE = `<link rel="modulepreload" href="/datos.js">
<script>
const _datos = import('/datos.js');
window.google = { script: { get run() {
  let ok = () => {}, mal = () => {};
  const r = { withSuccessHandler(f) { ok = f; return r; }, withFailureHandler(f) { mal = f; return r; },
    api(...args) { _datos.then((m) => m.api(...args)).then(ok, mal); } };
  return r; } } };

// Otra computadora cambió algo: se actualiza la pantalla que se está viendo.
let _relojCambio;
window.alCambiarDatos = () => {
  clearTimeout(_relojCambio);
  _relojCambio = setTimeout(() => {
    if (!E.yo) return;
    E.ultimaEscritura = Date.now();
    if ($('.capa')) return window.alCambiarDatos(); // hay una ventana abierta: se reintenta después
    const v = E.vistaActual;
    if (v === 'vender') return datosRapidos('pantallaVender', {}, null, true).then(actualizarVender).catch(() => {});
    if (E.compra || !VISTAS[v]) return;
    const a = document.activeElement;
    if (a && a.closest && a.closest('#principal') && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return;
    VISTAS[v]($('#principal'), { fresco: true }).catch(() => {});
  }, 400);
};
</script>
`;

let html = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Index.html'), 'utf8');
html = html.replace('</head>', () => PUENTE + '</head>').replace(/Al menos 4 letras/g, 'Al menos 6 letras'); // Firebase pide 6
fs.writeFileSync(path.join(__dirname, 'public', 'index.html'), html);
console.log('public/index.html listo');
