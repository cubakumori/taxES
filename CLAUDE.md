# taxES — Guía para Claude Code

Contexto y convenciones del proyecto para futuras sesiones. Léelo al arrancar.

---

## Qué es esta app

Herramienta web para residentes fiscales en España que operan con **Interactive Brokers**. Importa el extracto anual de IBKR (hoy: CSV; HTML queda pendiente como fallback en ROADMAP) y produce un resumen "Renta Web ready" con los valores listos para meter en las casillas correspondientes de la declaración del IRPF, incluyendo:

- **Dividendos** (casilla **0029**): ingresos íntegros brutos en euros.
- **Retenciones españolas** en esa misma casilla (normalmente **0 €** con IBKR).
- **Intereses de cuentas** (casilla **0027**): abonos de la sección «Interés» del Informe de Actividad, sumados en euros con detalle línea a línea (`src/lib/rules/intereses.ts`). Retenciones 0 (IBKR no practica retenciones españolas) y sin gastos deducibles. Se imputan por fecha de abono: los de diciembre, abonados en enero, van al ejercicio siguiente (con aviso). Los intereses pagados (`financing`) no son deducibles; las retenciones en origen sobre intereses solo generan el aviso `interest-withholding`. No entran en la doble imposición.
- **Gastos de administración y depósito** (casilla **0037**, art. 26.1.a LIRPF): comisiones `custody` del ejercicio, sumadas en euros con detalle línea a línea (`src/lib/rules/gastos.ts`). Las `adr-fee` se listan aparte como «posible gasto, consulta con un asesor» y **no se suman**; `financing` y `other` no cuentan. En Renta Web van en la ventana de alta de la casilla 0029 (campo «Gastos de administración y depósito de valores negociables»).
- **Deducción por doble imposición internacional** (base del ahorro): rendimientos **netos** del capital mobiliario obtenidos en el extranjero (bruto − custodia atribuible a valores extranjeros o sin valor identificado) + impuesto satisfecho en el extranjero, con el **límite del convenio** (USA 15 %, UK 10 %, DE 15 %, FR 15 %…) calculado sobre el bruto.
- **Cuentas con varios titulares** (art. 11 LIRPF): si cada titular presenta su declaración, todo el resumen sale con su parte (`src/lib/rules/titularidad.ts`, opción `titularidad` de `applyRules`). Se guarda por sesión; con declaración conjunta, importes de la cuenta completa.
- **Ganancias y pérdidas patrimoniales** por transmisiones de acciones/ETFs calculadas en **FIFO por ISIN** (art. 37.2 LIRPF), agregando extractos de años anteriores de la misma cuenta para construir la base de coste. Detecta patrones de la **regla anti-elusión** (art. 33.5.f, 2m valores ES / 1a resto) y los flaguea sin diferir automáticamente: pérdida con recompra posterior dentro de la ventana, o con títulos comprados dentro de la ventana anterior que siguen en cartera tras la venta.

La fuente de referencia con las notas detalladas del caso de uso está en `/Users/ernestortiz/Downloads/taxES.md`.

---

## Principios

1. **Privacidad como feature**: los extractos de IBKR nunca tocan el servidor. Todo el parseo corre en el lado cliente (main thread por ahora — el Web Worker se dejó para cuando haya archivos grandes que bloqueen la UI). El backend Express solo existe para servir el bundle en producción y un `/api/health`; ningún dato de usuario lo atraviesa. Tras la primera visita la app funciona sin conexión (PWA), y cualquiera puede comprobarlo desconectando: no añadir nada que necesite la red para funcionar.
2. **Trazabilidad**: cada total del resumen final debe ser auditable hasta la línea origen del extracto. No publicar cifras sin detalle clicable.
3. **Reglas fiscales separadas por ejercicio**: `src/lib/rules/rules_IRPF_YYYY.ts`. Las casillas se renumeran, la normativa cambia. Mantener tests de regresión por año para no romper declaraciones antiguas al tocar el código. Cada motor tiene su ficha en `src/lib/rules/normativa.ts` (fuentes oficiales + fecha `verifiedOn`); la app avisa por calendario cuando las reglas se quedan atrasadas. **La normativa no se descarga desde la app** (ni con IA): se revisa a mano y se publica en una versión nueva.
4. **Conservador por defecto**: aplicar lo que dice el Manual AEAT. Cualquier interpretación agresiva (optimizaciones, sentencias, criterios finos) se presenta como "posible optimización, consulta con asesor", nunca como valor calculado directo.
5. **Disclaimer siempre visible**: no es asesoramiento fiscal.
6. **Pedagógico**: explicar cada cifra (TermInfo + artículo en Conceptos) y enlazar su fuente oficial con `FuenteLinks` / `getFuente(id)`; no escribir URLs de la AEAT o del BOE con el año en las vistas.

---

## Stack y arquitectura

- **Frontend**: Vite 7 + Vue 3 + TypeScript + Tailwind 4 + Pinia + vue-router + zod 4 + lucide-vue-next. (`axios` y `vee-validate` se eliminaron: no se usaban.)
- **Backend**: Express en TypeScript (ejecutado con `tsx`), en el mismo proceso que Vite vía `server.ts`. Un único comando (`npm run dev`) levanta ambos. Solo sirve estáticos y `/api/health`. **Escucha en `127.0.0.1` por defecto** (variable `HOST`; `0.0.0.0` solo para self-host tras proxy/contenedor, nunca en dev: Vite sirve la raíz del proyecto y `samples/` tiene datos reales). El HMR de Vite comparte el servidor HTTP (no abre el 24678). En `NODE_ENV=production` aplica `helmet` con CSP estricta (sin `unsafe-eval` en JS, `connect-src 'self'`, `X-Frame-Options: DENY`); en dev se desactiva por compatibilidad con Vite middleware (HMR usa `eval`). No registra `express.json` — la única ruta no consume cuerpo.
- **Despliegue dual**: `server.ts` (Express + helmet) para self-host y `public/_headers` + `public/_redirects` para hosting estático (Cloudflare Pages, Netlify…). **Mantener sincronizados**: cualquier cambio de CSP/cabecera en uno tiene que ir también en el otro, o los dos canales divergirán. Comentario al inicio de ambos ficheros recuerda la regla. Incluye el `Cache-Control: no-cache` de `sw.js` y `manifest.webmanifest` (`REVALIDATE_ALWAYS` en `server.ts`).
- **PWA (sin conexión, instalable)**: `src/lib/pwa/`. `sw.js` es la plantilla del service worker, legible y publicada tal cual como `/sw.js`. El plugin `vite-plugin.ts` la rellena al compilar (`writeBundle`, con `dist/` ya escrito) con todos los ficheros de `dist/` y su huella (`precache.ts`, puro, con tests). Guarda **todo** el build, también los chunks de `import()` (páginas, lector del Informe de Actividad): sin ellos, sin conexión fallaría subir el Informe. Una versión nueva espera a que el usuario pulse «Recargar» en `UpdateBanner.vue` (estado en `register.ts`): **nunca `skipWaiting()` automático**, la app no cambia a mitad de una sesión. Solo actúa en producción; en dev, `/sw.js` es `sw-retirada.js`, que quita el que dejó `npm start` en el mismo puerto (y publicado retiraría el modo sin conexión). Probarlo con `npm run build` + `npm start`. Cada commit cambia `sw.js` (el commit de «Acerca de» va en un chunk), así que cada push a `main` avisa de versión nueva. Sin `vite-plugin-pwa` ni Workbox (decisión en CHANGELOG). Manifest e iconos en `public/`.
- **Parser IBKR**: en `src/lib/parser/` (código puro, testable). Helpers compartidos en `src/lib/parser/ibkr/utils.ts` (`uuid`, `num`, `redactAccountId`, `normalizeIbkrDate`). Main thread por ahora. `src/lib/parser/schema.ts` valida con zod cualquier `StatementDocument` que entre desde fuera (sesión JSON importada o backup descifrado); una comprobación en compilación lo mantiene alineado con `types.ts`. El Informe de Actividad solo se lee en español (en inglés se rechaza con `UnsupportedStatementLanguageError`). Su parser se carga con `import()` dinámico porque arrastra el histórico BCE (~0,7 MB): **no importarlo de forma estática** desde store/componentes ni vía el barrel `@lib/parser` (los `import type` sí valen).
- **Motor de reglas**: en `src/lib/rules/`, una función pura por ejercicio (`rules_IRPF_YYYY.ts`) que recibe el modelo interno más `priorDocs` / `laterDocs` opcionales y devuelve el resumen Renta Web. `engines.ts` registra los motores (`RULES_ENGINES`) y `applyRules()` aplica el del ejercicio del extracto; si no existe (hoy solo hay 2025), el más cercano con aviso `rules-year-mismatch`. El resumen guarda el ejercicio de las reglas aplicadas en `motorReglasEjercicio`. FIFO plusvalías en `src/lib/rules/fifo.ts` (puro, reutilizable). `normativa.ts` guarda la ficha de fuentes oficiales de cada ejercicio; `getNormativa`, `getFuente` y `checkRulesFreshness` (en `engines.ts`) la consultan. Al añadir un motor, registrar motor y ficha en `RULES_ENGINES` (un test lo exige). Las notices del FIFO se emiten **solo para el año declarable**; `priorDocs` solo aportan base de coste y `laterDocs` solo sirven para ver recompras (anti-elusión).
- **FX**: `src/lib/fx/bce-rates.json` con histórico del Banco Central Europeo (30 divisas, desde 2020). Refrescar con `npm run fx:update`; lo hace cada lunes `.github/workflows/fx-update.yml`. Si falta el tipo de una operación, el `Money` queda con `fxRate = 0` y `eur = 0`: **ese 0 no es un importe**, comprobar siempre con `isFxMissing()` (`parser/types.ts`). El FIFO marca esas ventas con `hasMissingFx` y las deja fuera de los totales; los gastos de custodia y los intereses hacen lo mismo y agregan lo pendiente por divisa (TWD en el caso real del autor). El usuario puede dar esos tipos a mano en «Tipos de cambio que faltan»:
  - Los tipos están en `src/lib/fx/manual.ts`, una lista única en IndexedDB, con el convenio del BCE (1 EUR = X divisa).
  - El store los aplica con `applyManualFx()` sobre una copia de los documentos, antes del motor; nunca se guardan en el extracto.
  - Cada importe convertido así lleva `Money.fxManual`; las filas, `fxManual` / `usesManualFx`.
- **Persistencia**: IndexedDB (`src/lib/storage/`), con multi-sesión por `(taxYear, accountId)`. Los documentos y la lista de sesiones viven en `shallowRef` (no `ref`): IndexedDB no puede clonar los proxies reactivos de Vue (`DataCloneError`), y el fallo solo se ve en consola porque la lista se actualiza de forma optimista. Agregación automática por `accountId` en el store para alimentar FIFO multi-año sin re-subir CSV. Los tipos de cambio manuales son una lista única para toda la app en el almacén `meta` (clave `manualFxRates`, `src/lib/storage/manual-fx.ts`). La titularidad de la cuenta va en cada sesión (`StoredSession.titularidad`, opcional).
- **Cifrado**: `src/lib/crypto/envelope.ts` — envelope AES-GCM-256 + PBKDF2-SHA256 (600k iter) para el backup portable. Formato actual **v2**: el AAD autentica versión + `iterations + salt + iv` (manipular cualquiera rompe el descifrado). Al importar se leen también v1 con AAD (1.1.1) y v1 sin AAD (≤ 1.1.0); **cualquier cambio de formato exige subir `ENVELOPE_VERSION`** y conservar la lectura de los anteriores. Passphrase mínima 12 chars solo al exportar (constante `MIN_PASSPHRASE_LENGTH`). Al importar valida la estructura (`InvalidEnvelopeError`) y rechaza `iterations < 100 000` (`WeakEnvelopeError`) o > 10 M. 100 % Web Crypto nativa, sin dependencias.
- **Exports**: `src/lib/export/` — CSV (resumen por país · dividendos detalle · plusvalías FIFO · gastos de custodia · intereses) + JSON + backup cifrado. El JSON de sesión (`v: 1`) lleva el campo opcional `manualFx` con los tipos manuales que usan sus extractos; al importar solo rellenan huecos (gana el tipo local). Con varios titulares lleva también `titularidad`. `toCsv()` neutraliza la inyección de fórmulas; no construir CSV a mano.
- **Tests**: Vitest, 296 tests en `src/**/*.test.ts` (lógica pura + store con un doble de IndexedDB que clona + el service worker en un entorno simulado). CI en GitHub Actions (`.github/workflows/ci.yml`: typecheck + test + build).

### Comandos

```bash
npm install
npm run dev        # Vite + Express en un solo proceso (http://localhost:5173)
npm run build      # Compila el SPA a dist/
npm start          # Producción: sirve dist/ + /api/health
npm run typecheck  # vue-tsc --noEmit
npm test           # Suite Vitest
npm run fx:update  # Refresca los tipos BCE
npm run deploy:package [1.3.0]  # Paquete para un servidor propio (release/)
```

### Flujo de datos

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
                                        ├─ gastos de administración y depósito
                                        └─ FIFO plusvalías/minusvalías
                                           ↓
                                     IrpfSummary (casillas + avisos)
                                           ↓
              UI + PDF (Print) + export JSON/CSV + backup cifrado
```

---

## Convenciones del repo

- **Versionado**: SemVer. Primer release estable etiquetado en `CHANGELOG.md` como `1.0.0` (MVP cerrado). Trabajo posterior va en `## [Unreleased]` hasta nuevo tag.
- **Licencia**: `AGPL-3.0-or-later` (archivo `LICENSE`, campo `license` en `package.json`).
- **CHANGELOG.md**: formato [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/), entradas en **español**, secciones `### Feature / Fix / UX / Docs / Refactor / Decisiones`.
- **ROADMAP.md**: lista **solo lo pendiente**, agrupado por tema (Parser / FX / UX / Futuro…). Al completar, se mueve a `CHANGELOG.md`.
- **CONTRIBUTING.md**: guía técnica (setup, arquitectura, tareas comunes, reglas de código).
- **Commits**: en español, imperativo (`añade`, `corrige`, `refactoriza`). Mencionar la casilla o concepto fiscal si aplica.
- **Alias Vite**: `@`, `@components`, `@composables`, `@layouts`, `@lib`, `@pages`, `@schemas`, `@services`, `@stores`, `@types`, `@utils`, `@workers`.

---

## Casuística conocida de IBKR a recordar

Etiquetar aparte en el parser y avisar en la UI:

- **Payment-in-lieu**: pagos sustitutorios por préstamo de acciones. No son dividendos técnicamente; fiscalidad puede diferir. *(Etiquetado pendiente en parser — ROADMAP.)*
- **ADR fees**: comisiones de custodio de ADRs (negativas). No son retenciones. *(Ya clasificadas por el parser como `feeType: 'adr-fee'`; el motor las muestra como posible gasto deducible sin sumarlas.)*
- **Scrip dividends** (script en IBKR): dividendo en acciones. Fiscalidad especial en algunos casos.
- **Dividend reinvestment (DRIP)**: aunque se reinvierta, tributa como dividendo bruto. *(Etiquetado pendiente — ROADMAP.)*
- **Withholding refund**: reembolsos parciales de retención. Netear con la retención del mismo valor/año. *(Tipo `WithholdingRefundEvent` definido; parser pendiente — ROADMAP.)*
- **Retención en origen > límite convenio** (p.ej. USA 30 % por no tener W-8BEN): la diferencia **no es recuperable vía IRPF**; se reclama al broker o en origen. *(Motor emite warning `withholding-exceeds-treaty` con excedente por país.)*
- **Return of Capital**: ya detectado en el parser (split automático del Summary + RevenueComponent). No tributa como rendimiento; **además reduce la base FIFO** del ISIN (propagado por `fifo.ts`).
- **Acciones corporativas** (splits, spinoffs, fusiones): fuera de alcance v1. FIFO emite info `fifo-corporate-actions-oos` recordando revisión manual si las hubo.

---

## Referencias

- Documento de notas del autor: `/Users/ernestortiz/Downloads/taxES.md` (incluye ejemplo práctico con Enagás, Clipper, uso de Renta Web, W-8BEN).
- Proyecto de referencia para convenciones de estructura/docs: `/Users/ernestortiz/Sites/[gits]/cooperafy`.

## Fixtures y datos reales

- **Tests automatizados**: usan `src/lib/__fixtures__.ts` con cuenta ficticia `U00001234`. Sintéticos, committeables, cubren los escenarios clave (ES, USA, BE con exceso de convenio, ROC parcial, 100 % ROC, out-of-year).
- **Desarrollo local con datos reales**: `samples/`. La carpeta lleva un `.gitignore` interno (`*` + `!.gitignore` + `!README.md`) que ignora TODO su contenido excepto los dos archivos de documentación. Los scripts `parse:sample`, `parse:activity`, `render:irpf` localizan el archivo por patrón en `samples/` (`scripts/find-sample.ts`) o reciben la ruta como argumento; **nunca escribir nombres de archivo reales en el código**, suelen llevar el número de cuenta. **Nunca escribir datos de usuario (reales) al fixture sintético ni al repo.**
- El directorio `ibkr/` está también gitignored en la raíz; fue el directorio de trabajo inicial con los datos reales del autor mientras se validaba el parser. Puede eliminarse una vez migrados los CSV a `samples/`.
