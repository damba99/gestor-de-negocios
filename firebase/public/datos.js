// Conexión de la pantalla con Firebase (Firestore + Authentication).
// Las listas quedan "en vivo": se leen una vez al abrir y después solo llegan los cambios,
// así la app es rápida, se actualiza sola y gasta pocas lecturas del plan gratuito.
import { initializeApp, deleteApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, updatePassword, reauthenticateWithCredential, EmailAuthProvider } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import {
  getFirestore, collection, doc, query, where, orderBy, limit, onSnapshot, getDoc, getDocsFromServer,
  runTransaction, writeBatch, setDoc, updateDoc, increment,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';

const conf = await (await fetch('/__/firebase/init.json')).json();
const app = initializeApp(conf);
const auth = getAuth(app);
const db = getFirestore(app);

const NEGOCIO = 'NSQUEEN';
const METODOS = ['Efectivo', 'Tarjeta de débito', 'Tarjeta de crédito', 'Transferencia', 'Otro'];
const GENEROS = ['Hombre', 'Mujer', 'Unisex'];

// ---------- utilidades ----------
class Aviso extends Error { constructor(m, sesion = false) { super(m); this.aviso = true; this.sesion = sesion; } }
const falla = (m) => { throw new Aviso(m); };
const texto = (v) => (v == null ? '' : String(v).trim());
const numero = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const entero = (v) => Math.trunc(numero(v));
const idONull = (v) => { const n = entero(v); return n > 0 ? n : null; };
const red = (n) => Math.round(n * 100) / 100;
const metodoValido = (m) => (METODOS.includes(m) ? m : 'Efectivo');
const ahora = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' }); // 2026-12-23 14:05:09
const hoy = () => ahora().slice(0, 10);
const activoDe = (d) => (d.activo === undefined || d.activo ? 1 : 0);
const porNombre = (a, b) => b.activo - a.activo || String(a.nombre).localeCompare(String(b.nombre), 'es', { sensitivity: 'base' });
const nombreDe = (lista, id) => lista.find((x) => x.id === id)?.nombre || '';
const ref = (col, id) => doc(db, col, String(id));
const nuevoRef = (col) => doc(collection(db, col));
function rango(d) {
  const ok = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  return { desde: ok(d.desde) ? d.desde : hoy(), hasta: ok(d.hasta) ? d.hasta : hoy() };
}

// ---------- listas en vivo ----------
const vivas = new Map();
/**
 * Firebase tarda unos segundos en dejar leer listas a un usuario recién creado.
 * Si su ficha está activa se espera y se reintenta; si no, se rechaza en el momento.
 */
async function vivo(clave, consulta) {
  for (let intento = 1; ; intento++) {
    try { return await escuchar(clave, consulta); } catch (e) {
      if (e.code !== 'permission-denied' || intento === 15 || !(await fichaActiva())) throw e;
      await new Promise((r) => setTimeout(r, 700));
    }
  }
}
const fichaActiva = () => getDoc(ref('usuarios', auth.currentUser?.uid)).then((x) => x.data()?.activo === 1, () => false);
function escuchar(clave, consulta) {
  let v = vivas.get(clave);
  if (v) { vivas.delete(clave); vivas.set(clave, v); return v.lista.then(() => v.datos); }
  v = { datos: [] };
  v.lista = new Promise((ok, mal) => {
    let primera = true;
    const soltar = () => { v.fin?.(); if (vivas.get(clave) === v) vivas.delete(clave); };
    const reloj = setTimeout(() => { soltar(); mal(new Aviso('No se pudo conectar. Revise la conexión a internet e intente de nuevo.')); }, 15000);
    v.fin = onSnapshot(consulta, { includeMetadataChanges: true }, (s) => {
      if (primera && s.metadata.fromCache) return; // todavía no contestó el servidor
      const cambio = s.docChanges().length > 0;
      v.datos = s.docs.map((x) => ({ ...x.data(), _doc: x.id }));
      if (primera) { primera = false; clearTimeout(reloj); ok(); } else if (cambio) window.alCambiarDatos?.();
    }, (e) => { clearTimeout(reloj); soltar(); mal(e); });
  });
  vivas.set(clave, v);
  if (vivas.size > 20) cortar(vivas.keys().next().value);
  return v.lista.then(() => v.datos);
}
function cortar(clave) { const v = vivas.get(clave); if (v) { vivas.delete(clave); v.fin?.(); } }
const cortarTodo = () => [...vivas.keys()].forEach(cortar);

const lista = (col) => vivo(col, collection(db, col));
const productos = () => lista('productos');
const sucursales = () => lista('sucursales');
const usuarios = () => lista('usuarios');
/** Registros de una sucursal (o de todas, con suc = null) entre dos fechas, del más nuevo al más viejo. */
function porFecha(col, suc, desde, hasta, max) {
  const f = [where('fecha', '>=', desde), orderBy('fecha', 'desc')];
  if (hasta) f.push(where('fecha', '<=', hasta + ' 99'));
  if (suc) f.push(where('sucursal_id', '==', suc));
  if (max) f.push(limit(max));
  return query(collection(db, col), ...f);
}
const limpio = (o) => { const r = { ...o }; delete r._doc; return r; };

// ---------- sesión ----------
const cuentaDe = (usuario) => `${usuario}.${Date.now().toString(36)}@gestor.invalid`; // cuenta interna; no es un correo real

async function contexto() {
  await auth.authStateReady();
  if (!auth.currentUser) throw new Aviso('Su sesión terminó. Vuelva a ingresar.', true);
  let us;
  try { us = await usuarios(); } catch (e) {
    if (e.code !== 'permission-denied') throw e;
    throw new Aviso('Su usuario ya no tiene acceso. Consulte al administrador.', true);
  }
  const u = us.find((x) => x._doc === auth.currentUser.uid);
  if (!u || !u.activo) throw new Aviso('Su usuario ya no tiene acceso. Consulte al administrador.', true);
  // esAdmin: maneja el negocio (administrador o encargado). El administrador, además, maneja a los encargados.
  const esAdmin = u.rol === 'admin' || u.rol === 'encargado';
  const activas = (await sucursales()).filter((s) => s.activo);
  const pedida = esAdmin ? Number(localStorage.getItem('gn_suc')) || u.sucursal_id : u.sucursal_id;
  const suc = activas.some((s) => s.id === pedida) ? pedida : esAdmin ? activas[0]?.id ?? null : null;
  return { usuario: u, esAdmin, suc };
}
const conSucursal = (c) => c.suc || falla('Su sucursal no está activa. Consulte al administrador.');
const filtroSuc = (d, c) => (!c.esAdmin ? conSucursal(c) : !d.sucursal || d.sucursal === 'todas' ? null : idONull(d.sucursal));

/** ajustes/app.responsive: si los que no son administrador pueden entrar desde un teléfono. */
const responsive = async () => (await lista('ajustes')).some((x) => x._doc === 'app' && x.responsive === true);
async function cambiarResponsive(d, c) {
  if (c.usuario.rol !== 'admin') falla('No tiene permiso para hacer esto.');
  await setDoc(ref('ajustes', 'app'), { responsive: d.valor === true });
  return true;
}

async function yo(d, c) {
  const { id, nombre, usuario, rol, sucursal_id } = c.usuario;
  const sucs = (await sucursales()).filter((s) => s.activo).sort(porNombre).map((s) => ({ id: s.id, nombre: s.nombre }));
  return { usuario: { id, nombre, usuario, rol, sucursal_id }, esAdmin: c.esAdmin, sucursalId: c.suc, sucursales: sucs, negocio: NEGOCIO, metodos: METODOS, responsive: await responsive() };
}

function validarUsuario(nombre, usuario) {
  if (!nombre || !usuario) falla('Complete el nombre y el usuario.');
  if (!/^[a-z0-9]+([._-][a-z0-9]+)*$/.test(usuario)) falla('El usuario solo puede tener letras y números, sin espacios ni tildes.');
}
const validarClave = (clave) => { if (clave.length < 6) falla('La contraseña debe tener al menos 6 caracteres.'); };

async function configurar(d) {
  const nombre = texto(d.nombre), usuario = texto(d.usuario).toLowerCase(), clave = String(d.clave || '');
  validarUsuario(nombre, usuario);
  validarClave(clave);
  if ((await getDoc(ref('config', 'general'))).exists()) falla('El sistema ya está configurado. Ingrese con su usuario.');
  const email = cuentaDe(usuario);
  const { user } = await createUserWithEmailAndPassword(auth, email, clave);
  const b = writeBatch(db);
  b.set(ref('config', 'general'), { negocio: NEGOCIO });
  b.set(ref('sucursales', 1), { id: 1, nombre: texto(d.sucursal) || 'Sucursal principal', direccion: '', telefono: '', activo: 1, creado: ahora() });
  b.set(ref('usuarios', user.uid), { id: 1, nombre, usuario, rol: 'admin', sucursal_id: 1, activo: 1, creado: ahora() });
  b.set(ref('accesos', usuario), { email, uid: user.uid });
  b.set(ref('contadores', 'sucursales'), { n: 1 });
  b.set(ref('contadores', 'usuarios'), { n: 1 });
  try { await b.commit(); } catch (e) { await user.delete().catch(() => {}); throw e; }
  cortarTodo();
  return { token: 'firebase', yo: await yo({}, await contexto()) };
}

async function ingresar(d) {
  const usuario = texto(d.usuario).toLowerCase();
  const mal = 'Usuario o contraseña incorrectos.';
  if (!/^[a-z0-9._-]+$/.test(usuario)) falla(mal);
  const acceso = await getDoc(ref('accesos', usuario));
  if (!acceso.exists()) falla(mal);
  try { await signInWithEmailAndPassword(auth, acceso.data().email, String(d.clave || '')); } catch (e) {
    if (/credential|password|user-not-found/.test(e.code)) falla(mal);
    throw e;
  }
  cortarTodo();
  try { return { token: 'firebase', yo: await yo({}, await contexto()) }; } catch (e) { await signOut(auth); throw e; }
}

async function salir() { cortarTodo(); localStorage.removeItem('gn_suc'); await signOut(auth); return true; }

async function cambiarSucursal(d) {
  const id = idONull(d.sucursal_id);
  if (!(await sucursales()).some((s) => s.id === id && s.activo)) falla('Sucursal no encontrada.');
  localStorage.setItem('gn_suc', id);
  return yo({}, await contexto());
}

/** Cada persona cambia su propia contraseña (y su nombre, si no es vendedor). */
async function perfil(d, c) {
  const nombre = c.esAdmin ? texto(d.nombre) || falla('Escriba su nombre.') : c.usuario.nombre;
  if (d.nueva) {
    validarClave(String(d.nueva));
    if (!d.actual) falla('Escriba su contraseña actual.');
    const yoMismo = auth.currentUser;
    try { await reauthenticateWithCredential(yoMismo, EmailAuthProvider.credential(yoMismo.email, String(d.actual))); } catch (e) {
      if (/credential|password/.test(e.code)) falla('La contraseña actual no es correcta.');
      throw e;
    }
    await updatePassword(yoMismo, String(d.nueva));
  }
  if (nombre !== c.usuario.nombre) await updateDoc(ref('usuarios', auth.currentUser.uid), { nombre });
  return { nombre };
}

/**
 * Guarda todo junto o nada. Si otra persona guardó en el mismo instante, los datos leídos quedan viejos y las
 * reglas rechazan el cambio como falta de permiso: se vuelve a leer y se reintenta, con esperas al azar para no chocar.
 */
async function transaccion(fn) {
  for (let intento = 1; ; intento++) {
    try { return await runTransaction(db, fn, { maxAttempts: 10 }); } catch (e) {
      const choque = ['permission-denied', 'aborted', 'failed-precondition', 'already-exists'].includes(e.code);
      if (!choque || intento === 12 || !(await fichaActiva())) throw e;
      await new Promise((r) => setTimeout(r, 50 + Math.random() * 150 * Math.min(intento, 5)));
    }
  }
}

// ---------- números correlativos ----------
/** Dentro de una transacción: lee el contador (hay que llamarlo antes de escribir). */
async function siguiente(t, nombre) {
  const r = ref('contadores', nombre);
  const n = ((await t.get(r)).data()?.n || 0) + 1;
  return { n, guardar: () => t.set(r, { n }) };
}

// ---------- clientes, proveedores, sucursales y usuarios ----------
const TABLAS = {
  clientes: ['nombre', 'telefono', 'email', 'direccion', 'notas'],
  proveedores: ['nombre', 'contacto', 'telefono', 'email', 'direccion', 'notas'],
  sucursales: ['nombre', 'direccion', 'telefono'],
};

async function listar(d) {
  if (!TABLAS[d.tabla]) falla('Lista desconocida.');
  return (await lista(d.tabla)).filter((x) => d.todos || x.activo).sort(porNombre).map(limpio);
}

async function guardar(d, c) {
  const cols = TABLAS[d.tabla] || falla('Lista desconocida.');
  if (d.tabla !== 'clientes' && !c.esAdmin) falla('No tiene permiso para hacer esto.');
  const x = d.datos || {};
  const f = Object.fromEntries(cols.map((k) => [k, texto(x[k])]));
  if (!f.nombre) falla('El nombre es obligatorio.');
  f.activo = activoDe(x);
  const id = idONull(x.id);
  if (id) { await updateDoc(ref(d.tabla, id), f); return { ...f, id }; }
  return transaccion(async (t) => {
    const num = await siguiente(t, d.tabla);
    const fila = { ...f, id: num.n, creado: ahora() };
    num.guardar();
    t.set(ref(d.tabla, num.n), fila);
    return fila;
  });
}

async function listarUsuarios() {
  const sucs = await sucursales();
  return (await usuarios()).slice().sort(porNombre).map((u) => ({ ...limpio(u), sucursal: nombreDe(sucs, u.sucursal_id) }));
}

/** Crea la cuenta de otra persona sin cerrar la sesión del administrador. */
async function crearCuenta(email, clave) {
  const otra = initializeApp(conf, 'alta' + Date.now());
  try {
    const { user } = await createUserWithEmailAndPassword(getAuth(otra), email, clave);
    await signOut(getAuth(otra));
    return user.uid;
  } finally { await deleteApp(otra); }
}

async function guardarUsuario(d, c) {
  const id = idONull(d.id), clave = String(d.clave || '');
  const nombre = texto(d.nombre), usuario = texto(d.usuario).toLowerCase();
  const dueno = c.usuario.rol === 'admin';
  if (id === c.usuario.id) falla('Para cambiar sus propios datos use "Mi perfil".');
  const f = { nombre, usuario, rol: dueno && d.rol === 'encargado' ? 'encargado' : 'vendedor', sucursal_id: idONull(d.sucursal_id), activo: activoDe(d) };
  validarUsuario(nombre, usuario);
  if (!f.sucursal_id) falla('Elija la sucursal donde trabaja.');
  if (!id || clave) validarClave(clave);
  const us = await usuarios();
  if (us.some((u) => u.usuario === usuario && u.id !== id)) falla('Ya existe alguien con ese usuario. Elija otro.');
  const previo = id ? us.find((u) => u.id === id) || falla('Usuario no encontrado.') : null;
  if (previo && !dueno && previo.rol !== 'vendedor') falla('Solo el administrador puede modificar a un encargado.');

  // Con la misma contraseña alcanza con cambiar los datos (y el nombre con el que ingresa).
  if (previo && !clave) {
    const b = writeBatch(db);
    b.update(ref('usuarios', previo._doc), f);
    if (previo.usuario !== usuario) {
      b.set(ref('accesos', usuario), (await getDoc(ref('accesos', previo.usuario))).data());
      b.delete(ref('accesos', previo.usuario));
    }
    await b.commit();
    return true;
  }
  // Usuario nuevo o contraseña nueva: se crea una cuenta. Firebase no deja cambiar la clave de otra
  // persona sin un servidor, así que la cuenta anterior queda sin acceso y la reemplaza esta.
  const email = cuentaDe(usuario);
  const uid = await crearCuenta(email, clave);
  await transaccion(async (t) => {
    const num = previo ? null : await siguiente(t, 'usuarios');
    if (num) num.guardar();
    t.set(ref('usuarios', uid), { ...f, id: previo ? previo.id : num.n, creado: previo?.creado || ahora() });
    t.set(ref('accesos', usuario), { email, uid });
    if (previo) {
      t.delete(ref('usuarios', previo._doc));
      if (previo.usuario !== usuario) t.delete(ref('accesos', previo.usuario));
    }
  });
  return true;
}

// ---------- productos y stock (el stock va dentro de cada producto: { sucursal: cantidad }) ----------
const stockEn = (p, suc) => p.stock?.[suc] || 0;

function anotarStock(t, c, p, suc, cantidad, tipo, detalle) {
  t.set(nuevoRef('movimientos_stock'), { fecha: ahora(), producto_id: p.id, sucursal_id: suc, cantidad, tipo, detalle, usuario_id: c.usuario.id });
}
async function leerProductos(t, ids) {
  return Promise.all(ids.map(async (id) => (await t.get(ref('productos', id))).data() || falla('Uno de los productos ya no existe.')));
}

async function listarProductos(d, c) {
  const provs = await lista('proveedores');
  return (await productos()).filter((p) => d.todos || p.activo).sort(porNombre).map((p) => ({
    ...limpio(p), stock: stockEn(p, c.suc), stock_total: Object.values(p.stock || {}).reduce((s, n) => s + n, 0), proveedor: nombreDe(provs, p.proveedor_id),
  }));
}

async function pantallaVender(d, c) {
  const [prods, clientes, turno] = await Promise.all([listarProductos({}, c), listar({ tabla: 'clientes' }), c.suc ? turnoAbierto(c.suc) : null]);
  return { productos: prods, clientes, cajaAbierta: !!turno };
}

async function guardarProducto(d, c) {
  const f = {
    codigo: texto(d.codigo), nombre: texto(d.nombre), descripcion: texto(d.descripcion), categoria: texto(d.categoria) || 'Perfume',
    genero: GENEROS.includes(d.genero) ? d.genero : '', es_replica: d.es_replica ? 1 : 0, replica_de: d.es_replica ? texto(d.replica_de) : '',
    marca: texto(d.marca), ml: idONull(d.ml), precio_costo: Math.max(0, red(numero(d.precio_costo))), precio_venta: Math.max(0, red(numero(d.precio_venta))),
    stock_minimo: Math.max(0, entero(d.stock_minimo)), proveedor_id: idONull(d.proveedor_id), activo: activoDe(d),
  };
  if (!f.nombre) falla('El nombre del producto es obligatorio.');
  if (f.categoria === 'Perfume' && !f.genero) falla('Elija si el perfume es para Hombre, Mujer o Unisex.');
  if (f.es_replica && !f.replica_de) falla('Indique de qué perfume es réplica.');
  const id = idONull(d.id);
  if (id) { await updateDoc(ref('productos', id), f); return { id }; }
  return transaccion(async (t) => {
    const num = await siguiente(t, 'productos');
    const inicial = c.suc ? Math.max(0, entero(d.stock_inicial)) : 0;
    const p = { ...f, id: num.n, creado: ahora(), stock: inicial ? { [c.suc]: inicial } : {} };
    num.guardar();
    t.set(ref('productos', num.n), p);
    if (inicial) anotarStock(t, c, p, c.suc, inicial, 'inicial', 'Stock inicial');
    return { id: num.n };
  });
}

async function inventario(d, c) {
  const sucs = (await sucursales()).filter((s) => s.activo && (c.esAdmin || s.id === c.suc)).sort(porNombre).map((s) => ({ id: s.id, nombre: s.nombre }));
  const prods = (await productos()).filter((p) => p.activo).sort(porNombre).map((p) => {
    const stocks = Object.fromEntries(sucs.map((s) => [s.id, stockEn(p, s.id)]));
    return { ...limpio(p), stocks, total: Object.values(stocks).reduce((s, n) => s + n, 0) };
  });
  return { sucursales: sucs, productos: prods };
}

async function ajustarStock(d, c) {
  const pid = idONull(d.producto_id), suc = idONull(d.sucursal_id) || c.suc, nueva = entero(d.cantidad);
  if (!pid || !suc) falla('Falta el producto o la sucursal.');
  if (nueva < 0) falla('La cantidad no puede ser negativa.');
  await transaccion(async (t) => {
    const [p] = await leerProductos(t, [pid]);
    const delta = nueva - stockEn(p, suc);
    if (!delta) return;
    t.update(ref('productos', pid), { [`stock.${suc}`]: nueva });
    anotarStock(t, c, p, suc, delta, 'ajuste', texto(d.motivo) || 'Ajuste manual');
  });
  return true;
}

async function transferirStock(d, c) {
  const pid = idONull(d.producto_id), desde = idONull(d.desde), hacia = idONull(d.hacia), cant = entero(d.cantidad);
  if (!pid || !desde || !hacia) falla('Elija el producto y las dos sucursales.');
  if (desde === hacia) falla('Elija dos sucursales distintas.');
  if (cant <= 0) falla('Indique cuántas unidades pasar.');
  const sucs = await sucursales();
  await transaccion(async (t) => {
    const [p] = await leerProductos(t, [pid]);
    const hay = stockEn(p, desde);
    if (hay < cant) falla(`En la sucursal de origen solo hay ${hay} unidades.`);
    t.update(ref('productos', pid), { [`stock.${desde}`]: hay - cant, [`stock.${hacia}`]: stockEn(p, hacia) + cant });
    anotarStock(t, c, p, desde, -cant, 'transferencia', 'Enviado a ' + nombreDe(sucs, hacia));
    anotarStock(t, c, p, hacia, cant, 'transferencia', 'Recibido de ' + nombreDe(sucs, desde));
  });
  return true;
}

async function movimientosStock(d, c) {
  const f = [where('producto_id', '==', idONull(d.producto_id)), orderBy('fecha', 'desc'), limit(100)];
  if (!c.esAdmin) f.push(where('sucursal_id', '==', conSucursal(c)));
  const [s, sucs, us] = await Promise.all([getDocsFromServer(query(collection(db, 'movimientos_stock'), ...f)), sucursales(), usuarios()]);
  return s.docs.map((x) => x.data()).map((m) => ({ ...m, sucursal: nombreDe(sucs, m.sucursal_id), usuario: nombreDe(us, m.usuario_id) }));
}

// ---------- caja y resumen del día ----------
function anotarCaja(t, c, suc, tipo, origen, concepto, monto, metodo, extra = {}) {
  t.set(nuevoRef('caja_movimientos'), { fecha: ahora(), sucursal_id: suc, usuario_id: c.usuario.id, tipo, origen, concepto, monto: red(monto), metodo_pago: metodo, ...extra });
}
/** Suma al resumen de un día y una sucursal. Las estadísticas leen esto en vez de releer todas las ventas. */
function sumarResumen(t, dia, suc, cambios) {
  t.set(ref('resumenes', `${dia}_${suc}`), { dia, sucursal_id: suc, ...cambios }, { merge: true });
}
function resumenDeVenta(v, signo) {
  const s = (n) => increment(signo * n);
  return {
    ventas: s(1), total: s(v.total), costo: s(v.costo_total), unidades: s(v.items.reduce((a, i) => a + i.cantidad, 0)),
    vendedores: { [v.usuario_id]: { cantidad: s(1), total: s(v.total) } },
    metodos: Object.fromEntries(v.pagos.map((p) => [p.metodo, { cantidad: s(1), total: s(p.monto) }])),
    productos: Object.fromEntries(v.items.map((i) => [i.producto_id, { unidades: s(i.cantidad), total: s(i.subtotal) }])),
  };
}

const turnosDe = (suc) => query(collection(db, 'caja_turnos'), where('sucursal_id', '==', suc), where('abierta', '==', 1));
const turnoAbierto = async (suc) => (await vivo('turno_' + suc, turnosDe(suc)))[0] || null;
function cuentaEfectivo(turno, movs) {
  let i = 0, e = 0;
  movs.forEach((m) => { if (m.metodo_pago === 'Efectivo') { if (m.tipo === 'ingreso') i += m.monto; else e += m.monto; } });
  return { ingresos_efectivo: red(i), egresos_efectivo: red(e), esperado: red(turno.monto_inicial + i - e) };
}

async function caja(d, c) {
  const suc = conSucursal(c), turno = await turnoAbierto(suc), desde = turno ? turno.fecha_apertura : hoy();
  const [movs, us] = await Promise.all([vivo(`caja_${suc}_${desde}`, porFecha('caja_movimientos', suc, desde)), usuarios()]);
  const met = {};
  movs.forEach((m) => { (met[m.metodo_pago] ||= { metodo: m.metodo_pago, ingresos: 0, egresos: 0 })[m.tipo === 'ingreso' ? 'ingresos' : 'egresos'] += m.monto; });
  return {
    turno: turno && { ...limpio(turno), ...cuentaEfectivo(turno, movs), abrio: nombreDe(us, turno.usuario_apertura) },
    desde, movimientos: movs.map((m) => ({ ...limpio(m), usuario: nombreDe(us, m.usuario_id) })),
    porMetodo: Object.values(met).sort((a, b) => b.ingresos - a.ingresos),
  };
}

async function abrirCaja(d, c) {
  const suc = conSucursal(c);
  if (!(await getDocsFromServer(turnosDe(suc))).empty) falla('La caja ya está abierta.');
  await transaccion(async (t) => {
    const num = await siguiente(t, 'caja_turnos');
    num.guardar();
    t.set(ref('caja_turnos', num.n), { id: num.n, sucursal_id: suc, usuario_apertura: c.usuario.id, fecha_apertura: ahora(), monto_inicial: Math.max(0, red(numero(d.monto_inicial))), abierta: 1, notas: '' });
  });
  return true;
}

async function cerrarCaja(d, c) {
  const suc = conSucursal(c);
  const turno = (await getDocsFromServer(turnosDe(suc))).docs[0]?.data() || falla('La caja no está abierta.');
  const movs = (await getDocsFromServer(porFecha('caja_movimientos', suc, turno.fecha_apertura))).docs.map((x) => x.data());
  const { esperado } = cuentaEfectivo(turno, movs);
  const contado = Math.max(0, red(numero(d.monto_contado))), diferencia = red(contado - esperado);
  await updateDoc(ref('caja_turnos', turno.id), {
    abierta: 0, usuario_cierre: c.usuario.id, fecha_cierre: ahora(), monto_esperado: esperado, monto_contado: contado, diferencia, notas: texto(d.notas),
  });
  return { esperado, contado, diferencia };
}

async function movimientoCaja(d, c) {
  const suc = conSucursal(c), monto = red(numero(d.monto)), concepto = texto(d.concepto), tipo = d.tipo === 'egreso' ? 'egreso' : 'ingreso';
  if (monto <= 0) falla('Escriba un monto mayor a cero.');
  if (!concepto) falla('Escriba el motivo (por ejemplo: "Pago de luz").');
  const b = writeBatch(db);
  anotarCaja(b, c, suc, tipo, 'manual', concepto, monto, metodoValido(d.metodo_pago));
  sumarResumen(b, hoy(), suc, { [tipo + 's']: increment(monto) });
  await b.commit();
  return true;
}

async function historialCaja(d, c) {
  const suc = filtroSuc(d, c), f = [where('abierta', '==', 0), orderBy('id', 'desc'), limit(60)];
  if (suc) f.push(where('sucursal_id', '==', suc));
  const [s, sucs, us] = await Promise.all([getDocsFromServer(query(collection(db, 'caja_turnos'), ...f)), sucursales(), usuarios()]);
  return s.docs.map((x) => x.data()).map((t) => ({ ...t, sucursal: nombreDe(sucs, t.sucursal_id), abrio: nombreDe(us, t.usuario_apertura), cerro: nombreDe(us, t.usuario_cierre) }));
}

// ---------- ventas ----------
function agrupar(items) {
  if (!items?.length) falla('No hay productos cargados.');
  const m = new Map();
  items.forEach((it) => {
    const id = idONull(it.producto_id), cantidad = entero(it.cantidad);
    if (!id || cantidad <= 0) falla('Hay un producto con cantidad incorrecta.');
    if (m.has(id)) m.get(id).cantidad += cantidad; else m.set(id, { id, cantidad, costo: Math.max(0, red(numero(it.costo))) });
  });
  return [...m.values()];
}

function armarPagos(d, total) {
  if (!d.pagos?.length) return [{ metodo: metodoValido(d.metodo_pago), monto: total }];
  const m = new Map();
  d.pagos.forEach((p) => {
    if (!METODOS.includes(p.metodo)) falla('Forma de pago desconocida.');
    const monto = red(numero(p.monto));
    if (monto < 0 || (monto === 0 && total > 0)) falla('Cada parte del pago tiene que ser mayor a cero.');
    m.set(p.metodo, red((m.get(p.metodo) || 0) + monto));
  });
  const pagos = [...m].map(([metodo, monto]) => ({ metodo, monto }));
  const suma = red(pagos.reduce((s, p) => s + p.monto, 0));
  if (Math.abs(suma - total) > 0.009) falla(`Las partes del pago suman ${suma} pero el total es ${total}. Revise los montos.`);
  return pagos;
}

async function detalle(v) {
  const [sucs, us, cli] = await Promise.all([sucursales(), usuarios(), lista('clientes')]);
  return { ...v, sucursal: nombreDe(sucs, v.sucursal_id), vendedor: nombreDe(us, v.usuario_id), cliente: nombreDe(cli, v.cliente_id), anulada_por_nombre: nombreDe(us, v.anulada_por), negocio: NEGOCIO };
}

async function vender(d, c) {
  const suc = conSucursal(c), pedido = agrupar(d.items);
  const { venta, stock } = await transaccion(async (t) => {
    const [num, prods] = await Promise.all([siguiente(t, 'ventas'), leerProductos(t, pedido.map((i) => i.id))]);
    const items = prods.map((p, k) => {
      const cantidad = pedido[k].cantidad, hay = stockEn(p, suc);
      if (!p.activo) falla(`"${p.nombre}" ya no está a la venta.`);
      if (hay < cantidad) falla(`No alcanza el stock de "${p.nombre}": quedan ${hay} en esta sucursal.`);
      return { producto_id: p.id, nombre: p.nombre, cantidad, precio: p.precio_venta, costo: p.precio_costo, subtotal: red(p.precio_venta * cantidad) };
    });
    const subtotal = red(items.reduce((s, i) => s + i.subtotal, 0));
    const descuento = Math.min(Math.max(0, red(numero(d.descuento))), subtotal);
    const total = red(subtotal - descuento), pagos = armarPagos(d, total);
    const venta = {
      id: num.n, fecha: ahora(), sucursal_id: suc, usuario_id: c.usuario.id, cliente_id: idONull(d.cliente_id), subtotal, descuento, total,
      costo_total: red(items.reduce((s, i) => s + i.costo * i.cantidad, 0)), metodo_pago: pagos.map((p) => p.metodo).join(' + '), pagos, items,
      notas: texto(d.notas), anulada: 0, anulada_por: null, anulada_fecha: '',
    };
    const stock = {};
    num.guardar();
    t.set(ref('ventas', num.n), venta);
    prods.forEach((p, k) => {
      stock[p.id] = stockEn(p, suc) - items[k].cantidad;
      t.update(ref('productos', p.id), { [`stock.${suc}`]: stock[p.id] });
      anotarStock(t, c, p, suc, -items[k].cantidad, 'venta', 'Venta N° ' + num.n);
    });
    pagos.forEach((p) => { if (p.monto > 0) anotarCaja(t, c, suc, 'ingreso', 'venta', 'Venta N° ' + num.n, p.monto, p.metodo, { venta_id: num.n }); });
    sumarResumen(t, venta.fecha.slice(0, 10), suc, { ...resumenDeVenta(venta, 1), ingresos: increment(total) });
    return { venta, stock };
  });
  return { ...(await detalle(venta)), stock };
}

async function listarVentas(d, c) {
  const { desde, hasta } = rango(d), suc = filtroSuc(d, c);
  const [vs, sucs, us, cli] = await Promise.all([
    vivo(`ventas_${suc}_${desde}_${hasta}`, porFecha('ventas', suc, desde, hasta, 500)), sucursales(), usuarios(), lista('clientes')]);
  return vs.map((v) => ({
    id: v.id, fecha: v.fecha, total: v.total, metodo_pago: v.metodo_pago, anulada: v.anulada, unidades: v.items.reduce((s, i) => s + i.cantidad, 0),
    sucursal: nombreDe(sucs, v.sucursal_id), vendedor: nombreDe(us, v.usuario_id), cliente: nombreDe(cli, v.cliente_id),
  }));
}

async function verVenta(d) {
  return detalle((await getDoc(ref('ventas', idONull(d.id)))).data() || falla('Venta no encontrada.'));
}

async function anularVenta(d, c) {
  const id = idONull(d.id);
  await transaccion(async (t) => {
    const v = (await t.get(ref('ventas', id))).data() || falla('Venta no encontrada.');
    if (v.anulada) falla('Esta venta ya estaba anulada.');
    const prods = await leerProductos(t, v.items.map((i) => i.producto_id));
    prods.forEach((p, k) => {
      t.update(ref('productos', p.id), { [`stock.${v.sucursal_id}`]: stockEn(p, v.sucursal_id) + v.items[k].cantidad });
      anotarStock(t, c, p, v.sucursal_id, v.items[k].cantidad, 'anulación', 'Anulación venta N° ' + id);
    });
    t.update(ref('ventas', id), { anulada: 1, anulada_por: c.usuario.id, anulada_fecha: ahora() });
    v.pagos.forEach((p) => { if (p.monto > 0) anotarCaja(t, c, v.sucursal_id, 'egreso', 'anulación', 'Anulación venta N° ' + id, p.monto, p.metodo, { venta_id: id }); });
    // La venta se descuenta del día en que se hizo; el dinero sale de la caja de hoy.
    sumarResumen(t, v.fecha.slice(0, 10), v.sucursal_id, resumenDeVenta(v, -1));
    sumarResumen(t, hoy(), v.sucursal_id, { egresos: increment(v.total) });
  });
  return verVenta({ id });
}

// ---------- compras ----------
async function comprar(d, c) {
  const suc = idONull(d.sucursal_id) || conSucursal(c), pedido = agrupar(d.items), metodo = metodoValido(d.metodo_pago);
  const proveedor_id = idONull(d.proveedor_id), prov = nombreDe(await lista('proveedores'), proveedor_id);
  return transaccion(async (t) => {
    const [num, prods] = await Promise.all([siguiente(t, 'compras'), leerProductos(t, pedido.map((i) => i.id))]);
    const items = prods.map((p, k) => ({ producto_id: p.id, nombre: p.nombre, cantidad: pedido[k].cantidad, costo: pedido[k].costo, subtotal: red(pedido[k].costo * pedido[k].cantidad) }));
    const total = red(items.reduce((s, i) => s + i.subtotal, 0)), detalleCompra = 'Compra N° ' + num.n;
    num.guardar();
    t.set(ref('compras', num.n), { id: num.n, fecha: ahora(), sucursal_id: suc, usuario_id: c.usuario.id, proveedor_id, total, metodo_pago: metodo, notas: texto(d.notas), items });
    prods.forEach((p, k) => {
      const cambio = { [`stock.${suc}`]: stockEn(p, suc) + items[k].cantidad };
      if (items[k].costo > 0) cambio.precio_costo = items[k].costo;
      t.update(ref('productos', p.id), cambio);
      anotarStock(t, c, p, suc, items[k].cantidad, 'compra', detalleCompra);
    });
    if (d.registrar_en_caja !== false && total > 0) {
      anotarCaja(t, c, suc, 'egreso', 'compra', detalleCompra + (prov ? ' a ' + prov : ''), total, metodo, { compra_id: num.n });
      sumarResumen(t, hoy(), suc, { egresos: increment(total) });
    }
    return { id: num.n };
  });
}

async function conNombresCompra(x) {
  const [sucs, us, provs] = await Promise.all([sucursales(), usuarios(), lista('proveedores')]);
  return { ...limpio(x), sucursal: nombreDe(sucs, x.sucursal_id), usuario: nombreDe(us, x.usuario_id), proveedor: nombreDe(provs, x.proveedor_id), unidades: x.items.reduce((s, i) => s + i.cantidad, 0) };
}
async function listarCompras(d, c) {
  const { desde, hasta } = rango(d), suc = filtroSuc(d, c);
  const cs = await vivo(`compras_${desde}_${hasta}`, porFecha('compras', null, desde, hasta, 500));
  return Promise.all(cs.filter((x) => !suc || x.sucursal_id === suc).map(conNombresCompra));
}
async function verCompra(d) {
  return conNombresCompra((await getDoc(ref('compras', idONull(d.id)))).data() || falla('Compra no encontrada.'));
}

// ---------- estadísticas ----------
async function tablero(d, c) {
  const { desde, hasta } = rango(d), suc = filtroSuc(d, c);
  const [res, prods, us, todas] = await Promise.all([
    vivo(`resumen_${desde}_${hasta}`, query(collection(db, 'resumenes'), where('dia', '>=', desde), where('dia', '<=', hasta))), productos(), usuarios(), sucursales()]);
  const sucs = todas.filter((s) => s.activo && (!suc || s.id === suc)).sort(porNombre);
  const ventas = { cantidad: 0, total: 0, ganancia: 0, unidades: 0 }, cajaT = { ingresos: 0, egresos: 0 };
  const porSuc = Object.fromEntries(sucs.map((s) => [s.id, { id: s.id, nombre: s.nombre, ventas: 0, total: 0, ganancia: 0, ingresos: 0, egresos: 0, balance: 0 }]));
  const dias = {}, vend = {}, met = {}, top = {}, gen = {};
  const sumar = (m, k, base, x) => { const o = (m[k] ||= { ...base, cantidad: 0, unidades: 0, total: 0 }); o.cantidad += x.cantidad || 0; o.unidades += x.unidades || 0; o.total = red(o.total + (x.total || 0)); };
  res.filter((r) => !suc || r.sucursal_id === suc).forEach((r) => {
    const n = r.ventas || 0, total = r.total || 0, gan = total - (r.costo || 0), ing = r.ingresos || 0, egr = r.egresos || 0, s = porSuc[r.sucursal_id];
    ventas.cantidad += n; ventas.total += total; ventas.ganancia += gan; ventas.unidades += r.unidades || 0;
    cajaT.ingresos += ing; cajaT.egresos += egr;
    if (s) { s.ventas += n; s.total += total; s.ganancia += gan; s.ingresos += ing; s.egresos += egr; s.balance = s.ingresos - s.egresos; }
    if (n) sumar(dias, r.dia, { dia: r.dia }, { cantidad: n, total });
    Object.entries(r.vendedores || {}).forEach(([id, x]) => sumar(vend, id, { nombre: nombreDe(us, Number(id)) || '¿?' }, x));
    Object.entries(r.metodos || {}).forEach(([m, x]) => sumar(met, m, { metodo: m }, x));
    Object.entries(r.productos || {}).forEach(([id, x]) => {
      const p = prods.find((q) => q.id === Number(id)), g = p?.genero || 'Sin género';
      sumar(top, id, { nombre: p?.nombre || '¿?' }, x);
      sumar(gen, g, { genero: g }, x);
    });
  });
  const orden = (m, f = (a, b) => b.total - a.total) => Object.values(m).filter((x) => x.cantidad > 0 || x.unidades > 0).sort(f);
  const stockBajo = prods.filter((p) => p.activo).flatMap((p) => sucs.map((s) => ({ id: p.id, nombre: p.nombre, sucursal: s.nombre, cantidad: stockEn(p, s.id), stock_minimo: p.stock_minimo })))
    .filter((x) => x.cantidad <= x.stock_minimo).sort((a, b) => a.cantidad - b.cantidad || a.nombre.localeCompare(b.nombre));
  return {
    desde, hasta, ventas, caja: cajaT, porSucursal: Object.values(porSuc), porDia: orden(dias, (a, b) => (a.dia < b.dia ? -1 : 1)),
    topProductos: orden(top, (a, b) => b.unidades - a.unidades || b.total - a.total).slice(0, 10), porVendedor: orden(vend), porMetodo: orden(met), porGenero: orden(gen), stockBajo: stockBajo.slice(0, 30),
  };
}

async function estado() {
  const g = await getDoc(ref('config', 'general'));
  return { configurado: g.exists(), negocio: NEGOCIO };
}

// ---------- puerta de entrada (la usa la pantalla) ----------
const PUBLICAS = { estado, configurar, ingresar, salir };
const CON_SESION = {
  yo, listar, guardar, productos: listarProductos, pantallaVender, inventario, movimientosStock, vender, ventas: listarVentas, venta: verVenta,
  caja, abrirCaja, cerrarCaja, movimientoCaja, historialCaja, perfil,
};
const SOLO_ADMIN = {
  responsive: cambiarResponsive,
  cambiarSucursal, usuarios: listarUsuarios, guardarUsuario, guardarProducto, ajustarStock, transferirStock, anularVenta,
  comprar, compras: listarCompras, compra: verCompra, tablero,
};
const MENSAJES = {
  'permission-denied': 'No tiene permiso para hacer esto.',
  unavailable: 'No hay conexión a internet. Intente de nuevo.',
  'auth/network-request-failed': 'No hay conexión a internet. Intente de nuevo.',
  'resource-exhausted': 'Se alcanzó el límite gratuito de Firebase por hoy.',
  'auth/too-many-requests': 'Demasiados intentos. Espere unos minutos y vuelva a probar.',
};

export async function api(accion, token, datos) {
  try {
    let data;
    if (PUBLICAS[accion]) data = await PUBLICAS[accion](datos || {});
    else {
      const f = CON_SESION[accion] || SOLO_ADMIN[accion] || falla('Acción desconocida.');
      const c = await contexto();
      if (SOLO_ADMIN[accion] && !c.esAdmin) falla('No tiene permiso para hacer esto.');
      data = await f(datos || {}, c);
    }
    return JSON.stringify({ ok: true, data: data ?? null });
  } catch (e) {
    if (e.aviso) return JSON.stringify({ ok: false, error: e.message, sesion: e.sesion });
    console.error(accion, e);
    return JSON.stringify({ ok: false, error: MENSAJES[e.code] || 'Ocurrió un error inesperado: ' + (e.message || e) });
  }
}
