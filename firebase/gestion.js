// Área "Gestión": clientes, proveedores y sucursales en un solo botón del menú, con pestañas adentro.
// El vendedor solo maneja clientes, así que lo sigue viendo directo en el menú.
const GESTION = ['clientes', 'proveedores', 'sucursales'];

const _marcoSinGestion = dibujarMarco;
dibujarMarco = function () {
  _marcoSinGestion();
  if (!E.yo.esAdmin) return;
  const links = GESTION.map((v) => $(`.nav a[data-vista="${v}"]`));
  links[0].insertAdjacentHTML('beforebegin', '<a href="#clientes" data-vista="gestion"><span class="ico" aria-hidden="true">🗂️</span>Gestión</a>');
  links.forEach((a) => a.remove());
};

GESTION.forEach((vista) => {
  const dibujar = VISTAS[vista];
  VISTAS[vista] = async (main, op) => {
    const marcar = () => $('.nav a[data-vista="gestion"]')?.setAttribute('aria-current', 'page');
    marcar();
    await dibujar(main, op);
    if (!E.yo.esAdmin) return;
    marcar();
    main.insertAdjacentHTML('afterbegin', `<nav class="grupo-opciones pestanas" aria-label="Gestión">${GESTION.map((v) => {
      const m = MENU.find((x) => x.id === v);
      return `<a class="opcion" href="#${v}" ${v === vista ? 'aria-current="page"' : ''}><span aria-hidden="true">${m.ico}</span> ${m.txt}</a>`;
    }).join('')}</nav>`);
  };
});

