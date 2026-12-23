// Uso desde teléfonos: depende de ajustes/app.responsive en la base (si no existe, es false).
// El administrador entra siempre. No es una medida de seguridad: solo decide qué se muestra.
const esTelefono = () => navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) < 600;

// Sin permiso, la pantalla queda siempre como en computadora: en una ventana chica no se acomoda, se desplaza.
let _reglasChicas;
function ajustarAncho() {
  const fijo = !!E.yo && !E.yo.responsive && E.yo.usuario.rol !== 'admin' && !esTelefono();
  _reglasChicas ||= [...document.styleSheets].flatMap((h) => { try { return [...h.cssRules]; } catch (e) { return []; } }) // la hoja de letras es de otro sitio
    .filter((r) => r.media && r.media.mediaText.includes('max-width: 860px')).map((r) => ({ r, original: r.media.mediaText }));
  _reglasChicas.forEach(({ r, original }) => { r.media.mediaText = fijo ? 'not all' : original; });
  document.body.style.minWidth = fijo ? '900px' : '';
  $('meta[name=viewport]').content = fijo ? 'width=900' : 'width=device-width, initial-scale=1'; // tablets
}
const _ingresoSinTelefono = pantallaIngreso;
pantallaIngreso = function (negocio) { ajustarAncho(); _ingresoSinTelefono(negocio); };

const _marcoSinTelefono = dibujarMarco;
dibujarMarco = function () {
  E.bloqueado = esTelefono() && !E.yo.responsive && E.yo.usuario.rol !== 'admin';
  ajustarAncho();
  if (!E.bloqueado) return _marcoSinTelefono();
  $('#app').innerHTML = `<div class="ingreso-pagina"><div class="ingreso-caja" style="text-align:center"><h1>Ingrese desde una computadora</h1>
    <p>Por ahora, el sistema está habilitado para usarse en computadora.</p><button class="boton principal" id="btn-salir-tel">Salir</button></div></div>`;
  $('#btn-salir-tel').onclick = () => { api('salir').catch(() => {}); cerrarSesionLocal(); location.hash = ''; iniciar(); };
};

// Si el administrador lo activa o desactiva, a los demás les cambia sin recargar.
const _cambioDatos = window.alCambiarDatos;
window.alCambiarDatos = () => {
  if (!E.bloqueado) _cambioDatos?.();
  if (!E.yo || E.yo.usuario.rol === 'admin') return;
  api('yo').then((yo) => {
    if (!E.yo || yo.responsive === E.yo.responsive) return;
    guardarYo(yo);
    if (!esTelefono()) return ajustarAncho(); // en computadora no se toca lo que está haciendo
    dibujarMarco();
    mostrarVista();
  }).catch(() => {});
};

const _usuariosSinTelefono = VISTAS.usuarios;
VISTAS.usuarios = async (main, op) => {
  await _usuariosSinTelefono(main, op);
  if (E.yo.usuario.rol !== 'admin') return;
  const si = E.yo.responsive;
  main.insertAdjacentHTML('beforeend', `<div class="panel"><h2>Uso desde teléfonos</h2>
    <p>${si ? '<strong class="mas">Activado.</strong> Todos pueden entrar desde el teléfono.' : '<strong class="menos">Desactivado.</strong> Los demás usuarios solo entran desde una computadora. Usted puede entrar siempre.'}</p>
    <button class="boton ${si ? 'rojo' : 'verde'}" id="btn-tel">${si ? 'Desactivar' : 'Activar para todos'}</button></div>`);
  $('#btn-tel').onclick = (ev) => conBoton(ev.target, async () => {
    await api('responsive', { valor: !si });
    guardarYo({ ...E.yo, responsive: !si });
    aviso(si ? 'Uso desde teléfonos desactivado.' : 'Uso desde teléfonos activado.', 'ok');
    VISTAS.usuarios(main);
  }).catch(() => {});
};

