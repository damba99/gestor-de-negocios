// Tres niveles de usuario (armar.js mete esto dentro de la página, antes de iniciar):
//  - admin: el dueño del sistema. Hay uno solo y maneja a todos.
//  - encargado: maneja el negocio y a los vendedores; de los demás solo cambia su propio perfil.
//  - vendedor: vende, usa la caja y ve el stock de su sucursal.
const ROLES = { admin: 'Administrador', encargado: 'Encargado', vendedor: 'Vendedor' };
ESCRIBEN.push('perfil');

const _dibujarMarco = dibujarMarco;
dibujarMarco = function () {
  _dibujarMarco();
  $('.quien .sub').textContent = ROLES[E.yo.usuario.rol];
  const b = document.createElement('button');
  b.className = 'boton chico';
  b.textContent = 'Mi perfil';
  b.style.marginBottom = '.5rem';
  b.onclick = miPerfil;
  $('#btn-salir').before(b);
};

function miPerfil() {
  const u = E.yo.usuario;
  return modal({
    titulo: 'Mi perfil',
    cuerpo: `<form><p>Usuario: <strong>${esc(u.usuario)}</strong> (${ROLES[u.rol]})</p>${campos([
      ...(E.yo.esAdmin ? [{ n: 'nombre', t: 'Su nombre', req: true }] : []),
      { n: 'actual', t: 'Contraseña actual', tipo: 'clave', ayuda: 'Solo hace falta para cambiar la contraseña.' },
      { n: 'nueva', t: 'Contraseña nueva', tipo: 'clave', ayuda: 'Déjela vacía para no cambiarla. Al menos 6 letras o números.' },
    ], u)}</form>`,
    alAbrir: activarForm,
    botones: [{ txt: 'Cancelar', valor: false }, {
      txt: 'Guardar', clase: 'principal',
      accion: async (capa) => {
        const { nombre } = await api('perfil', leerForm(capa));
        guardarYo({ ...E.yo, usuario: { ...E.yo.usuario, nombre } });
        $('.quien p').firstChild.textContent = nombre;
        aviso('Perfil guardado.', 'ok');
      },
    }],
  });
}

VISTAS.usuarios = async (main, op = {}) => {
  const lista = await datosRapidos('usuarios', {}, repintarSiSePuede('usuarios'), op.fresco);
  const dueno = E.yo.usuario.rol === 'admin';
  const esMio = (u) => u.id === E.yo.usuario.id;
  const puede = (u) => esMio(u) || dueno || u.rol === 'vendedor';
  main.innerHTML = `<div class="cabecera"><h1>Usuarios</h1><button class="boton principal" id="btn-nuevo">＋ ${dueno ? 'Nuevo usuario' : 'Nuevo vendedor'}</button></div>
    <p>Cada persona que usa el sistema tiene su propio usuario. Así cada venta queda registrada con quién la hizo.</p>
    <div class="panel" style="padding:0"><div class="tabla-envoltura"><table><thead><tr><th>Nombre</th><th>Usuario</th><th>Permiso</th><th>Sucursal</th></tr></thead>
    <tbody>${lista.map((u) => `<tr class="${puede(u) ? 'clic' : ''} ${u.activo ? '' : 'apagado'}" ${puede(u) ? `data-u="${u.id}" tabindex="0"` : ''}><td><strong>${esc(u.nombre)}</strong>${esMio(u) ? ' (usted)' : ''}${u.activo ? '' : ' <span class="etq mal">Dado de baja</span>'}</td>
      <td>${esc(u.usuario)}</td><td><span class="etq ${u.rol === 'vendedor' ? 'ok' : u.rol === 'admin' ? 'replica' : 'neutro'}">${ROLES[u.rol]}</span></td><td>${esc(u.sucursal)}</td></tr>`).join('')}</tbody></table></div></div>`;
  const editar = (u) => modal({
    titulo: u ? 'Modificar usuario' : dueno ? 'Nuevo usuario' : 'Nuevo vendedor',
    cuerpo: `<form>${campos([
      { n: 'nombre', t: 'Nombre de la persona', req: true },
      { n: 'usuario', t: 'Usuario para ingresar', req: true, ayuda: 'Una palabra, sin espacios ni tildes. Por ejemplo: juan' },
      { n: 'clave', t: u ? 'Nueva contraseña' : 'Contraseña', tipo: 'clave', req: !u, ayuda: u ? 'Déjela vacía para no cambiarla.' : 'Al menos 6 letras o números.' },
      ...(dueno ? [{ n: 'rol', t: 'Permiso', tipo: 'opciones', def: 'vendedor', ops: [['vendedor', 'Vendedor'], ['encargado', 'Encargado']] }] : []),
      { n: 'sucursal_id', t: 'Sucursal donde trabaja', tipo: 'select', ops: E.yo.sucursales.map((s) => [s.id, s.nombre]), def: E.yo.sucursalId },
      ...(u ? [{ n: 'activo', t: 'Estado', tipo: 'opciones', ops: [['1', 'Puede ingresar'], ['0', 'Dado de baja']] }] : []),
    ], u ? { ...u, activo: String(u.activo ? 1 : 0) } : {})}
      <p class="sub">El vendedor vende, ve el stock y maneja la caja de su sucursal.${dueno ? ' El encargado además ve el resumen de todas las sucursales, carga perfumes y compras, anula ventas y maneja a los vendedores.' : ''}</p></form>`,
    alAbrir: activarForm,
    botones: [{ txt: 'Cancelar', valor: false }, {
      txt: 'Guardar', clase: 'principal',
      accion: async (capa) => {
        const d = leerForm(capa);
        if (u) d.id = u.id;
        d.activo = d.activo !== '0';
        await api('guardarUsuario', d);
        aviso('Usuario guardado.', 'ok');
        VISTAS.usuarios(main, { fresco: true });
      },
    }],
  });
  $('#btn-nuevo').onclick = () => editar(null);
  $$('[data-u]', main).forEach((tr) => {
    const u = lista.find((x) => x.id === Number(tr.dataset.u));
    const abrir = () => (esMio(u) ? miPerfil() : editar(u));
    tr.onclick = abrir;
    tr.onkeydown = (e) => { if (e.key === 'Enter') abrir(); };
  });
};

