# Gestor de Negocios: cómo instalarlo

La app funciona entera dentro de Google y es gratis. Los datos quedan en una planilla de Google Sheets de su cuenta, y la app se abre con un link desde cualquier computadora o celular de cualquier sucursal.

## Instalación (una sola vez, unos 10 minutos)

1. Entre a <https://sheets.google.com> con la cuenta de Google del negocio y cree una **planilla en blanco**. Póngale un nombre, por ejemplo "Gestor de Negocios - Datos".
2. En la planilla, abra el menú **Extensiones → Apps Script**. Se abre el editor de código.
3. **Archivo de código:**
   - A la izquierda aparece `Código.gs`. Borre todo lo que tenga adentro.
   - Copie y pegue todo el contenido de [`apps-script/Codigo.gs`](apps-script/Codigo.gs).
4. **Archivo de la pantalla:**
   - Toque el **+** junto a "Archivos" y elija **HTML**.
   - Llámelo exactamente `Index`, sin ".html" (Google lo agrega solo).
   - Borre lo que tenga y pegue todo el contenido de [`apps-script/Index.html`](apps-script/Index.html).
5. Guarde con el ícono del disquete o con **Ctrl + S**.
6. Arriba a la derecha toque **Implementar → Nueva implementación**.
   - En "Seleccionar tipo" (el engranaje) elija **Aplicación web**.
   - **Ejecutar como:** Yo.
   - **Quién tiene acceso:** Cualquier persona.
   - Toque **Implementar**.
7. Google le va a pedir **autorizar el acceso**. Elija su cuenta. Si aparece "Google no verificó esta app", toque **Configuración avanzada → Ir a (nombre del proyecto)** y después **Permitir**. Es normal: la app es suya y solo accede a esta planilla.
8. Copie la **URL de la aplicación web** (termina en `/exec`). **Ese es el link del sistema.**
9. Abra el link. La primera vez le pide el nombre del negocio, la primera sucursal y su usuario de administrador.

> Con "Cualquier persona", los empleados no necesitan cuenta de Google. Entran con el usuario y la contraseña que usted les cree dentro del sistema, en la sección **Usuarios**.

### Consejo para los vendedores

En cada computadora o celular de las sucursales, abra el link y agréguelo a favoritos. En el celular conviene usar **"Agregar a la pantalla de inicio"**, así queda como un ícono más.

## Cómo actualizar el código más adelante

Esta carpeta ya está conectada al proyecto de Google con **clasp** (archivo `.clasp.json`). Para subir cambios, abra una terminal en la carpeta y ejecute:

```
clasp push --force
clasp update-deployment AKfycbyh3c38xFGtZwvX9fVu3OOmPJB2uqpfYjPUJRcNKwgFMEiepsbANWri8E9lImLWnrYNvQ --description "Nueva versión"
```

El primer comando sube el código y el segundo pone la versión nueva en el link que ya usan todos. El link no cambia.

Sin clasp también se puede: pegue la versión nueva en el editor y vaya a **Implementar → Administrar implementaciones → editar (lápiz) → Versión: Nueva versión → Implementar**.

## Dónde quedan los datos

Cada sección es una pestaña de la planilla: `Productos`, `Ventas`, `VentaItems`, `CajaMovimientos`, `Stock`, etc. Se pueden mirar y exportar, pero **no conviene editarlas a mano**: borrar filas o cambiar columnas puede desordenar el sistema. Para corregir algo, hágalo desde la app.

Para tener una copia de seguridad: **Archivo → Hacer una copia** en la planilla, o **Archivo → Descargar → Microsoft Excel**.

## Qué hace cada perfil

- **Administrador:** ve todo. Tiene el resumen con estadísticas de todas las sucursales, carga perfumes y compras, corrige stock, pasa mercadería entre sucursales, anula ventas y maneja usuarios. Puede cambiar de sucursal desde el menú.
- **Vendedor:** vende, maneja la caja, carga clientes y ve el stock, todo de su propia sucursal.

## Límites a tener en cuenta

- Cada acción tarda 1 o 2 segundos porque la hace Google.
- Google Sheets aguanta bien decenas de miles de ventas. Si el negocio crece mucho (más de 50.000 ventas), conviene archivar los años viejos en otra planilla.
- Si dos vendedores cobran exactamente al mismo tiempo, uno espera unos segundos. Nunca se pisan los datos.

## Probar en la computadora sin Google (para quien programa)

Hay un simulador que imita Google Sheets:

```
node dev/simulador.js
```

Después abra <http://localhost:3210>. Los datos de prueba se guardan en `dev/datos-simulador.json` (bórrelo para empezar de cero). Requiere Node.js 18 o superior.
