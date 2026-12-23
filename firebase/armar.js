// Arma firebase/public/index.html: la misma pantalla de siempre, conectada a Firebase (datos.js).
const fs = require('fs');
const path = require('path');

const PUENTE = `<title>NSQUEEN</title>
<link rel="icon" type="image/svg+xml" href="/logo.svg">
<meta name="theme-color" content="#060504">
<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/marca.css">
<link rel="modulepreload" href="/datos.js">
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

/** Cambia un texto de la pantalla y avisa si ya no está, para que la marca no se pierda sin que nadie lo note. */
function cambiar(html, viejo, nuevo) {
  if (!html.includes(viejo)) throw new Error('No se encontró en Index.html: ' + viejo);
  return html.replace(viejo, () => nuevo);
}

// El logo va dentro de la página (y no como imagen) para que use la letra de la marca.
const LOGO = fs.readFileSync(path.join(__dirname, 'public', 'logo.svg'), 'utf8').replace('<svg ', '<svg class="logo" ').replace(/\n\s*/g, '');

let html = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Index.html'), 'utf8');
html = cambiar(html, '</head>', PUENTE + '</head>');
html = cambiar(html, '<h1>${esc(negocio)}</h1>', LOGO + '<h1>${esc(negocio)}</h1>');
html = cambiar(html, '<h1>Bienvenido</h1>', LOGO + '<h1>Bienvenido</h1>');
html = cambiar(html, '<div class="marca">${esc(y.negocio)}', '<div class="marca">' + LOGO + '${esc(y.negocio)}');
// El nombre del negocio es fijo: no se pregunta ni se puede cambiar.
html = cambiar(html, "{ n: 'negocio', t: 'Nombre del negocio', req: true, ph: 'Por ejemplo: Perfumería Aroma' },", '');
html = cambiar(html, "if (tabla === 'sucursales') extra =", 'if (false) extra =');
html = cambiar(html, '\niniciar();\n</script>', '\n' + ['usuarios.js', 'gestion.js', 'telefono.js'].map((f) => fs.readFileSync(path.join(__dirname, f), 'utf8')).join('') + 'iniciar();\n</script>');
html = html.replace(/Al menos 4 letras/g, 'Al menos 6 letras'); // Firebase pide 6
fs.writeFileSync(path.join(__dirname, 'public', 'index.html'), html);
console.log('public/index.html listo');
