# taxES — Tareas Pendientes

> La v1.0.0 (MVP cerrado: parser IBKR + motor IRPF 2025 + UI + tests + CI) se etiquetó en abril de 2026.
> Sobre ella se han añadido: **FIFO multi-año de plusvalías**, **backup portable cifrado (AES-GCM)**, **exports CSV** y pulido de código. Ver `CHANGELOG.md` para el detalle.
>
> Este documento lista **solo lo pendiente**. Se mueve a CHANGELOG al completarse.

---

## Parser — casuística IBKR

Gaps reales del parser que afectan la fidelidad del resumen.

- [ ] Etiquetar **payment-in-lieu** y **DRIP** en el parser del DividendReport (emitir `subtype` correcto + warning informativo). Tipos ya existen en `StatementEvent`
- [ ] Parser de **WithholdingRefundEvent** + netting en el motor de reglas. Tipo ya existe; falta el parsing y la integración
- [ ] Parser explícito de **operaciones Fórex** del Informe de Actividad → `FxConversionEvent` (hoy se cuentan y se emite warning)
- [ ] Parser **HTML** del extracto como fallback si el usuario solo dispone del HTML
- [ ] Atribución de comisiones a su valor: `parseFees` busca el símbolo como subcadena de la descripción, y un símbolo corto puede casar con otro texto. Afinar (símbolo como palabra completa, conid o ISIN si la línea lo trae). Afecta a qué gastos de custodia minoran la renta extranjera

## FX

- [ ] Fuente alternativa para divisas no publicadas por el BCE (TWD en el caso real del autor, tasas del broker derivadas del DividendReport, etc.)
- [ ] Soporte para cuentas IBKR con divisa base distinta a EUR (hoy el DividendReport de esas cuentas se rechaza con un error claro)
- [ ] Permitir introducir a mano el tipo de cambio de las operaciones marcadas como «sin tipo de cambio» (hoy quedan fuera de los totales y hay que calcularlas aparte): ventas del FIFO y comisiones de custodia

## Próximos ejercicios

- [ ] `rules_IRPF_2024.ts` / `rules_IRPF_2026.ts` cuando haya necesidad real (el motor ya está versionado, la estructura permite duplicar)
- [ ] Selección automática del motor por `doc.taxYear` (hoy está hardcoded a 2025; se muestra el aviso `rules-year-mismatch` cuando el extracto es de otro ejercicio)
- [ ] Revisión anual de la normativa, cada primavera (marzo: Orden del modelo 100 en el BOE; abril: Manual Práctico y ayuda de Renta Web): comprobar casillas, topes y criterios contra las fuentes de `src/lib/rules/normativa.ts`, añadir la ficha del ejercicio nuevo y actualizar `verifiedOn`. La app ya avisa al usuario por calendario (`checkRulesFreshness`)
- [ ] Automatizar esa revisión en el flujo de desarrollo, nunca en la app: una tarea programada (GitHub Actions o similar) que en marzo-mayo descargue las fuentes de `normativa.ts`, detecte cambios y abra un issue o PR con la propuesta para revisar a mano. Puede apoyarse en la «Asistencia con IA» de Futuro

## Motor fiscal

- [ ] Gastos de custodia sin dividendos ni ventas: hoy el store no genera resumen si no hay dividendos ni ventas, aunque esos gastos darían un rendimiento neto negativo en la casilla 0037
- [ ] **Regla anti-elusión**: aplicar el diferimiento de la pérdida (hoy solo se avisa) y afinar la ventana por mercado de cotización: los 2 meses valen para cualquier mercado regulado de la UE, y hoy se aplican solo a ISIN españoles (el resto usa 1 año, que peca de conservador)

## UX / polish

- [ ] **Dark mode** (Tailwind 4 lo soporta; tocar variantes `dark:` componente a componente)
- [ ] **PWA / offline-first**: service worker que cachea assets tras la primera visita; instalable desde Chrome/Edge
- [ ] **i18n EN/ES** (expande audiencia)
- [ ] **Tauri bundles**: binarios nativos (.dmg / .exe / .AppImage) si aparece demanda real
- [ ] Tema y diseño refinados antes de un lanzamiento amplio

## Lanzamiento público

- [x] ~~Deploy a un dominio~~ — desplegado en Cloudflare Pages (`taxes-2ut.pages.dev`). Hosting estático con `public/_headers` (CSP) y `public/_redirects` (SPA fallback). Auto-deploy en cada push a `main`. Falta dominio propio si se quiere `taxes.<algo>`
- [ ] Actualizar enlace al repo en `About.vue` y añadir badge de CI al README
- [ ] Captar 5-10 beta testers con carteras IBKR para cazar edge cases en extractos distintos

## Futuro

### Sincronización cifrada E2E en la nube
> Extensión natural del backup portable cifrado actual: subir el ciphertext a un endpoint propio (el servidor solo guarda bytes opacos). Requiere auth mínima e infra dedicada — se aborda cuando haya demanda real o encaje en una tier Pro. Notas de monetización en `MONETIZATION.md` (gitignored).

### Asistencia con IA (backend `/api/ai/*`)
> Proxy a un proveedor con clave en servidor para: (a) resumir cambios del Manual AEAT año a año, (b) explicar al usuario casillas concretas, (c) detectar casos raros en su extracto. Empezar en modo asistido (propuestas para el desarrollador), nunca autónomo en producción. El caso (a) encaja con la revisión anual de normativa de «Próximos ejercicios»: la IA propone, el desarrollador revisa y publica una versión nueva.

### Otros brokers
> Degiro, Trade Republic, Freedom24, etc. Mantener el modelo interno neutro y añadir parsers específicos por broker. Ver `CONTRIBUTING.md` → "Añadir un broker nuevo".

### Modelo 720 / 721
> Para residentes con >50k € fuera de España. Nicho adyacente pero legalmente más delicado. Evaluar cuando haya tracción.

### Modo asesor / batch
> Procesar varios clientes a la vez, histórico por cliente. Justificaría un backend más serio y posiblemente una app desktop (Tauri reutilizando este frontend).

> **Monetización** — las notas estratégicas (freemium, pricing, backup E2E…) se mantienen aparte en `MONETIZATION.md` (gitignored, no público).
