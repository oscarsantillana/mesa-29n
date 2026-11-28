# Mesa 29N

Guía personal para quien preside una Mesa electoral el 29N de 2026, en la provincia de Barcelona. Al abrirla muestra la tarea que toca, quién la hace y cómo saber que está terminada. Las incidencias están a un par de toques y no hacen perder el punto de la jornada.

[Abrir Mesa 29N en GitHub Pages](https://oscarsantillana.github.io/mesa-29n/)

- **Fuente:** el PDF del *Manual de instrucciones para las personas que integran las Mesas electorales* (copia en `pdf/`) y su guía de consulta, `manual-mesa-electoral-29n-2026.md`. Las referencias «PDF n» indican la página del archivo contando la portada.
- **Privacidad:** no hay servidor ni base de datos. El progreso (marcas e interrupciones con sus horas) se guarda solo en el dispositivo, en `localStorage`. La app no recoge ningún dato de electores.
- **Sin conexión:** después de la primera carga por HTTPS, la app, las incidencias, las 37 páginas del manual en imagen y el PDF quedan guardados en el dispositivo. Las páginas se consultan sin conexión en el visor de la app. El PDF completo se abre desde la copia guardada mediante *Compartir* (Libros o Archivos); hay que comprobarlo en el iPhone en modo avión.

## Servir por HTTPS

Son archivos estáticos y no requieren compilación. iOS solo activa el modo sin conexión con un certificado HTTPS de confianza. Hay dos opciones:

Publica **solo los activos de la PWA**: `index.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/`, `icons/` y `pdf/` (la misma lista que guarda el service worker). No publiques `tests/`, `package.json`, el `.md` ni ningún certificado o clave.

1. **Alojamiento estático propio** (GitHub Pages, Netlify, Cloudflare Pages, un servidor propio…). Sube solo esos archivos y carpetas. Funciona también dentro de una subcarpeta, porque todas las rutas son relativas.
2. **En la red local con un certificado de confianza**, por ejemplo con [mkcert](https://github.com/FiloSottile/mkcert). Genera los certificados **fuera** de la carpeta que se sirve y sirve una copia que contenga solo los activos:
   ```sh
   # desde la carpeta del proyecto
   mkdir -p ../mesa29n-certs ../mesa29n-publicar
   rsync -a --delete index.html manifest.webmanifest sw.js css js icons pdf ../mesa29n-publicar/
   cd ../mesa29n-certs
   mkcert -install && mkcert 192.168.1.50                       # tu IP local
   npx http-server ../mesa29n-publicar -S -C 192.168.1.50.pem -K 192.168.1.50-key.pem -p 8443
   ```
   Así la clave privada (`*-key.pem`) nunca queda dentro de lo que se sirve. Si cambias algún archivo, repite el `rsync`.
   En el iPhone hay que instalar la CA raíz de mkcert (`mkcert -CAROOT`, archivo `rootCA.pem`, enviado por AirDrop; nunca `rootCA-key.pem`). Primero se instala el perfil en *Ajustes → Perfil descargado* (o *General → VPN y gestión de dispositivos*). Después se activa en *Ajustes → General → Información → Ajustes de confianza de certificados*.

Para probar en el ordenador basta con `npm start` (abre http://localhost:8029). `localhost` cuenta como contexto seguro. Ese servidor (`tests/server.js`) es solo para desarrollo local: escucha en 127.0.0.1 y no debe usarse para publicar.

## Instalar en el iPhone (Safari)

1. Abre la URL HTTPS en **Safari**.
2. Pulsa *Compartir → Añadir a pantalla de inicio → Añadir*.
3. **Abre la app desde el icono una vez con conexión.** La app instalada tiene un almacenamiento distinto del de Safari, así que tiene que guardar los archivos desde ahí. Mientras los descarga, *Jornada → Esta app* indica «Guardando los archivos para uso sin conexión…» (si la descarga falla, lo dice); al terminar debe aparecer «✓ Lista para usarse sin conexión».
4. **Comprueba el día antes en modo avión** que se abre, que aparecen las incidencias y que se ven las páginas del manual.

Las apps añadidas a la pantalla de inicio no están sujetas al borrado por inactividad de Safari. Si se reinicia la jornada desde la app (con doble confirmación), se pierden las marcas: el reinicio sustituye lo guardado y nunca se une con la jornada anterior. Si en ese momento el dispositivo no deja guardar, el reinicio queda solo en pantalla con un aviso fijo y se guarda en cuanto se recupere el acceso; si la app se cierra antes, vuelve a aparecer la jornada anterior.

## Uso

- **Ahora:** la fase actual (con su recuento de pasos) y la tarea que toca, con la lista completa de pasos y el resumen de la fase encima de ella. Las marcas se quitan tocándolas otra vez, y tras cada marca aparece *Deshacer*. Al marcar desde la lista, el paso se queda en su sitio; al marcar desde «Ahora toca», la pantalla lleva a la siguiente tarea, siempre visible bajo la cabecera. **La fase nunca avanza por la hora**: se pasa con un botón, que avisa si quedan pasos sin marcar. Al completar una fase, el botón «Pasar a…» aparece en la propia tarjeta «Fase completa».
- **Votación:** el procedimiento que se repite con cada votante (seis pasos numerados, cada uno con quién actúa; el de la Presidencia, destacado: recibir el sobre cerrado a la vista, decir el nombre y «vota» y devolverlo para que la persona lo introduzca en la urna). Con la votación abierta es lo primero que se ve en «Ahora»; la vigilancia de papeletas y orden queda debajo y su marca solo se usa al llegar la hora de cierre. Incluye un cronómetro de interrupciones, con un acceso directo arriba («¿Faltan papeletas? Cronómetro de interrupción»). Guarda la hora de inicio y fin de cada una y suma las duraciones exactas: la prórroga y la hora de cierre se muestran al segundo (por ejemplo, 4 min 1 s → cierre 20:04:01). Avisa al acercarse a una hora, al llegar a una hora (el máximo, PDF 24) y al superarla (puede suspenderse, PDF 25). Al reabrir la app, la interrupción sigue contando desde su hora real de inicio. Mientras haya una interrupción abierta se ve en la cabecera y en cualquier fase, con acceso al cronómetro y al procedimiento de suspensión.
- **Suspensión:** la app nunca suspende sola. Si la Presidencia decide suspender (por una interrupción de más de una hora o por otra causa), puede registrarlo con confirmación; entonces se muestra el procedimiento de PDF 25 en lugar del cierre y el escrutinio ordinarios. El registro se puede anular si se marcó por error.
- **Escrutinio:** primero el Congreso. El Senado queda bloqueado hasta completar el Congreso, y muestra el límite de Barcelona de 3 candidatos.
- **Entrega:** los sobres 1+2 (juzgado) y el sobre 3 (Correos) se confirman por separado; mientras faltan las dos, arriba se listan ambas con un botón para ir a cada una. Con las dos confirmadas, desde la tarjeta o desde la lista, la pantalla lleva a «Entregas confirmadas» y el fin de funciones (PDF 16–17); si quedan pasos sin marcar en otras fases, se listan con un botón para ir a cada una. «Jornada concluida» aparece solo cuando todo está marcado, sin interrupción abierta ni suspensión registrada.
- **Cambiar de fase:** tanto «Pasar a…» como «Hacer esta la fase actual» avisan de los pasos pendientes que se dejan atrás y de una interrupción abierta.
- **Si no se puede guardar** (navegación privada, almacenamiento lleno o bloqueado): las marcas se conservan en memoria mientras la app siga abierta, aparece un aviso fijo en la cabecera y la app reintenta guardar al volver a ella, con la siguiente marca o con «Reintentar». El aviso dice siempre «No cierres la app»; si su explicación no cabe en la cabecera (pantalla pequeña o texto grande), se pliega en «Detalles». Todos los avisos de acciones (marcas, fases, interrupciones, suspensión) añaden «(sin guardar)» mientras dure el fallo, y *Jornada → Esta app* indica si el progreso está guardado. Lo ya guardado se lee siempre antes de escribir: con el almacenamiento lleno se sigue viendo la jornada guardada, y al recuperar el acceso los cambios nuevos se unen con ella, sin sustituirla (si hay dudas, por ejemplo fases distintas, se explica qué se ha conservado). Mientras no se pueda leer lo guardado, no se escribe encima.
- **Incidencias:** búsqueda, temas y accesos rápidos. Cada incidencia indica quién actúa, qué hacer y en qué páginas del PDF está. La búsqueda entiende también palabras cotidianas que no usa el manual (por ejemplo «policía», «mossos», «guardia urbana», «carnet», «presidente», «ciego», «sordo», «JEZ», «periodista»), sin cambiar el texto de las fichas.
- **Manual:** visor de las páginas y PDF completo. El PDF se prepara una sola vez desde la copia guardada; si se pulsa antes de que esté listo, el botón indica «Preparando el PDF…». Si no hay copia guardada ni conexión, se avisa y se remite a las páginas del visor. Con texto grande, los botones del visor y de las confirmaciones pasan a otra fila en lugar de salirse de la pantalla.

La app no incluye teléfonos. El de la Junta Electoral de Zona lo facilita la persona representante de la Administración (PDF 23).

## Actualizar

Cada cambio que subas a `main` ejecuta las pruebas y, si pasan, publica la PWA en la misma dirección de GitHub Pages.

Si se cambia cualquier archivo, hay que subir `VERSION` en `sw.js` para que los dispositivos descarguen la nueva versión. La recibirán al abrir la app dos veces con conexión.

## Pruebas

```sh
npm test            # datos, lógica y precache (node:test, sin dependencias)
npm run test:e2e    # Chromium con viewport de iPhone: flujo, persistencia, modo sin conexión y regresiones de UX (tests/e2e-regresion.js)
```

`test:e2e` necesita el paquete `playwright` o `playwright-core` (por ejemplo, `NODE_PATH=…/node_modules` o `PW_MODULE=…/playwright-core`) y un Chromium (`CHROMIUM_PATH=…` si no es el de Playwright). Las capturas se guardan en `$SHOTS` o en una carpeta temporal. Con `BROWSER=webkit` se ejecuta en WebKit; allí el modo sin conexión se prueba apagando el servidor de origen.

## Estructura

```
index.html  manifest.webmanifest  sw.js
css/styles.css
js/data.js     contenido: fases, pasos, incidencias y páginas del PDF
js/logic.js    estado y reglas (pura, probada)
js/app.js      interfaz
icons/         apple-touch-icon (180, opaco), 192, 512 y 512 maskable
pdf/           manual completo y páginas en imagen (p-01…p-37.jpg)
tests/         unit.test.js, e2e.js, e2e-regresion.js, server.js
```
