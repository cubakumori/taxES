# Contribuir a taxES

Guía técnica para contribuciones y mantenimiento. Si tienes una duda concreta sobre normativa fiscal o el proyecto en general, abre un *issue* antes de mandar un PR.

---

## Setup local

```bash
git clone <repo-url> taxES
cd taxES
npm install
npm run dev       # Vite + Express en http://localhost:5173
```

El servidor escucha solo en `127.0.0.1`: en dev Vite sirve la raíz del proyecto, y `samples/` puede contener extractos reales. No arranques `npm run dev` con `HOST=0.0.0.0`.

Requisitos:
- **Node 20+** (usamos `tsx` para ejecutar TypeScript directo, sin build step en dev).
- **npm** (no yarn/pnpm en la configuración actual, aunque debería funcionar).

---

## Comandos que usarás

```bash
npm run dev         # Servidor de desarrollo con HMR
npm run build       # Build de producción → dist/
npm start           # Sirve dist/ + /api/health en modo producción
npm run typecheck   # vue-tsc --noEmit (tipos estrictos)
npm test            # Suite Vitest (296 tests actualmente)
npm run test:watch  # Tests en watch mode
npm run fx:update   # Refresca src/lib/fx/bce-rates.json desde el BCE
npm run deploy:package 1.3.0   # Paquete para actualizar un servidor propio
npm run parse:sample      # Parsea un DividendReport.csv de samples/
npm run parse:activity    # Parsea un Informe de Actividad.csv de samples/
npm run render:irpf       # Imprime por consola el resumen IRPF contra samples/
```

---

## Arquitectura en una página

```
Archivo IBKR (CSV)  →  parser cliente  →  StatementDocument (normalizado)
                                            ↓
                                      merger (opcional, si hay 2 archivos)
                                            ↓
                   priorDocs (mismo accountId, años anteriores en IDB)
                   laterDocs (años posteriores: solo recompras anti-elusión)
                                            ↓
                   tipos de cambio manuales (applyManualFx: solo importes sin tipo)
                                            ↓
                   parte del titular (applyOwnershipShare, dentro de applyRules)
                                            ↓
                                      motor de reglas (rules_IRPF_YYYY)
                                         ├─ dividendos + doble imposición
                                         ├─ intereses (casilla 0027)
                                         ├─ gastos de administración y depósito (0037)
                                         └─ FIFO plusvalías/minusvalías
                                            ↓
                                      IrpfSummary (casillas + avisos)
                                            ↓
                UI + PDF (Print) + export JSON/CSV + backup cifrado
```

Capas:

| Capa | Carpeta | Qué contiene |
|---|---|---|
| Parser | `src/lib/parser/` | Tokenizer CSV + parsers específicos por broker + merger + `schema.ts` (validación zod de los documentos importados) |
| Motor de reglas | `src/lib/rules/` | `rules_IRPF_YYYY.ts` (una por ejercicio fiscal), `fifo.ts` (plusvalías FIFO), `gastos.ts` (gastos de administración y depósito), `intereses.ts` (casilla 0027), `titularidad.ts` (parte de cada titular), `engines.ts` (registro de motores y elección por ejercicio), `normativa.ts` (fuentes oficiales por ejercicio), convenios, country names |
| FX | `src/lib/fx/` | Tipos de cambio del BCE (JSON cargado bajo demanda + lookup con fallback a día hábil anterior). Sin tipo, el importe queda marcado (`isFxMissing`) y no se calcula. `manual.ts`: tipos introducidos a mano por el usuario (puro, sin el histórico BCE: lo importa el store) |
| Storage | `src/lib/storage/` | Wrapper de IndexedDB + CRUD de sesiones + tipos de cambio manuales (`manual-fx.ts`, almacén `meta`) |
| Crypto | `src/lib/crypto/` | Envelope AES-GCM + PBKDF2 para el backup portable (Web Crypto, sin deps) |
| Export | `src/lib/export/` | Generadores CSV (resumen por país · dividendos · plusvalías · gastos de custodia · intereses) |
| UI | `src/components/`, `src/pages/` | Vue 3 Composition API + Pinia + Tailwind 4 |
| Composables | `src/composables/` | Hooks reactivos reutilizables (p. ej. `useAnnualChecklist` persiste el checklist anual por `(taxYear, accountId)` vía IDB) |
| PWA | `src/lib/pwa/` | Modo sin conexión: `sw.js` (plantilla del service worker, se publica legible), `precache.ts` (lista de ficheros y huellas, puro), `vite-plugin.ts` (genera `dist/sw.js` al compilar; en dev sirve `sw-retirada.js`), `register.ts` (registro y estado: sin conexión lista, versión nueva). Manifest e iconos en `public/` |

---

## Código: reglas que seguimos

### General
- **TypeScript estricto** (`strict: true` en `tsconfig.json`). No usar `any`; si no hay más remedio, explicar en comentario.
- **Imports ordenados** y usando los alias definidos (`@/`, `@components/`, `@lib/`, etc.).
- **No comments del tipo "this function does X"** si el nombre ya lo dice. Comentar solo el *por qué* cuando es no-obvio.

### Vue
- **Composition API con `<script setup lang="ts">`**.
- Nombrado: componentes en `PascalCase.vue`, páginas en `src/pages/`, componentes reutilizables en `src/components/`.
- Estado compartido en **Pinia**, preferentemente con sintaxis composition (`defineStore('x', () => { ... })`).

### Tailwind 4
- Directamente en el template. Sin `<style>` scoped salvo para cosas muy específicas (vista imprimible de `Print.vue`, por ejemplo).
- Variantes útiles del proyecto: `sm:`, `lg:`, `print:`, `hover:`, `focus:`.

### Tests
- **Vitest**. Ubicación: al lado del módulo, `foo.ts` + `foo.test.ts`.
- Para UI, por ahora no hay tests de componentes: la suite cubre la lógica pura y el store (`src/stores/session.test.ts`, con un doble de IndexedDB que clona como el real). Si añades componentes con lógica compleja, `@vue/test-utils` encaja.
- Fixtures sintéticos en `src/lib/__fixtures__.ts` (cuenta ficticia `U00001234`). **Nunca uses datos reales en tests.**

### Commits y PRs
- Mensajes en **español**, imperativo: *"añade parser de Degiro"*, *"corrige redondeo en doble imposición"*, *"refactoriza tokenizer CSV"*.
- Si tu cambio afecta a un concepto fiscal (casilla, convenio, ROC, etc.), menciónalo en el mensaje.
- Actualiza `CHANGELOG.md` con tu entrada bajo `## [Unreleased]`. Formato [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/).
- Si añades funcionalidad visible, considera también actualizar la página que corresponda según el tipo de contenido: `Concepts.vue` (teoría fiscal española), `PreparacionIbkr.vue` (operativa y documentos del broker), `RentaWeb.vue` (guía paso a paso para el formulario oficial).

---

## Tareas comunes

### Añadir un ejercicio fiscal nuevo (p. ej. IRPF 2026)

1. Copiar `src/lib/rules/rules_IRPF_2025.ts` a `rules_IRPF_2026.ts`. Cambiar `RULES_VERSION` y `RULES_TAX_YEAR`.
2. Revisar `src/lib/rules/treaty-rates.ts`: si algún convenio cambió con un protocolo, crear `treaty-rates_2026.ts` y usarlo desde el nuevo motor.
3. Actualizar la lógica según el Manual de Renta del ejercicio (casillas nuevas, tramos, etc.).
4. En `src/lib/rules/normativa.ts`, añadir `NORMATIVA_IRPF_2026` con las fuentes del ejercicio (Orden del modelo 100 en el BOE, Manual Práctico, ayuda de Renta Web: sus URLs llevan el año) y la fecha `verifiedOn`. Las vistas enlazan las fuentes por `id` con `FuenteLinks`, así que no hay que tocarlas.
5. **Duplicar los tests** en `rules_IRPF_2026.test.ts` con fixtures adaptadas.
6. Registrar motor y ficha en `RULES_ENGINES` (`src/lib/rules/engines.ts`). `applyRules()` lo elegirá para los extractos de ese ejercicio; los de ejercicios sin motor siguen usando el más cercano, con el aviso `rules-year-mismatch`.
7. El motor FIFO (`src/lib/rules/fifo.ts`) es agnóstico al ejercicio y se reutiliza; si cambia la regla anti-elusión (ventanas 2m / 1a) sí tocaría parametrizarlo.

### Añadir un broker nuevo (p. ej. Degiro)

1. Crear `src/lib/parser/<broker>/<broker>-statement.ts` que emita un `StatementDocument` con los eventos equivalentes.
2. Extender `detectIbkrFileType` (o crear un `detectFileType` genérico) para reconocer el nuevo formato.
3. Si el broker da el EUR ya calculado: úsalo. Si no: `getBceRateToEur()`.
4. Ajustar `Merger` para combinar fuentes de brokers distintos si es necesario.
5. Tests con fixture sintético.

### Añadir un artículo al acápite Conceptos

1. Añade la entrada en el array `groups` de `src/pages/Concepts.vue`.
2. Añade un `<article id="...">` con el contenido.
3. Respeta el estilo existente (breve, enlaces a fuentes oficiales AEAT/Hacienda, sin interpretar normativa).
4. Para las fuentes, usa `<FuenteLinks :ids="[...]" />`: si la fuente no está en `src/lib/rules/normativa.ts`, añádela allí con su `id` en vez de escribir la URL en la vista (las de la AEAT llevan el año y cambian cada ejercicio).

### Actualizar los tipos BCE

```bash
npm run fx:update
```

Descarga `eurofxref-hist.zip` del ECB, filtra a las 30 divisas que usamos y a desde 2020. Regenera `src/lib/fx/bce-rates.json`. Commitea el JSON.

Normalmente no hace falta hacerlo a mano: `.github/workflows/fx-update.yml` lo ejecuta cada lunes (y bajo demanda desde la pestaña Actions), pasa `typecheck + test + build` y commitea a `main` si los tipos han cambiado. El script no sobrescribe el JSON si la descarga parece truncada.

El histórico se carga bajo demanda junto con el parser del Informe de Actividad. Para que siga fuera del bundle inicial, no importes `@lib/fx/bce` ni `parseIbkrActivityStatement` de forma estática desde el store o los componentes (tampoco a través del barrel `@lib/parser`; los `import type` sí son seguros).

### Añadir un formato de export

1. Crea el generador en `src/lib/export/` (p. ej. `session-xlsx.ts`). Convenciones: una función pura por formato, sin acceso al DOM.
2. Expón un método en el store (`src/stores/session.ts`: `exportXxxFoo(): string | null`).
3. Añade entrada al menú de `ResultsView.vue`, usando `downloadTextFile` del módulo `csv.ts` o un helper análogo.
4. Tests del generador en `src/lib/export/xxx.test.ts`.

### Tocar el backup portable cifrado

El envelope está en `src/lib/crypto/envelope.ts`. Si cambias el formato:

- Sube `ENVELOPE_VERSION` y `PARSER_VERSION` de sesión no — cada uno versiona su esfera. **Cualquier cambio en lo que se cifra o se autentica exige subir la versión**: la 1.1.1 añadió AAD sin hacerlo y dejó ilegibles los backups anteriores.
- Mantén `decryptEnvelope` capaz de leer los formatos ya publicados (hoy: v2, v1 con AAD y v1 sin AAD). Los usuarios tienen backups en Drive. Hay un fixture de regresión de cada uno en `envelope.test.ts`; añade el del formato que sustituyas.
- El AAD canónico incluye la versión del formato y `iterations + salt + iv`. Si añades campos, mételos en `buildAad()` **bajo una versión nueva**; la cadena de las versiones anteriores no puede cambiar.
- No cambies de PBKDF2 → Argon2 sin plan de migración: los backups antiguos dejarían de abrirse.
- No bajes `MIN_PASSPHRASE_LENGTH` (12) ni `PBKDF2_MIN_ITERATIONS_ON_IMPORT` (100 000): son límites de seguridad mínima, no recomendaciones.
- Nunca loguees la passphrase ni el plaintext (evitar `console.log`).

### Tocar el modo sin conexión (PWA)

Todo está en `src/lib/pwa/`. El service worker solo actúa en producción: pruébalo con `npm run build` y `npm start`, no con `npm run dev`.

- **La lista de ficheros es el build entero**, también los chunks que se cargan con `import()` (cada página, el lector del Informe de Actividad). Si excluyes algo en `precache.ts`, sin conexión fallará lo que lo use.
- **Una versión nueva nunca se activa sola**: espera a que el usuario pulse «Recargar» en el aviso (`UpdateBanner.vue`), que manda `SKIP_WAITING`. No añadas `skipWaiting()` en la instalación: cambiaría la app a mitad de una sesión.
- **`sw.js` se publica tal cual** (solo se rellenan `VERSION` y `PRECACHE`): mantenlo legible y sin dependencias, que cualquiera pueda leerlo en `/sw.js`. Lo que puedas probar fuera del navegador, pruébalo en `sw.test.ts` (lo ejecuta en un entorno simulado).
- **Dev y producción comparten puerto** (5173). En dev, `/sw.js` es `sw-retirada.js`: si el navegador tenía el service worker de `npm start`, se da de baja y recarga. Si alguna vez hubiera que retirar el modo sin conexión de la web publicada, se publica ese fichero como `/sw.js`.
- Para probar sin conexión, basta con parar el servidor (o desconectar): la app debe cargar, cambiar de página y leer los extractos igual. Para probar el aviso, compila otra vez con un cambio (p. ej. `CF_PAGES_COMMIT_SHA=prueba123 npm run build`, que cambia el commit de «Acerca de») y recarga la página o espera a la comprobación periódica.
- **Iconos**: las fuentes son `public/icons/icon.svg` y `icon-maskable.svg` (fondo a sangre, el dibujo dentro del círculo del 80 %). Los PNG se generan con Chrome sin interfaz, por ejemplo para el de 512:

  ```bash
  printf '<html><body style="margin:0"><img src="file://%s/public/icons/icon.svg" width="512" height="512">' "$PWD" > /tmp/icono.html
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless --hide-scrollbars --force-device-scale-factor=1 --default-background-color=00000000 --window-size=512,512 --screenshot="$PWD/public/icons/icon-512.png" file:///tmp/icono.html
  ```

  Igual para `icon-192.png` (192), `icon-maskable-512.png` (512, desde `icon-maskable.svg`) y `apple-touch-icon.png` (180, desde `icon-maskable.svg`: iOS no admite transparencias).

---

## CI

`.github/workflows/ci.yml` corre en cada push/PR contra `main`:
1. `npm ci`
2. `npm run typecheck`
3. `npm test`
4. `npm run build`

`.github/workflows/fx-update.yml` es el único workflow con permiso de escritura: refresca los tipos BCE cada lunes (ver «Actualizar los tipos BCE»).

Un PR con ✗ roja no debería mergearse. Si el fallo es genuino, arréglalo antes de pedir review.

---

## Despliegue

taxES soporta dos canales de distribución que comparten el mismo build de Vite:

### A) Self-host con Express (`npm start`)

```bash
NODE_ENV=production npm start    # sirve dist/ + /api/health en 127.0.0.1:5173
```

Por defecto escucha solo en loopback, pensado para ir detrás de un proxy inverso en la misma máquina. Si el proxy está en otra máquina o el proceso corre en un contenedor, arranca con `HOST=0.0.0.0` (ver `.env.example`).

`server.ts` aplica `helmet` con CSP estricta. Apto para VPS propios o cualquier hosting Node. Sirve `sw.js` y `manifest.webmanifest` con `Cache-Control: no-cache` (`REVALIDATE_ALWAYS`).

### B) Hosting estático (Cloudflare Pages, Netlify, S3+CloudFront…)

Build command `npm run build`, publish directory `dist`. Los ficheros `public/_headers` y `public/_redirects` se copian automáticamente y aportan:

- La **misma CSP** que helmet (replicada como cabeceras estáticas).
- `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy` restrictiva, `Cross-Origin-Opener-Policy` y `Cross-Origin-Resource-Policy`.
- SPA fallback `/* /index.html 200` para que `vue-router` (modo history) no devuelva 404 al recargar rutas.
- `Cache-Control: no-cache` para `sw.js` y `manifest.webmanifest`: en una caché larga, los navegadores tardarían en ver que hay una versión nueva.

En un hosting estático sin `_headers` (Apache, nginx, S3…) hay que configurar a mano las mismas cabeceras, también el `no-cache` del service worker y del manifest, y enviar a `index.html` cualquier ruta que no sea un fichero.

Cloudflare Pages: variable de entorno `NODE_VERSION=20`, framework preset `None`, build command `npm run build`, output `dist`. Sin más config.

### C) Paquete para subir a un servidor propio

Cloudflare Pages no lo necesita: despliega solo en cada push a `main`. Para un servidor propio (hosting estático por FTP o SFTP, o la instalación con Express):

```bash
npm run deploy:package                    # paquete completo: instalación nueva
npm run deploy:package 1.3.0   # solo lo que cambió desde la v1.3.0
```

`scripts/package-release.ts` compila la versión actual y deja en `release/` (ignorada por git) una carpeta y su .zip con:

- `web/`: los ficheros de la web (`dist/` en la instalación con Express), más `version.json` con la versión, para saber después qué hay instalado.
- `servidor/`: `server.ts`, `api/`, `package.json`, `package-lock.json`, `tsconfig.json` y `.env.example`. Con una versión, solo los que cambiaron.
- `ELIMINAR.txt` (con una versión): ficheros que sobran en el servidor.
- `manifest.json`: huella SHA-256 de cada fichero de la web.
- `LEEME.md`: los pasos para cada canal, en el orden que evita servir un `index.html` que pida ficheros aún no subidos, con `sw.js` el último (si llegara antes, el service worker guardaría para usar sin conexión ficheros de la versión anterior). Dice también si hay que ejecutar `npm ci`.

La versión va como argumento suelto: npm se queda las opciones con guiones que no van detrás de `--`, así que `npm run deploy:package --since 1.3.0` no le llegaría entera al script (la forma `npm run deploy:package -- --since 1.3.0` también vale). Con ella, el script compila también la versión indicada (su etiqueta `vX.Y.Z`) en una carpeta temporal y compara fichero a fichero; si las dependencias no cambiaron, reutiliza `node_modules`. Se niega a empaquetar con cambios sin commit (`--allow-dirty` para forzarlo). La versión del paquete sale de `git describe`: `1.4.0` si HEAD está etiquetado, `1.3.0-2-gdcce591` si no.

Un cambio en código compartido cambia la huella de casi todos los ficheros JavaScript, así que el paquete de actualización a menudo lleva casi toda la web. Lo que ahorra es sobre todo saber qué borrar y en qué orden subir.

### Regla importante

**`server.ts` (helmet) y `public/_headers` deben mantenerse sincronizados.** Cualquier cambio en una directiva (CSP, XFO, Referrer-Policy, el `Cache-Control` del service worker y el manifest…) tiene que reflejarse en el otro fichero, o el comportamiento divergirá entre los dos canales y un usuario que mueva sesiones entre uno y otro lo notaría como bugs sutiles. Hay un comentario al inicio de cada fichero recordando esta regla.

---

## Seguridad y privacidad (importante)

- La app **nunca debe enviar datos de extracto a un servidor**. El backend Express que hay es para servir estáticos y endpoints triviales.
- Si añades cualquier funcionalidad que implique consulta externa (IA, sync, etc.), **debe ser opt-in explícito** y respetar el argumento privacy-first.
- **No comitear datos reales**: usa `samples/` (gitignored) para pruebas locales con extractos reales. Tampoco escribas nombres de archivo reales en scripts o comentarios (suelen llevar el número de cuenta): los scripts localizan el archivo por patrón con `scripts/find-sample.ts`.
- Todo lo que entra desde fuera del parser (una sesión JSON importada, un backup descifrado) se valida con `src/lib/parser/schema.ts` antes de llegar al store. Si amplías `StatementDocument`, amplía el esquema: una comprobación en compilación te avisará si divergen.
- Los textos que acaban en un CSV pasan por `toCsv()`, que neutraliza la inyección de fórmulas. No construyas CSV a mano.

---

## Dudas

- Para dudas **técnicas**: abre un issue en GitHub.
- Para dudas **fiscales** (qué casilla, qué convenio…): no son dudas del código; consulta el Manual AEAT o un asesor fiscal. La app implementa lo que el Manual dice de forma conservadora; cualquier interpretación agresiva se debate con un asesor, no se añade por defecto.

---

## Licencia

[AGPL-3.0-or-later](LICENSE). Cualquier contribución se acepta bajo esa misma licencia. Si el proyecto se desplegase como servicio en red, la licencia obliga a ofrecer el código fuente modificado a los usuarios del servicio.
