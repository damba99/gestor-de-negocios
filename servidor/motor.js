// Motor de la versión con base de datos SQLite.
// Usa la MISMA lógica de negocio que la versión de Google (apps-script/Codigo.gs),
// pero los datos se guardan en un archivo SQLite en vez de una planilla.
// SQLite viene incluido en Node.js 22.13 o superior: no hay que instalar nada.
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const ZONA = 'America/Argentina/Buenos_Aires';

function formatDate(fecha, zona, formato) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: zona || ZONA, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(fecha).map((x) => [x.type, x.value]));
  return formato.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day)
    .replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second);
}

function crearMotor(archivoDb) {
  fs.mkdirSync(path.dirname(archivoDb), { recursive: true });
  const db = new DatabaseSync(archivoDb);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec('CREATE TABLE IF NOT EXISTS _propiedades (clave TEXT PRIMARY KEY, valor TEXT)');

  const sinCache = { get: () => null, getAll: () => ({}), put() {}, putAll() {}, remove() {}, removeAll() {} };
  const contexto = vm.createContext({
    console,
    Session: { getScriptTimeZone: () => ZONA },
    Utilities: {
      formatDate,
      getUuid: () => crypto.randomUUID(),
      computeHmacSha256Signature: (valor, clave) =>
        [...crypto.createHmac('sha256', clave).update(valor).digest()].map((b) => (b > 127 ? b - 256 : b)),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => { const r = db.prepare('SELECT valor FROM _propiedades WHERE clave = ?').get(k); return r ? r.valor : null; },
        setProperty: (k, v) => { db.prepare('INSERT INTO _propiedades (clave, valor) VALUES (?, ?) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor').run(k, String(v)); },
        deleteProperty: (k) => { db.prepare('DELETE FROM _propiedades WHERE clave = ?').run(k); },
        getProperties: () => Object.fromEntries(db.prepare('SELECT clave, valor FROM _propiedades').all().map((r) => [r.clave, r.valor])),
      }),
    },
    // Node atiende un pedido por vez, así que no hace falta bloquear ni usar memoria rápida.
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    CacheService: { getScriptCache: () => sinCache },
    SpreadsheetApp: { flush() {} },
    HtmlService: {},
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Codigo.gs'), 'utf8'), contexto, { filename: 'Codigo.gs' });

  // Una tabla SQLite por cada hoja, con las mismas columnas. Si una versión nueva agrega columnas, se suman solas.
  const ESQUEMA = vm.runInContext('ESQUEMA', contexto);
  const NUMERICA = vm.runInContext('COLUMNA_NUMERICA', contexto);
  for (const [tabla, cols] of Object.entries(ESQUEMA)) {
    const tipo = (c) => (NUMERICA.test(c) ? 'NUMERIC' : 'TEXT');
    db.exec(`CREATE TABLE IF NOT EXISTS "${tabla}" (${cols.map((c) => `"${c}" ${tipo(c)}`).join(', ')})`);
    const existentes = db.prepare(`PRAGMA table_info("${tabla}")`).all().map((r) => r.name);
    for (const c of cols) if (!existentes.includes(c)) db.exec(`ALTER TABLE "${tabla}" ADD COLUMN "${c}" ${tipo(c)}`);
    if (cols[0] === 'id') db.exec(`CREATE INDEX IF NOT EXISTS "ix_${tabla}_id" ON "${tabla}" (id)`);
  }

  const sentencias = {};
  const preparar = (sql) => sentencias[sql] || (sentencias[sql] = db.prepare(sql));
  const limpio = (v) => (v === undefined ? null : v);
  contexto.__db = {
    leer(tabla) {
      const cols = ESQUEMA[tabla];
      return preparar(`SELECT rowid AS __r, ${cols.map((c) => `"${c}"`).join(', ')} FROM "${tabla}" ORDER BY rowid`).all()
        .map((r) => [r.__r, ...cols.map((c) => r[c])]);
    },
    insertar(tabla, valores) {
      const cols = ESQUEMA[tabla];
      const r = preparar(`INSERT INTO "${tabla}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...valores.map(limpio));
      return Number(r.lastInsertRowid);
    },
    actualizar(tabla, rowid, valores) {
      const cols = ESQUEMA[tabla];
      preparar(`UPDATE "${tabla}" SET ${cols.map((c) => `"${c}" = ?`).join(', ')} WHERE rowid = ?`).run(...valores.map(limpio), rowid);
    },
    transaccion(fn) {
      db.exec('BEGIN');
      try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };

  // Reemplaza solo la capa de acceso a datos de Codigo.gs; todo lo demás queda igual.
  vm.runInContext(`
    precargar_ = function (nombres) { nombres.forEach(function (n) { leer_(n); }); };

    leer_ = function (nombre) {
      var t = estado_t_(nombre);
      if (!t.filas) {
        var cols = ESQUEMA[nombre], max = 0;
        t.filas = __db.leer(nombre).map(function (r, i) {
          var o = { _i: i, _rowid: r[0] };
          for (var j = 0; j < cols.length; j++) o[cols[j]] = convertir_(cols[j], r[j + 1]);
          if (cols[0] === 'id' && o.id > max) max = o.id;
          return o;
        });
        t.base = t.filas.length;
        t.meta = { n: t.filas.length, max: max };
      }
      return t.filas;
    };

    metaDe_ = function (nombre) { leer_(nombre); return estado_t_(nombre).meta; };

    // Todo lo que cambia una acción se guarda junto: si algo falla, no se guarda nada.
    guardarCambios_ = function () {
      __db.transaccion(function () {
        for (var nombre in _t) {
          var t = _t[nombre], cols = ESQUEMA[nombre];
          var valores = function (o) { return cols.map(function (c) { return o[c]; }); };
          Object.keys(t.sucias).forEach(function (i) { var o = t.filas[i]; __db.actualizar(nombre, o._rowid, valores(o)); });
          t.nuevas.forEach(function (o) { o._rowid = __db.insertar(nombre, valores(o)); });
          t.sucias = {};
          t.nuevas = [];
          t.base = t.filas ? t.filas.length : 0;
        }
      });
    };

    instalarHojas_ = function () {};
    limpiarCache = function () {};
    borrarCacheTabla_ = function () {};

    // Reloj que se puede fijar (lo usan los datos de ejemplo para repartir ventas en el mes).
    var __relojFijo = null, __ahoraReal = ahora_;
    ahora_ = function () { return __relojFijo || __ahoraReal(); };
  `, contexto);

  return {
    /** Ejecuta una acción como lo haría Google: devuelve el mismo texto JSON. */
    llamar(accion, token, datos) {
      vm.runInContext('_t = {}; _hojas = {}; _sesionCache = {}; _lock = null; _zona = null;', contexto);
      return contexto.api(accion, token, datos);
    },
    /** Fija la fecha y hora que usará la próxima acción ("yyyy-MM-dd HH:mm:ss"), o null para la hora real. */
    fijarReloj(fecha) { contexto.__relojFijo = fecha; vm.runInContext('__relojFijo = this.__relojFijo;', contexto); },
    cerrar() { db.close(); },
    db,
  };
}

module.exports = { crearMotor };
