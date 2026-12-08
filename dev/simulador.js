// Simulador local: ejecuta apps-script/Codigo.gs en Node imitando Google Sheets,
// para probar la app en la computadora antes de subirla a Google.
// Uso:  node dev/simulador.js   y abrir http://localhost:3210
const http = require('http');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const RAIZ = path.join(__dirname, '..', 'apps-script');
const DATOS = process.env.SIM_DATOS || path.join(__dirname, 'datos-simulador.json');
const PUERTO = Number(process.env.PORT) || 3210;
const ZONA = 'America/Argentina/Buenos_Aires';

let libro = fs.existsSync(DATOS) ? JSON.parse(fs.readFileSync(DATOS, 'utf8')) : { hojas: {}, orden: [], props: {} };
const guardar = () => fs.writeFileSync(DATOS, JSON.stringify(libro));

// ---------- imitación mínima de SpreadsheetApp ----------
function hojaObj(nombre) {
  const datos = () => libro.hojas[nombre];
  const h = {
    getName: () => nombre,
    getLastRow() { const d = datos(); for (let i = d.length - 1; i >= 0; i--) if (d[i].some((v) => v !== '' && v != null)) return i + 1; return 0; },
    getRange(f, c, nf = 1, nc = 1) {
      return {
        getValues() {
          contadorHoja.lecturas++;
          const d = datos();
          return Array.from({ length: nf }, (_, i) => Array.from({ length: nc }, (_, j) => { const fila = d[f - 1 + i]; const v = fila ? fila[c - 1 + j] : ''; return v == null ? '' : v; }));
        },
        setValues(m) {
          contadorHoja.escrituras++;
          const d = datos();
          m.forEach((fila, i) => {
            while (d.length < f + i) d.push([]);
            fila.forEach((v, j) => { d[f - 1 + i][c - 1 + j] = typeof v === 'string' && v.startsWith("'") ? v.slice(1) : v; });
          });
          return this;
        },
        setNumberFormats() { return this; },
        setFontWeight() { return this; },
      };
    },
    getLastColumn() { const d = datos(); return d.reduce((m, f) => Math.max(m, f.length), 0); },
    setFrozenRows() {},
    getMaxRows: () => Math.max(1000, datos().length),
  };
  return h;
}
const ss = {
  getSheetByName: (n) => (libro.hojas[n] ? hojaObj(n) : null),
  insertSheet: (n) => { libro.hojas[n] = []; libro.orden.push(n); return hojaObj(n); },
  getSheets: () => libro.orden.map(hojaObj),
  deleteSheet: (h) => { delete libro.hojas[h.getName()]; libro.orden = libro.orden.filter((x) => x !== h.getName()); },
  getSpreadsheetTimeZone: () => ZONA,
};

function formatDate(fecha, zona, formato) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(fecha).map((x) => [x.type, x.value]));
  return formato.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second);
}

// Imitación de CacheService (la memoria rápida de Google). Se cuenta cuántas veces se usa
// la planilla para poder medir la mejora.
const cacheMapa = new Map();
const memoriaRapida = {
  get: (k) => (cacheMapa.has(k) ? cacheMapa.get(k) : null),
  getAll: (ks) => Object.fromEntries(ks.filter((k) => cacheMapa.has(k)).map((k) => [k, cacheMapa.get(k)])),
  put: (k, v) => { if (typeof v !== 'string' || v.length > 100000) throw new Error('valor de caché inválido'); cacheMapa.set(k, v); },
  putAll: (o) => { for (const [k, v] of Object.entries(o)) memoriaRapida.put(k, v); },
  remove: (k) => cacheMapa.delete(k),
  removeAll: (ks) => ks.forEach((k) => cacheMapa.delete(k)),
};
const contadorHoja = { lecturas: 0, escrituras: 0 };

const contexto = vm.createContext({
  console,
  SpreadsheetApp: { getActive: () => ss, flush: () => guardar() },
  Session: { getScriptTimeZone: () => ZONA },
  Utilities: {
    formatDate,
    getUuid: () => crypto.randomUUID(),
    computeHmacSha256Signature: (valor, clave) => [...crypto.createHmac('sha256', clave).update(valor).digest()].map((b) => (b > 127 ? b - 256 : b)),
  },
  PropertiesService: {
    getScriptProperties: () => ({
      getProperty: (k) => (k in libro.props ? libro.props[k] : null),
      setProperty: (k, v) => { libro.props[k] = String(v); guardar(); },
      deleteProperty: (k) => { delete libro.props[k]; guardar(); },
      getProperties: () => ({ ...libro.props }),
    }),
  },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
  CacheService: { getScriptCache: () => memoriaRapida },
  HtmlService: {},
});
vm.runInContext(fs.readFileSync(path.join(RAIZ, 'Codigo.gs'), 'utf8'), contexto, { filename: 'Codigo.gs' });
vm.runInContext('instalarHojas_();', contexto);
guardar();

function llamar(args) {
  vm.runInContext('_t = {}; _hojas = {}; _sesionCache = {}; _lock = null; _zona = null;', contexto); // en Google cada llamada empieza de cero
  return contexto.api(...args);
}

const SHIM = `<script>
window.google = { script: { get run() {
  let ok = () => {}, mal = () => {};
  const r = { withSuccessHandler(f) { ok = f; return r; }, withFailureHandler(f) { mal = f; return r; },
    api(...args) { fetch('/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) }).then((x) => x.text()).then(ok).catch(mal); } };
  return r; } } };
</script>`;

http.createServer((req, res) => {
  if (req.url === '/limpiar') {
    cacheMapa.clear();
    res.writeHead(200); return res.end('ok');
  }
  if (req.url === '/contador') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(contadorHoja));
  }
  if (req.method === 'POST' && req.url === '/run') {
    let cuerpo = '';
    req.on('data', (c) => { cuerpo += c; });
    req.on('end', () => {
      let salida;
      try { salida = llamar(JSON.parse(cuerpo)); } catch (e) { console.error(e); res.writeHead(500); return res.end(String(e)); }
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      setTimeout(() => res.end(salida), Number(process.env.SIM_DEMORA) || 0); // SIM_DEMORA imita la demora de Google
    });
    return;
  }
  if (req.url === '/' || req.url.startsWith('/?') || req.url.startsWith('/#')) {
    const html = fs.readFileSync(path.join(RAIZ, 'Index.html'), 'utf8').replace('</head>', SHIM + '\n</head>');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(html);
  }
  res.writeHead(404); res.end('No encontrado');
}).listen(PUERTO, () => console.log(`Simulador en http://localhost:${PUERTO}  (datos: ${DATOS})`));

module.exports = { llamar };
