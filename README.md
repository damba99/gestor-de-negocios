# Gestor de Negocios

Sistema de gestión para una perfumería con varias sucursales: ventas (con pago combinado efectivo + otra forma), caja con apertura y cierre, stock por sucursal, compras a proveedores, clientes, usuarios con permisos y un resumen con estadísticas por sucursal. La interfaz está pensada para que sea fácil de usar para cualquier persona, también para gente mayor.

**Entrar al sistema:** <https://damba99.github.io/gestor-de-negocios/>

## Cómo está hecho

- Funciona entero sobre **Google Apps Script**. Los datos se guardan en una planilla de **Google Sheets**, sin servidores ni servicios pagos.
- `apps-script/`: el código que corre en Google (`Codigo.gs`, la lógica; `Index.html`, la pantalla).
- `docs/`: la página de GitHub Pages que lleva al sistema.
- `dev/simulador.js`: imita Google Sheets para probar en la computadora (`node dev/simulador.js` y abrir <http://localhost:3210>).

La instalación y las actualizaciones están explicadas en [INSTRUCCIONES.md](INSTRUCCIONES.md).
