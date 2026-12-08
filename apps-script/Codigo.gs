/**
 * GESTOR DE NEGOCIOS — parte del servidor (Google Apps Script).
 * Todos los datos se guardan en las hojas de esta misma planilla de Google.
 * No hace falta tocar nada de este archivo para usar la app.
 */

var METODOS = ['Efectivo', 'Tarjeta de débito', 'Tarjeta de crédito', 'Transferencia', 'Otro'];
var GENEROS = ['Hombre', 'Mujer', 'Unisex'];
var DIAS_SESION = 30;

// Cada hoja de la planilla y sus columnas.
var ESQUEMA = {
  Config: ['clave', 'valor'],
  Sucursales: ['id', 'nombre', 'direccion', 'telefono', 'activo', 'creado'],
  Usuarios: ['id', 'nombre', 'usuario', 'clave', 'rol', 'sucursal_id', 'activo', 'creado'],
  Clientes: ['id', 'nombre', 'telefono', 'email', 'direccion', 'notas', 'activo', 'creado'],
  Proveedores: ['id', 'nombre', 'contacto', 'telefono', 'email', 'direccion', 'notas', 'activo', 'creado'],
  Productos: ['id', 'codigo', 'nombre', 'descripcion', 'categoria', 'genero', 'es_replica', 'replica_de', 'marca', 'ml',
    'precio_costo', 'precio_venta', 'stock_minimo', 'proveedor_id', 'activo', 'creado'],
  Stock: ['producto_id', 'sucursal_id', 'cantidad'],
  MovimientosStock: ['id', 'fecha', 'producto_id', 'sucursal_id', 'cantidad', 'tipo', 'detalle', 'usuario_id'],
  Ventas: ['id', 'fecha', 'sucursal_id', 'usuario_id', 'cliente_id', 'subtotal', 'descuento', 'total', 'costo_total',
    'metodo_pago', 'notas', 'anulada', 'anulada_por', 'anulada_fecha', 'pagos'],
  VentaItems: ['id', 'venta_id', 'producto_id', 'nombre', 'cantidad', 'precio', 'costo', 'subtotal'],
  Compras: ['id', 'fecha', 'sucursal_id', 'usuario_id', 'proveedor_id', 'total', 'metodo_pago', 'notas'],
  CompraItems: ['id', 'compra_id', 'producto_id', 'nombre', 'cantidad', 'costo', 'subtotal'],
  CajaTurnos: ['id', 'sucursal_id', 'usuario_apertura', 'fecha_apertura', 'monto_inicial', 'usuario_cierre', 'fecha_cierre',
    'monto_esperado', 'monto_contado', 'diferencia', 'notas', 'abierta'],
  CajaMovimientos: ['id', 'fecha', 'sucursal_id', 'usuario_id', 'tipo', 'origen', 'concepto', 'monto', 'metodo_pago',
    'venta_id', 'compra_id']
};

var COLUMNA_NUMERICA = /^(id|.*_id|activo|es_replica|ml|precio_.*|stock_minimo|cantidad|subtotal|descuento|total|costo.*|monto.*|anulada|abierta|diferencia|usuario_apertura|usuario_cierre|anulada_por)$/;
var ID_OPCIONAL = /^(.*_id|ml|usuario_apertura|usuario_cierre|anulada_por|monto_esperado|monto_contado|diferencia)$/;

// =====================================================================
// Entrada de la aplicación web
// =====================================================================

function doGet() {
  instalarHojas_();
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle(config_('negocio', 'Gestor de negocios'))
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** Puede ejecutarse a mano desde el editor para crear las hojas. */
function instalar() {
  instalarHojas_();
}

var ACCIONES = {
  estado: { publico: true, fn: estado_ },
  configurar: { publico: true, escribe: true, fn: configurar_ },
  ingresar: { publico: true, escribe: true, fn: ingresar_ },
  salir: { fn: salir_ },
  yo: { fn: yo_ },
  cambiarSucursal: { admin: true, fn: cambiarSucursal_ },
  guardarNegocio: { admin: true, escribe: true, fn: guardarNegocio_ },

  listar: { fn: listar_ },
  guardar: { escribe: true, fn: guardar_ },

  usuarios: { admin: true, fn: listarUsuarios_ },
  guardarUsuario: { admin: true, escribe: true, fn: guardarUsuario_ },

  productos: { fn: listarProductos_ },
  guardarProducto: { admin: true, escribe: true, fn: guardarProducto_ },

  inventario: { fn: inventario_ },
  ajustarStock: { admin: true, escribe: true, fn: ajustarStock_ },
  transferirStock: { admin: true, escribe: true, fn: transferirStock_ },
  movimientosStock: { fn: movimientosStock_ },

  vender: { escribe: true, fn: vender_ },
  ventas: { fn: listarVentas_ },
  venta: { fn: verVenta_ },
  anularVenta: { admin: true, escribe: true, fn: anularVenta_ },

  comprar: { admin: true, escribe: true, fn: comprar_ },
  compras: { admin: true, fn: listarCompras_ },
  compra: { admin: true, fn: verCompra_ },

  caja: { fn: caja_ },
  abrirCaja: { escribe: true, fn: abrirCaja_ },
  cerrarCaja: { escribe: true, fn: cerrarCaja_ },
  movimientoCaja: { escribe: true, fn: movimientoCajaManual_ },
  historialCaja: { fn: historialCaja_ },

  tablero: { admin: true, fn: tablero_ }
};

/** Única función que llama la pantalla. Devuelve texto JSON. */
function api(accion, token, datos) {
  try {
    var a = ACCIONES[accion];
    if (!a) throw aviso_('Acción desconocida.');
    var lock = null;
    if (a.escribe) {
      lock = LockService.getScriptLock();
      if (!lock.tryLock(30000)) throw aviso_('El sistema está ocupado. Intente de nuevo en unos segundos.');
    }
    try {
      var ctx = a.publico ? {} : sesion_(token);
      if (a.admin && !ctx.esAdmin) throw aviso_('Solo un administrador puede hacer esto.');
      var r = a.fn(datos || {}, ctx);
      if (a.escribe) SpreadsheetApp.flush();
      return JSON.stringify({ ok: true, data: r === undefined ? null : r });
    } finally {
      if (lock) lock.releaseLock();
    }
  } catch (e) {
    if (e && e.aviso) return JSON.stringify({ ok: false, error: e.message, sesion: !!e.sesion });
    console.error(e && e.stack ? e.stack : e);
    return JSON.stringify({ ok: false, error: 'Ocurrió un error inesperado: ' + (e && e.message ? e.message : e) });
  }
}

// =====================================================================
// Utilidades
// =====================================================================

function aviso_(mensaje) {
  var e = new Error(mensaje);
  e.aviso = true;
  return e;
}

function texto_(v) { return v === undefined || v === null ? '' : String(v).trim(); }
function numero_(v) { var n = Number(String(v === undefined || v === null ? '' : v).replace(',', '.')); return isFinite(n) ? n : 0; }
function entero_(v) { return Math.trunc(numero_(v)); }
function idONull_(v) { var n = entero_(v); return n > 0 ? n : null; }
function redondear_(n) { return Math.round(n * 100) / 100; }
function zona_() { return SpreadsheetApp.getActive().getSpreadsheetTimeZone() || Session.getScriptTimeZone(); }
function ahora_() { return Utilities.formatDate(new Date(), zona_(), 'yyyy-MM-dd HH:mm:ss'); }
function hoy_() { return Utilities.formatDate(new Date(), zona_(), 'yyyy-MM-dd'); }
function metodoValido_(m) { return METODOS.indexOf(m) >= 0 ? m : 'Efectivo'; }
function fechaValida_(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || ''); }

function rango_(d) {
  var h = hoy_();
  var desde = fechaValida_(d.desde) ? d.desde : h;
  var hasta = fechaValida_(d.hasta) ? d.hasta : h;
  return { desde: desde, hasta: hasta, incluye: function (fecha) { var f = String(fecha).slice(0, 10); return f >= desde && f <= hasta; } };
}

function porId_(lista) {
  var m = {};
  for (var i = 0; i < lista.length; i++) m[lista[i].id] = lista[i];
  return m;
}

function hex_(bytes) {
  return bytes.map(function (b) { var v = (b < 0 ? b + 256 : b).toString(16); return v.length === 1 ? '0' + v : v; }).join('');
}

function hash_(clave, sal) {
  var h = clave;
  for (var i = 0; i < 100; i++) h = hex_(Utilities.computeHmacSha256Signature(h, sal));
  return h;
}

function hashClave_(clave) {
  var sal = Utilities.getUuid().replace(/-/g, '');
  return sal + ':' + hash_(String(clave), sal);
}

function verificarClave_(clave, guardada) {
  var p = String(guardada).split(':');
  return p.length === 2 && hash_(String(clave), p[0]) === p[1];
}

// =====================================================================
// Acceso a las hojas (la "base de datos")
// =====================================================================

var _cache = {};

function instalarHojas_() {
  for (var nombre in ESQUEMA) {
    var h = hoja_(nombre);
    // Si una versión nueva agrega columnas al final, completa los títulos.
    var cols = ESQUEMA[nombre];
    if (h.getLastColumn && h.getLastColumn() < cols.length) h.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
  }
  var ss = SpreadsheetApp.getActive();
  var sobrante = ss.getSheetByName('Hoja 1') || ss.getSheetByName('Sheet1') || ss.getSheetByName('Hoja1');
  if (sobrante && ss.getSheets().length > 1 && sobrante.getLastRow() === 0) ss.deleteSheet(sobrante);
}

function hoja_(nombre) {
  var ss = SpreadsheetApp.getActive();
  var h = ss.getSheetByName(nombre);
  if (!h) {
    var cols = ESQUEMA[nombre];
    h = ss.insertSheet(nombre);
    h.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
    h.setFrozenRows(1);
  }
  return h;
}

function convertir_(col, v) {
  if (COLUMNA_NUMERICA.test(col)) {
    if (v === '' || v === null || v === undefined) return ID_OPCIONAL.test(col) ? null : 0;
    var n = Number(v);
    return isFinite(n) ? n : 0;
  }
  if (v instanceof Date) return Utilities.formatDate(v, zona_(), 'yyyy-MM-dd HH:mm:ss');
  return v === null || v === undefined ? '' : String(v);
}

function aCelda_(col, v) {
  if (COLUMNA_NUMERICA.test(col)) return v === null || v === undefined || v === '' ? '' : Number(v);
  var s = v === null || v === undefined ? '' : String(v);
  // Evita que un texto que empieza con = + - @ se tome como fórmula.
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function formatos_(cols) {
  return cols.map(function (c) {
    if (!COLUMNA_NUMERICA.test(c)) return '@';
    return /precio|subtotal|descuento|total|costo|monto|diferencia/.test(c) ? '#,##0.00' : '0';
  });
}

function leer_(nombre) {
  if (_cache[nombre]) return _cache[nombre];
  var h = hoja_(nombre);
  var cols = ESQUEMA[nombre];
  var n = h.getLastRow() - 1;
  var valores = n > 0 ? h.getRange(2, 1, n, cols.length).getValues() : [];
  var filas = [];
  for (var i = 0; i < valores.length; i++) {
    var o = { _fila: i + 2 };
    for (var j = 0; j < cols.length; j++) o[cols[j]] = convertir_(cols[j], valores[i][j]);
    filas.push(o);
  }
  _cache[nombre] = filas;
  return filas;
}

function buscar_(nombre, id) {
  var filas = leer_(nombre);
  for (var i = 0; i < filas.length; i++) if (filas[i].id === id) return filas[i];
  return null;
}

/** Agrega filas nuevas. Si la hoja tiene "id", lo asigna solo. */
function insertar_(nombre, objetos) {
  if (!objetos.length) return objetos;
  var filas = leer_(nombre);
  var cols = ESQUEMA[nombre];
  var h = hoja_(nombre);
  if (cols[0] === 'id') {
    var max = 0;
    for (var i = 0; i < filas.length; i++) if (filas[i].id > max) max = filas[i].id;
    for (var k = 0; k < objetos.length; k++) objetos[k].id = ++max;
  }
  var inicio = Math.max(h.getLastRow(), 1) + 1;
  var matriz = objetos.map(function (o) { return cols.map(function (c) { return aCelda_(c, o[c]); }); });
  var rango = h.getRange(inicio, 1, objetos.length, cols.length);
  rango.setNumberFormats(objetos.map(function () { return formatos_(cols); }));
  rango.setValues(matriz);
  for (var m = 0; m < objetos.length; m++) {
    var copia = { _fila: inicio + m };
    for (var c = 0; c < cols.length; c++) copia[cols[c]] = objetos[m][cols[c]] === undefined ? convertir_(cols[c], '') : objetos[m][cols[c]];
    filas.push(copia);
    objetos[m]._fila = copia._fila;
  }
  return objetos;
}

/** Guarda los cambios de una fila que ya existe (obj debe venir de leer_). */
function actualizar_(nombre, obj) {
  var cols = ESQUEMA[nombre];
  var rango = hoja_(nombre).getRange(obj._fila, 1, 1, cols.length);
  rango.setNumberFormats([formatos_(cols)]);
  rango.setValues([cols.map(function (c) { return aCelda_(c, obj[c]); })]);
}

function config_(clave, porDefecto) {
  var filas = leer_('Config');
  for (var i = 0; i < filas.length; i++) if (filas[i].clave === clave) return filas[i].valor;
  return porDefecto;
}

function guardarConfig_(clave, valor) {
  var filas = leer_('Config');
  for (var i = 0; i < filas.length; i++) {
    if (filas[i].clave === clave) { filas[i].valor = valor; actualizar_('Config', filas[i]); return; }
  }
  insertar_('Config', [{ clave: clave, valor: valor }]);
}

// =====================================================================
// Sesiones y acceso
// =====================================================================

function sesion_(token) {
  var props = PropertiesService.getScriptProperties();
  var raw = token ? props.getProperty('s_' + token) : null;
  var vencida = aviso_('Su sesión terminó. Vuelva a ingresar.');
  vencida.sesion = true;
  if (!raw) throw vencida;
  var s = JSON.parse(raw);
  if (s.e < Date.now()) { props.deleteProperty('s_' + token); throw vencida; }
  var u = buscar_('Usuarios', s.u);
  if (!u || !u.activo) throw vencida;
  var esAdmin = u.rol === 'admin';
  var suc = esAdmin ? (s.s || u.sucursal_id) : u.sucursal_id;
  var fila = buscar_('Sucursales', suc);
  if (!fila || !fila.activo) {
    var activas = leer_('Sucursales').filter(function (x) { return x.activo; });
    suc = activas.length ? activas[0].id : null;
  }
  return {
    token: token,
    usuario: { id: u.id, nombre: u.nombre, usuario: u.usuario, rol: u.rol, sucursal_id: u.sucursal_id },
    esAdmin: esAdmin,
    sucursalId: suc
  };
}

function crearSesion_(usuarioId, sucursalId) {
  var props = PropertiesService.getScriptProperties();
  var todas = props.getProperties();
  for (var k in todas) {
    if (k.indexOf('s_') === 0) {
      try { if (JSON.parse(todas[k]).e < Date.now()) props.deleteProperty(k); } catch (e) { props.deleteProperty(k); }
    }
  }
  var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  props.setProperty('s_' + token, JSON.stringify({ u: usuarioId, s: sucursalId, e: Date.now() + DIAS_SESION * 86400000 }));
  return token;
}

function necesitaSucursal_(ctx) {
  if (!ctx.sucursalId) throw aviso_('Primero hay que crear una sucursal.');
  return ctx.sucursalId;
}

/** El administrador puede filtrar por cualquier sucursal o "todas"; el vendedor ve solo la suya. */
function sucursalFiltro_(d, ctx) {
  if (!ctx.esAdmin) return ctx.sucursalId;
  if (!d.sucursal || d.sucursal === 'todas') return null;
  return idONull_(d.sucursal);
}

function estado_() {
  return { configurado: leer_('Usuarios').length > 0, negocio: config_('negocio', 'Mi negocio') };
}

function configurar_(d) {
  if (leer_('Usuarios').length > 0) throw aviso_('El sistema ya está configurado. Ingrese con su usuario.');
  var nombre = texto_(d.nombre);
  var usuario = texto_(d.usuario).toLowerCase();
  var clave = String(d.clave || '');
  if (!nombre || !usuario) throw aviso_('Complete su nombre y un nombre de usuario.');
  if (!/^[a-z0-9._-]+$/.test(usuario)) throw aviso_('El usuario solo puede tener letras, números, puntos y guiones (sin espacios ni tildes).');
  if (clave.length < 4) throw aviso_('La contraseña debe tener al menos 4 caracteres.');
  guardarConfig_('negocio', texto_(d.negocio) || 'Mi negocio');
  var suc = insertar_('Sucursales', [{ nombre: texto_(d.sucursal) || 'Sucursal principal', direccion: '', telefono: '', activo: 1, creado: ahora_() }])[0];
  var u = insertar_('Usuarios', [{ nombre: nombre, usuario: usuario, clave: hashClave_(clave), rol: 'admin', sucursal_id: suc.id, activo: 1, creado: ahora_() }])[0];
  return { token: crearSesion_(u.id, suc.id) };
}

function ingresar_(d) {
  var usuario = texto_(d.usuario).toLowerCase();
  var u = leer_('Usuarios').filter(function (x) { return String(x.usuario).toLowerCase() === usuario && x.activo; })[0];
  if (!u || !verificarClave_(d.clave || '', u.clave)) throw aviso_('Usuario o contraseña incorrectos.');
  return { token: crearSesion_(u.id, u.sucursal_id) };
}

function salir_(d, ctx) {
  PropertiesService.getScriptProperties().deleteProperty('s_' + ctx.token);
  return true;
}

function yo_(d, ctx) {
  return {
    usuario: ctx.usuario,
    esAdmin: ctx.esAdmin,
    sucursalId: ctx.sucursalId,
    sucursales: leer_('Sucursales').filter(function (s) { return s.activo; }).map(function (s) { return { id: s.id, nombre: s.nombre }; }),
    negocio: config_('negocio', 'Mi negocio'),
    metodos: METODOS
  };
}

function cambiarSucursal_(d, ctx) {
  var id = idONull_(d.sucursal_id);
  var s = buscar_('Sucursales', id);
  if (!s || !s.activo) throw aviso_('Sucursal no encontrada.');
  var props = PropertiesService.getScriptProperties();
  var datos = JSON.parse(props.getProperty('s_' + ctx.token));
  datos.s = id;
  props.setProperty('s_' + ctx.token, JSON.stringify(datos));
  return true;
}

function guardarNegocio_(d) {
  var nombre = texto_(d.negocio);
  if (!nombre) throw aviso_('Escriba el nombre del negocio.');
  guardarConfig_('negocio', nombre);
  return true;
}

// =====================================================================
// Clientes, proveedores y sucursales
// =====================================================================

var TABLAS_SIMPLES = {
  clientes: { hoja: 'Clientes', campos: ['nombre', 'telefono', 'email', 'direccion', 'notas'], soloAdmin: false },
  proveedores: { hoja: 'Proveedores', campos: ['nombre', 'contacto', 'telefono', 'email', 'direccion', 'notas'], soloAdmin: true },
  sucursales: { hoja: 'Sucursales', campos: ['nombre', 'direccion', 'telefono'], soloAdmin: true }
};

function tablaSimple_(nombre) {
  var t = TABLAS_SIMPLES[nombre];
  if (!t) throw aviso_('Lista desconocida.');
  return t;
}

function ordenarPorNombre_(a, b) {
  if (a.activo !== b.activo) return b.activo - a.activo;
  return String(a.nombre).localeCompare(String(b.nombre), 'es', { sensitivity: 'base' });
}

function limpiarFila_(f) {
  var o = {};
  for (var k in f) if (k !== '_fila' && k !== 'clave') o[k] = f[k];
  return o;
}

function listar_(d) {
  var t = tablaSimple_(d.tabla);
  return leer_(t.hoja).filter(function (f) { return d.todos || f.activo; }).sort(ordenarPorNombre_).map(limpiarFila_);
}

function guardar_(d, ctx) {
  var t = tablaSimple_(d.tabla);
  if (t.soloAdmin && !ctx.esAdmin) throw aviso_('Solo un administrador puede hacer esto.');
  var datos = d.datos || {};
  var nombre = texto_(datos.nombre);
  if (!nombre) throw aviso_('El nombre es obligatorio.');
  var id = idONull_(datos.id);
  var fila = id ? buscar_(t.hoja, id) : null;
  if (id && !fila) throw aviso_('No se encontró el registro.');
  if (!fila) fila = { activo: 1, creado: ahora_() };
  for (var i = 0; i < t.campos.length; i++) fila[t.campos[i]] = texto_(datos[t.campos[i]]);
  fila.activo = datos.activo === undefined || datos.activo ? 1 : 0;
  if (fila._fila) actualizar_(t.hoja, fila); else insertar_(t.hoja, [fila]);
  return limpiarFila_(fila);
}

// =====================================================================
// Usuarios
// =====================================================================

function listarUsuarios_() {
  var sucs = porId_(leer_('Sucursales'));
  return leer_('Usuarios').slice().sort(ordenarPorNombre_).map(function (u) {
    var o = limpiarFila_(u);
    o.sucursal = sucs[u.sucursal_id] ? sucs[u.sucursal_id].nombre : '';
    return o;
  });
}

function guardarUsuario_(d, ctx) {
  var id = idONull_(d.id);
  var nombre = texto_(d.nombre);
  var usuario = texto_(d.usuario).toLowerCase();
  var rol = d.rol === 'admin' ? 'admin' : 'vendedor';
  var sucursalId = idONull_(d.sucursal_id);
  var clave = String(d.clave || '');
  var activo = d.activo === undefined || d.activo ? 1 : 0;
  if (!nombre || !usuario) throw aviso_('Complete el nombre y el usuario.');
  if (!/^[a-z0-9._-]+$/.test(usuario)) throw aviso_('El usuario solo puede tener letras, números, puntos y guiones (sin espacios ni tildes).');
  if (!sucursalId) throw aviso_('Elija la sucursal donde trabaja.');
  if ((!id || clave) && clave.length < 4) throw aviso_('La contraseña debe tener al menos 4 caracteres.');
  var otro = leer_('Usuarios').filter(function (u) { return String(u.usuario).toLowerCase() === usuario; })[0];
  if (otro && otro.id !== id) throw aviso_('Ya existe alguien con ese usuario. Elija otro.');
  if (id === ctx.usuario.id && (!activo || rol !== 'admin')) throw aviso_('No puede quitarse a sí mismo el permiso de administrador.');
  var fila = id ? buscar_('Usuarios', id) : { creado: ahora_() };
  if (!fila) throw aviso_('Usuario no encontrado.');
  fila.nombre = nombre; fila.usuario = usuario; fila.rol = rol; fila.sucursal_id = sucursalId; fila.activo = activo;
  if (clave) fila.clave = hashClave_(clave);
  if (fila._fila) actualizar_('Usuarios', fila); else insertar_('Usuarios', [fila]);
  return true;
}

// =====================================================================
// Productos y stock
// =====================================================================

function stockFila_(productoId, sucursalId) {
  var filas = leer_('Stock');
  for (var i = 0; i < filas.length; i++) if (filas[i].producto_id === productoId && filas[i].sucursal_id === sucursalId) return filas[i];
  return null;
}

function stockDe_(productoId, sucursalId) {
  var f = stockFila_(productoId, sucursalId);
  return f ? f.cantidad : 0;
}

/** Suma (o resta) unidades y anota el movimiento en "lote" para guardarlo todo junto. */
function cambiarStock_(productoId, sucursalId, delta, tipo, detalle, usuarioId, lote) {
  var f = stockFila_(productoId, sucursalId);
  if (f) { f.cantidad += delta; actualizar_('Stock', f); }
  else insertar_('Stock', [{ producto_id: productoId, sucursal_id: sucursalId, cantidad: delta }]);
  lote.push({ fecha: ahora_(), producto_id: productoId, sucursal_id: sucursalId, cantidad: delta, tipo: tipo, detalle: detalle, usuario_id: usuarioId });
}

function listarProductos_(d, ctx) {
  var suc = ctx.sucursalId;
  var provs = porId_(leer_('Proveedores'));
  var totales = {};
  var aqui = {};
  leer_('Stock').forEach(function (s) {
    totales[s.producto_id] = (totales[s.producto_id] || 0) + s.cantidad;
    if (s.sucursal_id === suc) aqui[s.producto_id] = s.cantidad;
  });
  return leer_('Productos').filter(function (p) { return d.todos || p.activo; }).sort(ordenarPorNombre_).map(function (p) {
    var o = limpiarFila_(p);
    o.stock = aqui[p.id] || 0;
    o.stock_total = totales[p.id] || 0;
    o.proveedor = provs[p.proveedor_id] ? provs[p.proveedor_id].nombre : '';
    return o;
  });
}

function guardarProducto_(d, ctx) {
  var id = idONull_(d.id);
  var datos = {
    codigo: texto_(d.codigo),
    nombre: texto_(d.nombre),
    descripcion: texto_(d.descripcion),
    categoria: texto_(d.categoria) || 'Perfume',
    genero: GENEROS.indexOf(d.genero) >= 0 ? d.genero : '',
    es_replica: d.es_replica ? 1 : 0,
    replica_de: d.es_replica ? texto_(d.replica_de) : '',
    marca: texto_(d.marca),
    ml: idONull_(d.ml),
    precio_costo: Math.max(0, redondear_(numero_(d.precio_costo))),
    precio_venta: Math.max(0, redondear_(numero_(d.precio_venta))),
    stock_minimo: Math.max(0, entero_(d.stock_minimo)),
    proveedor_id: idONull_(d.proveedor_id),
    activo: d.activo === undefined || d.activo ? 1 : 0
  };
  if (!datos.nombre) throw aviso_('El nombre del producto es obligatorio.');
  if (datos.categoria === 'Perfume' && !datos.genero) throw aviso_('Elija si el perfume es para Hombre, Mujer o Unisex.');
  if (datos.es_replica && !datos.replica_de) throw aviso_('Indique de qué perfume es réplica.');
  var fila = id ? buscar_('Productos', id) : { creado: ahora_() };
  if (!fila) throw aviso_('Producto no encontrado.');
  for (var k in datos) fila[k] = datos[k];
  if (fila._fila) {
    actualizar_('Productos', fila);
  } else {
    insertar_('Productos', [fila]);
    var inicial = Math.max(0, entero_(d.stock_inicial));
    if (inicial > 0 && ctx.sucursalId) {
      var lote = [];
      cambiarStock_(fila.id, ctx.sucursalId, inicial, 'inicial', 'Stock inicial', ctx.usuario.id, lote);
      insertar_('MovimientosStock', lote);
    }
  }
  return { id: fila.id };
}

function inventario_(d, ctx) {
  var sucursales = leer_('Sucursales').filter(function (s) { return s.activo && (ctx.esAdmin || s.id === ctx.sucursalId); })
    .sort(ordenarPorNombre_).map(function (s) { return { id: s.id, nombre: s.nombre }; });
  var mapa = {};
  leer_('Stock').forEach(function (s) { (mapa[s.producto_id] = mapa[s.producto_id] || {})[s.sucursal_id] = s.cantidad; });
  var productos = leer_('Productos').filter(function (p) { return p.activo; }).sort(ordenarPorNombre_).map(function (p) {
    var o = { id: p.id, codigo: p.codigo, nombre: p.nombre, genero: p.genero, es_replica: p.es_replica, replica_de: p.replica_de,
      ml: p.ml, stock_minimo: p.stock_minimo, precio_venta: p.precio_venta, precio_costo: p.precio_costo, stocks: {}, total: 0 };
    sucursales.forEach(function (s) { o.stocks[s.id] = (mapa[p.id] && mapa[p.id][s.id]) || 0; o.total += o.stocks[s.id]; });
    return o;
  });
  return { sucursales: sucursales, productos: productos };
}

function ajustarStock_(d, ctx) {
  var pid = idONull_(d.producto_id);
  var sid = idONull_(d.sucursal_id) || ctx.sucursalId;
  var nueva = entero_(d.cantidad);
  if (!pid || !sid) throw aviso_('Falta el producto o la sucursal.');
  if (nueva < 0) throw aviso_('La cantidad no puede ser negativa.');
  var delta = nueva - stockDe_(pid, sid);
  if (delta !== 0) {
    var lote = [];
    cambiarStock_(pid, sid, delta, 'ajuste', texto_(d.motivo) || 'Ajuste manual', ctx.usuario.id, lote);
    insertar_('MovimientosStock', lote);
  }
  return true;
}

function transferirStock_(d, ctx) {
  var pid = idONull_(d.producto_id);
  var desde = idONull_(d.desde);
  var hacia = idONull_(d.hacia);
  var cant = entero_(d.cantidad);
  if (!pid || !desde || !hacia) throw aviso_('Elija el producto y las dos sucursales.');
  if (desde === hacia) throw aviso_('Elija dos sucursales distintas.');
  if (cant <= 0) throw aviso_('Indique cuántas unidades pasar.');
  var hay = stockDe_(pid, desde);
  if (hay < cant) throw aviso_('En la sucursal de origen solo hay ' + hay + ' unidades.');
  var sd = buscar_('Sucursales', desde), sh = buscar_('Sucursales', hacia);
  var lote = [];
  cambiarStock_(pid, desde, -cant, 'transferencia', 'Enviado a ' + (sh ? sh.nombre : ''), ctx.usuario.id, lote);
  cambiarStock_(pid, hacia, cant, 'transferencia', 'Recibido de ' + (sd ? sd.nombre : ''), ctx.usuario.id, lote);
  insertar_('MovimientosStock', lote);
  return true;
}

function movimientosStock_(d, ctx) {
  var pid = idONull_(d.producto_id);
  var sucs = porId_(leer_('Sucursales'));
  var usus = porId_(leer_('Usuarios'));
  return leer_('MovimientosStock').filter(function (m) {
    return m.producto_id === pid && (ctx.esAdmin || m.sucursal_id === ctx.sucursalId);
  }).reverse().slice(0, 100).map(function (m) {
    var o = limpiarFila_(m);
    o.sucursal = sucs[m.sucursal_id] ? sucs[m.sucursal_id].nombre : '';
    o.usuario = usus[m.usuario_id] ? usus[m.usuario_id].nombre : '';
    return o;
  });
}

// =====================================================================
// Ventas
// =====================================================================

function agruparItems_(items, conCosto) {
  if (!items || !items.length) throw aviso_('No hay productos cargados.');
  var mapa = {}, orden = [];
  items.forEach(function (it) {
    var pid = idONull_(it.producto_id);
    var cant = entero_(it.cantidad);
    if (!pid || cant <= 0) throw aviso_('Hay un producto con cantidad incorrecta.');
    if (mapa[pid]) { mapa[pid].cantidad += cant; return; }
    mapa[pid] = { producto_id: pid, cantidad: cant, costo: conCosto ? numero_(it.costo) : 0 };
    orden.push(pid);
  });
  return orden.map(function (pid) { return mapa[pid]; });
}

function movimientoCaja_(o) {
  insertar_('CajaMovimientos', [{
    fecha: ahora_(), sucursal_id: o.sucursalId, usuario_id: o.usuarioId, tipo: o.tipo, origen: o.origen,
    concepto: o.concepto, monto: redondear_(o.monto), metodo_pago: o.metodo, venta_id: o.ventaId || null, compra_id: o.compraId || null
  }]);
}

function vender_(d, ctx) {
  var suc = necesitaSucursal_(ctx);
  var items = agruparItems_(d.items, false);
  var subtotal = 0, costo = 0, lineas = [];
  // 1) Revisar todo antes de guardar nada.
  items.forEach(function (it) {
    var p = buscar_('Productos', it.producto_id);
    if (!p || !p.activo) throw aviso_('Uno de los productos ya no existe.');
    var hay = stockDe_(p.id, suc);
    if (hay < it.cantidad) throw aviso_('No alcanza el stock de "' + p.nombre + '": quedan ' + hay + ' en esta sucursal.');
    var sub = redondear_(p.precio_venta * it.cantidad);
    subtotal += sub;
    costo += p.precio_costo * it.cantidad;
    lineas.push({ p: p, cantidad: it.cantidad, sub: sub });
  });
  subtotal = redondear_(subtotal);
  var descuento = Math.min(Math.max(0, redondear_(numero_(d.descuento))), subtotal);
  var total = redondear_(subtotal - descuento);
  var pagos = armarPagos_(d, total);
  // 2) Guardar.
  var venta = insertar_('Ventas', [{
    fecha: ahora_(), sucursal_id: suc, usuario_id: ctx.usuario.id, cliente_id: idONull_(d.cliente_id), subtotal: subtotal,
    descuento: descuento, total: total, costo_total: redondear_(costo),
    metodo_pago: pagos.map(function (p) { return p.metodo; }).join(' + '), notas: texto_(d.notas),
    anulada: 0, anulada_por: null, anulada_fecha: '', pagos: JSON.stringify(pagos)
  }])[0];
  insertar_('VentaItems', lineas.map(function (l) {
    return { venta_id: venta.id, producto_id: l.p.id, nombre: l.p.nombre, cantidad: l.cantidad, precio: l.p.precio_venta, costo: l.p.precio_costo, subtotal: l.sub };
  }));
  var lote = [];
  lineas.forEach(function (l) { cambiarStock_(l.p.id, suc, -l.cantidad, 'venta', 'Venta N° ' + venta.id, ctx.usuario.id, lote); });
  insertar_('MovimientosStock', lote);
  pagos.forEach(function (p) {
    if (p.monto > 0) movimientoCaja_({ sucursalId: suc, usuarioId: ctx.usuario.id, tipo: 'ingreso', origen: 'venta', concepto: 'Venta N° ' + venta.id, monto: p.monto, metodo: p.metodo, ventaId: venta.id });
  });
  return detalleVenta_(venta.id);
}

/**
 * Formas de pago de una venta. Acepta un solo método (d.metodo_pago) o varios
 * (d.pagos = [{metodo, monto}], por ejemplo parte en efectivo y parte por transferencia).
 */
function armarPagos_(d, total) {
  if (!d.pagos || !d.pagos.length) return [{ metodo: metodoValido_(d.metodo_pago), monto: total }];
  var porMetodo = {}, orden = [];
  d.pagos.forEach(function (p) {
    if (METODOS.indexOf(p.metodo) < 0) throw aviso_('Forma de pago desconocida.');
    var monto = redondear_(numero_(p.monto));
    if (monto <= 0) throw aviso_('Cada parte del pago tiene que ser mayor a cero.');
    if (!(p.metodo in porMetodo)) { porMetodo[p.metodo] = 0; orden.push(p.metodo); }
    porMetodo[p.metodo] = redondear_(porMetodo[p.metodo] + monto);
  });
  var pagos = orden.map(function (m) { return { metodo: m, monto: porMetodo[m] }; });
  var suma = redondear_(pagos.reduce(function (s, p) { return s + p.monto; }, 0));
  if (Math.abs(suma - total) > 0.009) {
    throw aviso_('Las partes del pago suman ' + suma + ' pero el total es ' + total + '. Revise los montos.');
  }
  return pagos;
}

/** Devuelve las partes del pago de una venta (también para ventas viejas sin la columna "pagos"). */
function pagosDe_(v) {
  if (v.pagos) {
    try { var p = JSON.parse(v.pagos); if (p && p.length) return p; } catch (e) { /* sigue abajo */ }
  }
  return [{ metodo: v.metodo_pago, monto: v.total }];
}

function detalleVenta_(id) {
  var v = buscar_('Ventas', id);
  if (!v) throw aviso_('Venta no encontrada.');
  var o = limpiarFila_(v);
  var s = buscar_('Sucursales', v.sucursal_id), u = buscar_('Usuarios', v.usuario_id);
  var c = v.cliente_id ? buscar_('Clientes', v.cliente_id) : null;
  var a = v.anulada_por ? buscar_('Usuarios', v.anulada_por) : null;
  o.sucursal = s ? s.nombre : '';
  o.vendedor = u ? u.nombre : '';
  o.cliente = c ? c.nombre : '';
  o.anulada_por_nombre = a ? a.nombre : '';
  o.pagos = pagosDe_(v);
  o.items = leer_('VentaItems').filter(function (i) { return i.venta_id === id; }).map(limpiarFila_);
  o.negocio = config_('negocio', 'Mi negocio');
  return o;
}

function listarVentas_(d, ctx) {
  var r = rango_(d);
  var suc = sucursalFiltro_(d, ctx);
  var vendedor = idONull_(d.vendedor);
  var sucs = porId_(leer_('Sucursales')), usus = porId_(leer_('Usuarios')), clis = porId_(leer_('Clientes'));
  var unidades = {};
  var ventas = leer_('Ventas').filter(function (v) {
    return r.incluye(v.fecha) && (!suc || v.sucursal_id === suc) && (!vendedor || v.usuario_id === vendedor);
  });
  var ids = {};
  ventas.forEach(function (v) { ids[v.id] = true; });
  leer_('VentaItems').forEach(function (i) { if (ids[i.venta_id]) unidades[i.venta_id] = (unidades[i.venta_id] || 0) + i.cantidad; });
  return ventas.reverse().slice(0, 500).map(function (v) {
    return {
      id: v.id, fecha: v.fecha, total: v.total, metodo_pago: v.metodo_pago, anulada: v.anulada, unidades: unidades[v.id] || 0,
      sucursal: sucs[v.sucursal_id] ? sucs[v.sucursal_id].nombre : '',
      vendedor: usus[v.usuario_id] ? usus[v.usuario_id].nombre : '',
      cliente: clis[v.cliente_id] ? clis[v.cliente_id].nombre : ''
    };
  });
}

function verVenta_(d, ctx) {
  var v = detalleVenta_(idONull_(d.id));
  if (!ctx.esAdmin && v.sucursal_id !== ctx.sucursalId) throw aviso_('Esta venta es de otra sucursal.');
  return v;
}

function anularVenta_(d, ctx) {
  var id = idONull_(d.id);
  var v = buscar_('Ventas', id);
  if (!v) throw aviso_('Venta no encontrada.');
  if (v.anulada) throw aviso_('Esta venta ya estaba anulada.');
  var lote = [];
  leer_('VentaItems').filter(function (i) { return i.venta_id === id; }).forEach(function (i) {
    cambiarStock_(i.producto_id, v.sucursal_id, i.cantidad, 'anulación', 'Anulación venta N° ' + id, ctx.usuario.id, lote);
  });
  insertar_('MovimientosStock', lote);
  v.anulada = 1;
  v.anulada_por = ctx.usuario.id;
  v.anulada_fecha = ahora_();
  actualizar_('Ventas', v);
  pagosDe_(v).forEach(function (p) {
    if (p.monto > 0) movimientoCaja_({ sucursalId: v.sucursal_id, usuarioId: ctx.usuario.id, tipo: 'egreso', origen: 'anulación', concepto: 'Anulación venta N° ' + id, monto: p.monto, metodo: p.metodo, ventaId: id });
  });
  return detalleVenta_(id);
}

// =====================================================================
// Compras
// =====================================================================

function comprar_(d, ctx) {
  var suc = idONull_(d.sucursal_id) || necesitaSucursal_(ctx);
  if (!buscar_('Sucursales', suc)) throw aviso_('Sucursal no encontrada.');
  var items = agruparItems_(d.items, true);
  var metodo = metodoValido_(d.metodo_pago);
  var proveedorId = idONull_(d.proveedor_id);
  var total = 0, lineas = [];
  items.forEach(function (it) {
    var p = buscar_('Productos', it.producto_id);
    if (!p) throw aviso_('Uno de los productos no existe.');
    var costo = Math.max(0, redondear_(it.costo));
    var sub = redondear_(costo * it.cantidad);
    total += sub;
    lineas.push({ p: p, cantidad: it.cantidad, costo: costo, sub: sub });
  });
  total = redondear_(total);
  var compra = insertar_('Compras', [{ fecha: ahora_(), sucursal_id: suc, usuario_id: ctx.usuario.id, proveedor_id: proveedorId, total: total, metodo_pago: metodo, notas: texto_(d.notas) }])[0];
  insertar_('CompraItems', lineas.map(function (l) {
    return { compra_id: compra.id, producto_id: l.p.id, nombre: l.p.nombre, cantidad: l.cantidad, costo: l.costo, subtotal: l.sub };
  }));
  var lote = [];
  lineas.forEach(function (l) {
    cambiarStock_(l.p.id, suc, l.cantidad, 'compra', 'Compra N° ' + compra.id, ctx.usuario.id, lote);
    if (l.costo > 0 && l.p.precio_costo !== l.costo) { l.p.precio_costo = l.costo; actualizar_('Productos', l.p); }
  });
  insertar_('MovimientosStock', lote);
  if (d.registrar_en_caja !== false && total > 0) {
    var prov = proveedorId ? buscar_('Proveedores', proveedorId) : null;
    movimientoCaja_({ sucursalId: suc, usuarioId: ctx.usuario.id, tipo: 'egreso', origen: 'compra', concepto: 'Compra N° ' + compra.id + (prov ? ' a ' + prov.nombre : ''), monto: total, metodo: metodo, compraId: compra.id });
  }
  return { id: compra.id };
}

function listarCompras_(d, ctx) {
  var r = rango_(d);
  var suc = sucursalFiltro_(d, ctx);
  var sucs = porId_(leer_('Sucursales')), usus = porId_(leer_('Usuarios')), provs = porId_(leer_('Proveedores'));
  var unidades = {};
  leer_('CompraItems').forEach(function (i) { unidades[i.compra_id] = (unidades[i.compra_id] || 0) + i.cantidad; });
  return leer_('Compras').filter(function (c) { return r.incluye(c.fecha) && (!suc || c.sucursal_id === suc); })
    .reverse().slice(0, 500).map(function (c) {
      var o = limpiarFila_(c);
      o.sucursal = sucs[c.sucursal_id] ? sucs[c.sucursal_id].nombre : '';
      o.usuario = usus[c.usuario_id] ? usus[c.usuario_id].nombre : '';
      o.proveedor = provs[c.proveedor_id] ? provs[c.proveedor_id].nombre : '';
      o.unidades = unidades[c.id] || 0;
      return o;
    });
}

function verCompra_(d) {
  var id = idONull_(d.id);
  var c = buscar_('Compras', id);
  if (!c) throw aviso_('Compra no encontrada.');
  var o = limpiarFila_(c);
  var s = buscar_('Sucursales', c.sucursal_id), u = buscar_('Usuarios', c.usuario_id);
  var p = c.proveedor_id ? buscar_('Proveedores', c.proveedor_id) : null;
  o.sucursal = s ? s.nombre : '';
  o.usuario = u ? u.nombre : '';
  o.proveedor = p ? p.nombre : '';
  o.items = leer_('CompraItems').filter(function (i) { return i.compra_id === id; }).map(limpiarFila_);
  return o;
}

// =====================================================================
// Caja
// =====================================================================

function turnoAbierto_(suc) {
  var t = leer_('CajaTurnos').filter(function (x) { return x.sucursal_id === suc && x.abierta; });
  return t.length ? t[t.length - 1] : null;
}

function resumenTurno_(turno) {
  var ing = 0, egr = 0;
  leer_('CajaMovimientos').forEach(function (m) {
    if (m.sucursal_id !== turno.sucursal_id || m.fecha < turno.fecha_apertura || m.metodo_pago !== 'Efectivo') return;
    if (m.tipo === 'ingreso') ing += m.monto; else egr += m.monto;
  });
  return { ingresos_efectivo: redondear_(ing), egresos_efectivo: redondear_(egr), esperado: redondear_(turno.monto_inicial + ing - egr) };
}

function caja_(d, ctx) {
  var suc = necesitaSucursal_(ctx);
  var turno = turnoAbierto_(suc);
  var desde = turno ? turno.fecha_apertura : hoy_();
  var usus = porId_(leer_('Usuarios'));
  var movs = leer_('CajaMovimientos').filter(function (m) { return m.sucursal_id === suc && m.fecha >= desde; });
  var metodos = {};
  movs.forEach(function (m) {
    var x = metodos[m.metodo_pago] = metodos[m.metodo_pago] || { metodo: m.metodo_pago, ingresos: 0, egresos: 0 };
    if (m.tipo === 'ingreso') x.ingresos += m.monto; else x.egresos += m.monto;
  });
  var t = null;
  if (turno) {
    t = limpiarFila_(turno);
    var r = resumenTurno_(turno);
    for (var k in r) t[k] = r[k];
    t.abrio = usus[turno.usuario_apertura] ? usus[turno.usuario_apertura].nombre : '';
  }
  return {
    turno: t,
    desde: desde,
    movimientos: movs.reverse().map(function (m) { var o = limpiarFila_(m); o.usuario = usus[m.usuario_id] ? usus[m.usuario_id].nombre : ''; return o; }),
    porMetodo: Object.keys(metodos).map(function (k) { return metodos[k]; }).sort(function (a, b) { return b.ingresos - a.ingresos; })
  };
}

function abrirCaja_(d, ctx) {
  var suc = necesitaSucursal_(ctx);
  if (turnoAbierto_(suc)) throw aviso_('La caja ya está abierta.');
  insertar_('CajaTurnos', [{ sucursal_id: suc, usuario_apertura: ctx.usuario.id, fecha_apertura: ahora_(), monto_inicial: Math.max(0, redondear_(numero_(d.monto_inicial))), notas: '', abierta: 1 }]);
  return true;
}

function cerrarCaja_(d, ctx) {
  var suc = necesitaSucursal_(ctx);
  var turno = turnoAbierto_(suc);
  if (!turno) throw aviso_('La caja no está abierta.');
  var contado = Math.max(0, redondear_(numero_(d.monto_contado)));
  var esperado = resumenTurno_(turno).esperado;
  turno.abierta = 0;
  turno.usuario_cierre = ctx.usuario.id;
  turno.fecha_cierre = ahora_();
  turno.monto_esperado = esperado;
  turno.monto_contado = contado;
  turno.diferencia = redondear_(contado - esperado);
  turno.notas = texto_(d.notas);
  actualizar_('CajaTurnos', turno);
  return { esperado: esperado, contado: contado, diferencia: turno.diferencia };
}

function movimientoCajaManual_(d, ctx) {
  var suc = necesitaSucursal_(ctx);
  var monto = redondear_(numero_(d.monto));
  var concepto = texto_(d.concepto);
  if (monto <= 0) throw aviso_('Escriba un monto mayor a cero.');
  if (!concepto) throw aviso_('Escriba el motivo (por ejemplo: "Pago de luz").');
  movimientoCaja_({ sucursalId: suc, usuarioId: ctx.usuario.id, tipo: d.tipo === 'egreso' ? 'egreso' : 'ingreso', origen: 'manual', concepto: concepto, monto: monto, metodo: metodoValido_(d.metodo_pago) });
  return true;
}

function historialCaja_(d, ctx) {
  var suc = sucursalFiltro_(d, ctx);
  var sucs = porId_(leer_('Sucursales')), usus = porId_(leer_('Usuarios'));
  return leer_('CajaTurnos').filter(function (t) { return !t.abierta && (!suc || t.sucursal_id === suc); })
    .reverse().slice(0, 60).map(function (t) {
      var o = limpiarFila_(t);
      o.sucursal = sucs[t.sucursal_id] ? sucs[t.sucursal_id].nombre : '';
      o.abrio = usus[t.usuario_apertura] ? usus[t.usuario_apertura].nombre : '';
      o.cerro = usus[t.usuario_cierre] ? usus[t.usuario_cierre].nombre : '';
      return o;
    });
}

// =====================================================================
// Tablero (estadísticas)
// =====================================================================

function tablero_(d, ctx) {
  var r = rango_(d);
  var suc = sucursalFiltro_(d, ctx);
  var productos = porId_(leer_('Productos'));
  var usus = porId_(leer_('Usuarios'));
  var sucursales = leer_('Sucursales').filter(function (s) { return s.activo && (!suc || s.id === suc); }).sort(ordenarPorNombre_);

  var ventas = leer_('Ventas').filter(function (v) { return !v.anulada && r.incluye(v.fecha) && (!suc || v.sucursal_id === suc); });
  var idsVenta = {};
  ventas.forEach(function (v) { idsVenta[v.id] = v; });
  var items = leer_('VentaItems').filter(function (i) { return idsVenta[i.venta_id]; });
  var movs = leer_('CajaMovimientos').filter(function (m) { return r.incluye(m.fecha) && (!suc || m.sucursal_id === suc); });

  var porSuc = {};
  sucursales.forEach(function (s) { porSuc[s.id] = { id: s.id, nombre: s.nombre, ventas: 0, total: 0, ganancia: 0, ingresos: 0, egresos: 0, balance: 0 }; });
  var res = { cantidad: 0, total: 0, ganancia: 0, unidades: 0 };
  var dias = {}, vend = {}, met = {};
  ventas.forEach(function (v) {
    res.cantidad++; res.total += v.total; res.ganancia += v.total - v.costo_total;
    var s = porSuc[v.sucursal_id];
    if (s) { s.ventas++; s.total += v.total; s.ganancia += v.total - v.costo_total; }
    var dia = String(v.fecha).slice(0, 10);
    dias[dia] = dias[dia] || { dia: dia, cantidad: 0, total: 0 };
    dias[dia].cantidad++; dias[dia].total += v.total;
    vend[v.usuario_id] = vend[v.usuario_id] || { nombre: usus[v.usuario_id] ? usus[v.usuario_id].nombre : '¿?', cantidad: 0, total: 0 };
    vend[v.usuario_id].cantidad++; vend[v.usuario_id].total += v.total;
    pagosDe_(v).forEach(function (p) {
      met[p.metodo] = met[p.metodo] || { metodo: p.metodo, cantidad: 0, total: 0 };
      met[p.metodo].cantidad++; met[p.metodo].total += p.monto;
    });
  });
  var caja = { ingresos: 0, egresos: 0 };
  movs.forEach(function (m) {
    var s = porSuc[m.sucursal_id];
    if (m.tipo === 'ingreso') { caja.ingresos += m.monto; if (s) s.ingresos += m.monto; }
    else { caja.egresos += m.monto; if (s) s.egresos += m.monto; }
  });
  var top = {}, gen = {};
  items.forEach(function (i) {
    res.unidades += i.cantidad;
    top[i.producto_id] = top[i.producto_id] || { nombre: i.nombre, unidades: 0, total: 0 };
    top[i.producto_id].unidades += i.cantidad; top[i.producto_id].total += i.subtotal;
    var p = productos[i.producto_id];
    var g = p && p.genero ? p.genero : 'Sin género';
    gen[g] = gen[g] || { genero: g, unidades: 0, total: 0 };
    gen[g].unidades += i.cantidad; gen[g].total += i.subtotal;
  });

  var valores = function (o) { return Object.keys(o).map(function (k) { return o[k]; }); };
  var porTotal = function (a, b) { return b.total - a.total; };
  var listaSuc = valores(porSuc).map(function (s) { s.balance = s.ingresos - s.egresos; return s; });

  var stockMap = {};
  leer_('Stock').forEach(function (s) { stockMap[s.producto_id + '_' + s.sucursal_id] = s.cantidad; });
  var stockBajo = [];
  leer_('Productos').forEach(function (p) {
    if (!p.activo) return;
    sucursales.forEach(function (s) {
      var c = stockMap[p.id + '_' + s.id] || 0;
      if (c <= p.stock_minimo) stockBajo.push({ id: p.id, nombre: p.nombre, sucursal: s.nombre, cantidad: c, stock_minimo: p.stock_minimo });
    });
  });
  stockBajo.sort(function (a, b) { return a.cantidad - b.cantidad || String(a.nombre).localeCompare(String(b.nombre)); });

  return {
    desde: r.desde, hasta: r.hasta,
    ventas: res,
    caja: caja,
    porSucursal: listaSuc,
    porDia: valores(dias).sort(function (a, b) { return a.dia < b.dia ? -1 : 1; }),
    topProductos: valores(top).sort(function (a, b) { return b.unidades - a.unidades || b.total - a.total; }).slice(0, 10),
    porVendedor: valores(vend).sort(porTotal),
    porMetodo: valores(met).sort(porTotal),
    porGenero: valores(gen).sort(porTotal),
    stockBajo: stockBajo.slice(0, 30)
  };
}
