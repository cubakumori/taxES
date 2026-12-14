<script setup lang="ts">
import { Coffee, Github, Lock, MonitorDown, ShieldAlert, WifiOff } from 'lucide-vue-next'
import NormativaStatus from '@components/NormativaStatus.vue'
import { pwa, type OfflineStatus } from '@lib/pwa/register'

const OFFLINE_TEXT: Record<OfflineStatus, { ok: boolean; text: string }> = {
  ready: { ok: true, text: '✓ En este navegador ya está guardada: funciona sin conexión.' },
  installing: { ok: false, text: 'Guardando la app en este navegador para usarla sin conexión…' },
  reload: {
    ok: false,
    text: 'Ya está guardada, pero esta página se cargó sin usarla (recarga forzada). Recarga la página con normalidad para que funcione sin conexión.',
  },
  error: {
    ok: false,
    text: 'No se pudo guardar la app para usarla sin conexión. Se reintentará en tu próxima visita; mientras tanto, funciona con conexión.',
  },
  unsupported: {
    ok: false,
    text: 'Este navegador no permite guardar la app para usarla sin conexión (o lo tiene desactivado, como en algunas ventanas privadas). Funciona igual, pero con conexión.',
  },
  dev: { ok: false, text: 'Modo desarrollo: el modo sin conexión solo funciona en la versión compilada.' },
}

const REPO = 'https://github.com/cubakumori/taxES'
const version = __APP_VERSION__
const commit = __APP_COMMIT__
</script>

<template>
  <div class="max-w-2xl mx-auto px-4 py-8 space-y-8">
    <header>
      <h1 class="text-3xl font-bold">Acerca de taxES</h1>
      <p class="mt-2 text-slate-600">
        Una herramienta para preparar la declaración de la renta española (IRPF)
        a partir de los extractos anuales de Interactive Brokers.
      </p>
      <p class="mt-2 text-xs text-slate-500" data-testid="app-version">
        Versión {{ version }}
        <template v-if="commit">
          · código
          <a
            :href="`${REPO}/commit/${commit}`"
            target="_blank"
            rel="noopener"
            class="font-mono underline decoration-slate-300 hover:text-slate-700"
            title="El commit de GitHub con el que se ha compilado esta versión"
            >{{ commit }}</a
          >
        </template>
        ·
        <a
          :href="`${REPO}/blob/main/CHANGELOG.md`"
          target="_blank"
          rel="noopener"
          class="underline decoration-slate-300 hover:text-slate-700"
          >novedades</a
        >
      </p>
    </header>

    <section class="bg-white rounded-xl border border-slate-200 p-6 space-y-3">
      <h2 class="text-lg font-semibold">¿Qué hace?</h2>
      <p class="text-sm text-slate-700">
        Sube tu
        <code class="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded"
          >DividendReport.csv</code
        >
        y opcionalmente tu
        <code class="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded"
          >Informe de Actividad.csv</code
        >
        del broker. La app parsea los ficheros, aplica las reglas fiscales
        españolas (convenios de doble imposición, Return of Capital, criterio
        de caja, FIFO para plusvalías…) y te devuelve los importes exactos
        para volcar en Renta Web: dividendos (casilla 0029), intereses de la
        cuenta (0027), gastos de administración y depósito (0037), deducción
        por doble imposición internacional, ganancias y pérdidas patrimoniales
        por transmisión de valores, desglose por país, avisos sobre retenciones
        por encima del convenio, etc. Aplica las reglas del ejercicio de cada
        extracto y te avisa si aún no tiene las de ese año. Si la cuenta tiene
        varios titulares y cada uno presenta su declaración, te da tu parte.
      </p>
      <p class="text-sm text-slate-700">
        Para el cálculo FIFO de plusvalías, la app agrega automáticamente los
        extractos de años anteriores que hayas cargado para la misma cuenta
        IBKR. Una venta en 2025 puede consumir lotes cargados en la sesión de
        2024 sin necesidad de re-subir CSV.
      </p>
      <p class="text-sm text-slate-700">
        Si algún importe está en una divisa o fecha sin tipo de cambio del BCE
        (p. ej. el dólar taiwanés), puedes introducir el tipo a mano; los
        importes convertidos así quedan marcados.
      </p>
      <p class="text-sm text-slate-700">
        Puedes exportar el resumen como JSON (reimportable), CSV (resumen por
        país, dividendos, plusvalías, gastos de custodia, intereses — abre en
        Excel) o como
        <strong>backup portable cifrado</strong> con passphrase, pensado para
        guardar en Drive/iCloud/USB sin exponer el contenido.
      </p>
    </section>

    <section class="bg-white rounded-xl border border-slate-200 p-6 space-y-3">
      <h2 class="text-lg font-semibold flex items-center gap-2">
        <Lock class="w-5 h-5 text-emerald-600" />
        Privacidad
      </h2>
      <p class="text-sm text-slate-700">
        Todo el parseo sucede en tu navegador. Los CSV y los datos extraídos
        <strong>nunca salen de tu dispositivo</strong>. La app no tiene backend
        con datos de usuario. Las sesiones se guardan localmente en IndexedDB
        del navegador; puedes exportarlas como JSON plano, como backup
        <strong>cifrado con passphrase</strong> (AES-GCM-256 + PBKDF2 600k
        iteraciones) para almacenar fuera del navegador con seguridad, o
        borrarlas en cualquier momento desde el selector de sesiones.
      </p>

      <h3 class="pt-2 text-sm font-semibold flex items-center gap-2">
        <WifiOff class="w-4 h-4 text-emerald-600" />
        Funciona sin conexión
      </h3>
      <p class="text-sm text-slate-700">
        En la primera visita, el navegador guarda la app entera (todas las
        páginas y el lector del Informe de Actividad). A partir de ahí funciona
        igual sin internet: no necesita ningún servidor para leer tus extractos
        ni para calcular. <strong>Puedes comprobarlo</strong>: abre la app,
        desconecta el wifi o el cable y sigue usándola: sube tus extractos,
        mira el resumen, cambia de página, exporta. Solo los enlaces a otras
        webs (AEAT, BOE, GitHub) necesitan conexión. Con conexión, la web
        tampoco deja al navegador enviar nada a otro sitio (su política de
        seguridad, la CSP, solo permite conectar con la propia web).
      </p>
      <p
        class="text-sm rounded-lg px-3 py-2"
        :class="OFFLINE_TEXT[pwa.offline].ok ? 'bg-emerald-50 text-emerald-900' : 'bg-slate-100 text-slate-700'"
        data-testid="offline-status"
      >
        {{ OFFLINE_TEXT[pwa.offline].text }}
      </p>
      <p class="text-sm text-slate-700">
        Cuando se publica una versión nueva, la app no cambia a mitad de lo que
        estés haciendo: aparece un aviso para recargar, y si no lo usas, la
        versión nueva se carga la próxima vez que abras taxES.
      </p>

      <h3 class="pt-2 text-sm font-semibold flex items-center gap-2">
        <MonitorDown class="w-4 h-4 text-emerald-600" />
        Instalarla como aplicación
      </h3>
      <p class="text-sm text-slate-700">
        Puedes tenerla en el Dock, el menú de inicio o la pantalla de inicio,
        en su propia ventana. Es la misma web, sin descargar nada más:
      </p>
      <ul class="text-sm text-slate-700 list-disc pl-5 space-y-1">
        <li>
          <strong>Chrome o Edge</strong> (Mac, Windows, Linux): el icono de
          instalar al final de la barra de direcciones, o en el menú del
          navegador, la opción de instalar la página como aplicación.
        </li>
        <li>
          <strong>Safari en Mac</strong> (macOS Sonoma o posterior): menú
          Archivo → «Añadir al Dock».
        </li>
        <li>
          <strong>iPhone o iPad</strong>: botón Compartir → «Añadir a pantalla
          de inicio».
        </li>
      </ul>
      <p class="text-xs text-slate-500">
        En Chrome y Edge, la aplicación instalada comparte las sesiones
        guardadas con el navegador. En Safari tiene su propio almacenamiento:
        para pasar tus sesiones de una a otra, expórtalas (JSON o backup
        cifrado) e impórtalas en la otra.
      </p>
    </section>

    <section
      class="bg-amber-50 border border-amber-200 rounded-xl p-6 space-y-2"
    >
      <h2 class="text-lg font-semibold flex items-center gap-2 text-amber-900">
        <ShieldAlert class="w-5 h-5" />
        No es asesoramiento fiscal
      </h2>
      <p class="text-sm text-amber-900">
        Esta herramienta NO es asesoramiento fiscal. Es una ayuda para preparar
        los importes siguiendo las reglas generales del Manual de Renta (AEAT).
        Revisa siempre los valores antes de presentar la declaración y consulta
        con un asesor para casos particulares (participaciones ≥ 10 %, fondos
        de pensiones, regímenes especiales, divisas no publicadas por el BCE,
        etc.).
      </p>
    </section>

    <section class="bg-white rounded-xl border border-slate-200 p-6 space-y-3">
      <h2 class="text-lg font-semibold">Normativa aplicada</h2>
      <p class="text-sm text-slate-700">
        Las reglas fiscales van por ejercicio y se revisan a mano contra el BOE
        y la AEAT antes de cada campaña de Renta. La app no las descarga sola:
        no hace peticiones de red con tus datos.
      </p>
      <NormativaStatus />
    </section>

    <section class="bg-white rounded-xl border border-slate-200 p-6 space-y-3">
      <h2 class="text-lg font-semibold">Código abierto</h2>
      <p class="text-sm text-slate-700">
        Puedes contribuir, reportar bugs o sugerir mejoras en GitHub.
      </p>
      <div class="flex flex-wrap gap-2 pt-1">
        <a
          :href="REPO"
          target="_blank"
          rel="noopener"
          class="inline-flex items-center gap-2 px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700"
        >
          <Github class="w-4 h-4" />
          Repositorio en GitHub
        </a>
      </div>
    </section>

    <section
      class="bg-gradient-to-br from-amber-50 to-rose-50 border border-rose-200 rounded-xl p-6 space-y-3 text-center"
    >
      <h2 class="text-lg font-semibold">¿Te ha sido útil?</h2>
      <p class="text-sm text-slate-700">
        Si la app te ha ahorrado tiempo o dinero — por ejemplo, cazar
        retenciones excedidas sobre convenio, evitar tratar ROC como tributable
        o calcular plusvalías FIFO multi-año sin Excel — considera invitarme a
        un café. Cada donación motiva a seguir añadiendo features (otros
        brokers, Modelo 720, dark mode…).
      </p>
      <div class="pt-2 flex flex-wrap items-center justify-center gap-3">
        <a
          href="https://ko-fi.com/kumoricuba"
          target="_blank"
          rel="noopener"
          class="inline-flex items-center gap-2 px-6 py-3 rounded-xl font-semibold text-white shadow-sm transition-colors bg-[#ff5e5b] hover:bg-[#e54f4c]"
        >
          <Coffee class="w-5 h-5" />
          Invítame un café en Ko-fi
        </a>
        <a
          href="https://paypal.me/ernestortiz"
          target="_blank"
          rel="noopener"
          class="inline-flex items-center px-3 py-1.5 rounded-lg text-sm font-medium border border-[#003087]/30 bg-white/70 text-[#003087] hover:bg-white transition-colors"
        >
          o con PayPal
        </a>
      </div>
      <p class="text-xs text-slate-500 pt-2">
        ko-fi.com/kumoricuba · paypal.me/ernestortiz · opcional, sin ataduras
      </p>
    </section>
  </div>
</template>
