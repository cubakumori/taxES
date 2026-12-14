# taxES

[![CI](https://github.com/cubakumori/taxES/actions/workflows/ci.yml/badge.svg)](https://github.com/cubakumori/taxES/actions/workflows/ci.yml)

Prepara tu declaración de la renta española (IRPF) a partir del extracto anual de **Interactive Brokers**. Client-side puro: los datos nunca salen de tu navegador.

Foco: dividendos, intereses, retenciones, gastos de custodia, deducción por doble imposición internacional, y **plusvalías/minusvalías FIFO** por transmisión de valores. El resumen te da los importes exactos listos para volcar en las casillas de Renta Web, con el desglose por país, los avisos de retenciones por encima del convenio, y una guía paso a paso para el formulario oficial.

---

## Pruébalo ya en el navegador

**[taxes-2ut.pages.dev](https://taxes-2ut.pages.dev)** — sin instalar nada.

Sube tu `DividendReport.csv` o `Informe de Actividad.csv` directamente: el parseo corre 100 % en tu navegador, los archivos no se suben a ningún servidor. Hosting estático en Cloudflare Pages con CSP estricta — la app no tiene capacidad técnica de exfiltrar nada aunque quisiera.

Tras la primera visita **funciona sin conexión**: si no te fías, carga la página, desconecta internet y comprueba que todo sigue igual. También se puede **instalar como aplicación** desde Chrome, Edge o Safari («Añadir al Dock»); los pasos están en «Acerca de».

---

## Qué hace

- Parsea el `DividendReport.csv` y/o el `Informe de Actividad.csv` anual de IBKR.
- Calcula **Casilla 0029** (ingresos íntegros + retenciones practicadas en España).
- Calcula la **casilla 0027** (intereses de la cuenta) a partir de la sección de intereses del Informe de Actividad, con detalle línea a línea. Los intereses pagados (margen, saldo deudor) se señalan como no deducibles.
- Calcula los **gastos de administración y depósito** deducibles (casilla 0037, art. 26.1.a LIRPF) a partir de las comisiones de custodia del Informe de Actividad, con detalle línea a línea. Las comisiones de ADR se muestran aparte como posible gasto, sin sumarlas.
- Calcula la **deducción por doble imposición internacional** (base del ahorro) sobre el rendimiento neto extranjero, aplicando el tope del convenio bilateral con cada país. Destaca el excedente no recuperable.
- Calcula **ganancias y pérdidas patrimoniales FIFO** por transmisión de valores, agregando multi-año por `accountId`: una venta en 2025 puede consumir lotes cargados en la sesión de 2024 sin re-subir los CSV. Flags de **regla anti-elusión** (2 meses ES / 1 año resto) y **base de coste incompleta** cuando faltan compras previas.
- Separa correctamente el **Return of Capital** (no tributa; reduce coste de adquisición) del dividendo ordinario, y propaga el ajuste ROC a la base FIFO.
- Detecta eventos fuera del ejercicio (pay date en enero del año siguiente) por criterio de caja AEAT.
- Valida cruzadamente los totales entre ambos informes cuando subes los dos.
- Convierte divisas no-EUR a EUR usando tipos del **BCE** (histórico incluido en la app, 30 divisas desde 2020, refrescado cada semana). Si falta el tipo de un importe (divisas como TWD o CNH, o fechas aún no cubiertas), se marca como «sin tipo de cambio» y queda fuera de los totales en vez de calcularse mal. Puedes **introducir ese tipo a mano**, fecha a fecha o el mismo para todas las fechas de una divisa; los importes convertidos así quedan marcados en pantalla, en los CSV y en la versión imprimible.
- Aplica las reglas fiscales del ejercicio de cada extracto y avisa si todavía no tiene las de ese año.
- **Cuentas con varios titulares**: con declaración conjunta, importes de la cuenta completa; si cada uno presenta la suya, todo el resumen (casillas, plusvalías, guía, PDF y CSV) sale con tu parte.
- Persiste múltiples sesiones (años, cuentas) en IndexedDB del navegador.
- Explica cada cifra y enlaza su fuente oficial (Ley del IRPF, Orden del modelo 100, Manual de Renta, ayuda de Renta Web). Indica qué normativa aplica y cuándo se comprobó, y avisa cuando las reglas se quedan atrasadas respecto al ejercicio que toca declarar.
- **Exports**: JSON (sesión reimportable), CSV (resumen por país · dividendos detalle · plusvalías FIFO · gastos de custodia · intereses) y **backup cifrado portable** (AES-GCM-256 con passphrase, PBKDF2-SHA256 600k iter) para guardar en Drive / USB.
- Vista imprimible optimizada → guardar como PDF desde el navegador.
- Acápite didáctico con explicaciones breves de cada concepto y enlaces a las fuentes oficiales (AEAT, Hacienda).
- Guía paso a paso mostrando qué valor concreto de tu sesión va en cada casilla de Renta Web.

---

## Privacidad

- **Los archivos no salen de tu dispositivo**. El parseo corre 100 % client-side.
- **Sin backend con datos de usuario**: el servidor (Express) sirve el HTML estático y un endpoint trivial `/api/health`. La app funciona igual con Vite static + cualquier hosting de ficheros.
- **Persistencia local** en IndexedDB. Puedes exportar la sesión como JSON plano, **backup cifrado con passphrase** (para guardar en Drive/USB sin exponer el contenido), o borrarla con un click.
- **Funciona sin conexión** tras la primera visita (PWA). El service worker es propio, sin dependencias y legible: solo guarda y sirve los ficheros de la propia web (`src/lib/pwa/sw.js`).

---

## Stack

- **Frontend**: Vite 7 + Vue 3 + TypeScript + Tailwind CSS 4 + Pinia + vue-router + lucide-vue-next.
- **Backend mínimo**: Express (Node) en el mismo proceso que Vite vía `server.ts` (corre con `tsx`). En producción aplica `helmet` con CSP estricta (`default-src 'self'`, sin `unsafe-eval`). Sin lock-in a ningún PaaS; deployable en un VPS genérico con `node server.ts`, en un hosting estático (Cloudflare Pages, Netlify, etc.) servido directamente desde `dist/`, o como zip portable.
- **Despliegue estático**: `public/_headers` y `public/_redirects` replican la CSP de `helmet` y el SPA fallback de `vue-router` para hostings tipo Cloudflare Pages, donde no hay Express. La política de seguridad es la misma en ambos canales.
- **Tests**: Vitest (296 tests: lógica pura, store y service worker).
- **PWA**: service worker propio (`src/lib/pwa/`) con la lista de todos los ficheros del build, también los que se cargan bajo demanda. Avisa de las versiones nuevas en vez de cambiarlas en silencio. Sin `vite-plugin-pwa` ni Workbox.
- **Cifrado**: Web Crypto API nativa (sin dependencias externas) para el backup portable.
- **FX**: Tipos de cambio del BCE incluidos como JSON y cargados bajo demanda (no pesan en el arranque). `npm run fx:update` descarga la última versión; un workflow de GitHub Actions lo hace cada lunes. Para divisas o fechas sin tipo del BCE, el usuario puede introducir el tipo a mano; los importes convertidos así quedan marcados.

---

## Primeros pasos

```bash
npm install
npm run dev        # http://localhost:5173 (Vite + Express en un solo proceso, solo accesible desde tu máquina)
npm run build      # compila el SPA a dist/
npm start          # producción: sirve dist/ + /api/health
npm run typecheck  # vue-tsc --noEmit
npm test           # suite Vitest
npm run fx:update  # refresca src/lib/fx/bce-rates.json desde el BCE
npm run deploy:package 1.3.0  # paquete para actualizar un servidor propio
```

Para instalar o actualizar taxES en tu propio servidor (hosting estático o Express), `npm run deploy:package` deja en `release/` un .zip con lo que hay que subir y un `LEEME.md` con los pasos; con una versión (`npm run deploy:package 1.3.0`), solo lo que cambió desde ella. La web pública no lo necesita: Cloudflare Pages despliega en cada push.

---

## Estructura

```
taxES/
├── src/
│   ├── App.vue main.ts style.css
│   ├── pages/              # Home · Concepts · PreparacionIbkr · RentaWeb · Print · About
│   ├── composables/        # useAnnualChecklist (checklist persistida por sesión)
│   ├── components/         # AppHeader · SideDrawer · ResultsView · ...
│   ├── router/
│   ├── stores/             # Pinia: session store con multi-sesión
│   ├── utils/
│   └── lib/
│       ├── parser/         # Tokenizer CSV + parsers IBKR + merger + validación de sesiones importadas
│       │   └── ibkr/
│       ├── rules/          # Motor IRPF por ejercicio + FIFO + convenios + countries
│       ├── fx/             # Tipos BCE (JSON cargado bajo demanda + lookup)
│       ├── storage/        # IndexedDB wrapper + sesiones
│       ├── crypto/         # Envelope AES-GCM + PBKDF2 (backup portable cifrado)
│       ├── export/         # Generadores CSV (resumen por país · dividendos · plusvalías)
│       ├── pwa/            # Modo sin conexión: service worker, su registro y el plugin de Vite que lo genera
│       └── __fixtures__.ts # Fixtures sintéticos para tests (cuenta ficticia)
├── api/                    # Express router mínimo (/api/health)
├── public/                 # Estáticos copiados a dist/ (_headers / _redirects para CF Pages, manifest e iconos de la PWA)
├── scripts/                # tsx scripts: parse, render, update-bce-rates
├── samples/                # Fixtures locales reales (gitignored por defecto, ver abajo)
├── server.ts               # Vite middleware + Express, único proceso
├── .github/workflows/      # ci.yml (typecheck + test + build) · fx-update.yml (tipos BCE semanales)
├── ROADMAP.md CHANGELOG.md CLAUDE.md
```

### Fixtures y datos reales

Dos rutas distintas según su propósito:

- **`src/lib/__fixtures__.ts`** — fixtures **sintéticos** (cuenta ficticia `U00001234`, valores redondos). Usados por toda la suite de tests. Se comitean al repo.
- **`samples/`** — fixtures **reales/privados** para desarrollo local. La carpeta tiene su propio `.gitignore` que excluye todo su contenido (excepto el `README.md` y el propio `.gitignore`). Deja aquí tus CSV reales sin miedo: `git` los ignora automáticamente. Los scripts `npm run parse:sample`, `parse:activity`, `render:irpf` los buscan aquí por defecto.

---

## Tests + CI

Cada push y cada PR contra `main` corre en GitHub Actions (`.github/workflows/ci.yml`): `typecheck + test + build`. Si algo rompe, verás una ✗ roja en el commit o en el PR.

Un segundo workflow (`fx-update.yml`) refresca cada lunes los tipos de cambio del BCE y commitea el JSON si ha cambiado, tras pasar la misma batería.

---

## Aviso fiscal

Esta aplicación **no es asesoramiento fiscal**. Es una herramienta de ayuda para preparar los datos siguiendo las reglas generales del Manual de Renta (AEAT). Revisa siempre los valores antes de presentar la declaración y consulta a un asesor para casos particulares (participaciones ≥ 10 %, fondos de pensiones, regímenes especiales…).

---

## Apoya el proyecto

Si **taxES** te ha resultado de alguna utilidad, considera invitarme a un café:

[![PayPal](https://img.shields.io/badge/PayPal-Donar-blue?style=for-the-badge&logo=paypal)](https://paypal.me/ernestortiz)

[![Ko-fi](https://img.shields.io/badge/BUY_ME_A-KO_FI-darkseagreen?style=for-the-badge&logo=ko-fi)](https://ko-fi.com/kumoricuba)


---

## Licencia

[AGPL-3.0-or-later](LICENSE). Si despliegas una versión modificada como servicio en red, estás obligado a ofrecer el código fuente modificado a tus usuarios.
