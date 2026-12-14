/**
 * Empaqueta lo que hay que subir a un servidor para instalar taxES, o para
 * actualizarlo desde una versión anterior, con las instrucciones dentro.
 *
 *   npm run deploy:package          # paquete completo (instalación nueva)
 *   npm run deploy:package 1.3.0    # solo lo que cambió desde la 1.3.0
 *
 * La versión va suelta porque npm se queda las opciones con guiones que no
 * van detrás de `--`: `npm run deploy:package --since 1.3.0` le llega al
 * script como `1.3.0` (y npm avisa de que dejará de aceptarlo). La forma
 * larga `npm run deploy:package -- --since 1.3.0` sigue valiendo.
 *
 * Con una versión, compila también la versión indicada (su etiqueta de git,
 * `v1.3.0`) en una carpeta temporal y compara fichero a fichero. Así el
 * paquete lleva solo los ficheros nuevos o cambiados, más la lista de los que
 * sobran. Como Vite pone una huella en el nombre de cada fichero de
 * `assets/`, lo que no cambió tiene el mismo nombre y no hace falta subirlo.
 *
 * Deja en `release/` (ignorada por git) una carpeta y su .zip:
 *   web/           ficheros de la web (lo que sirve el servidor; `dist/` con Express),
 *                  más `version.json` para saber qué versión hay instalada
 *   servidor/      ficheros de la instalación con Express, si cambiaron
 *   ELIMINAR.txt   ficheros que ya no se usan (solo con --since)
 *   manifest.json  huella SHA-256 de cada fichero de la web de esta versión
 *   LEEME.md       pasos para subirlo
 *
 * Cloudflare Pages no lo necesita: despliega solo en cada push a `main`.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT_ROOT = join(ROOT, 'release')

/** Ficheros que necesita la instalación con Express, además de la web. */
const SERVER_PATHS = [
  'server.ts',
  'api',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  '.env.example',
]

class UsageError extends Error {}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

function run(cmd: string, args: string[], cwd = ROOT): void {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit' })
  if (r.status !== 0) throw new Error(`Falló: ${cmd} ${args.join(' ')}`)
}

function git(args: string[]): string {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`Falló: git ${args.join(' ')}\n${r.stderr}`)
  return r.stdout.trim()
}

function tagExists(tag: string): boolean {
  return spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`], { cwd: ROOT })
    .status === 0
}

/** `1.3.0` o `v1.3.0` → la etiqueta de git que existe. */
function resolveTag(version: string): string {
  const candidates = version.startsWith('v') ? [version] : [`v${version}`, version]
  const found = candidates.find(tagExists)
  if (!found) {
    const tags = git(['tag', '--list', 'v*', '--sort=-v:refname']).split('\n').filter(Boolean)
    throw new UsageError(
      `No existe la etiqueta ${candidates.join(' ni ')}. Versiones etiquetadas: ${tags.join(', ') || 'ninguna'}.`,
    )
  }
  return found
}

/** Ruta relativa con `/`, la que se escribe en el servidor. */
function posix(path: string): string {
  return path.split(sep).join('/')
}

function listFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...listFiles(full))
    else out.push(full)
  }
  return out
}

/** `ruta relativa → sha256` de todos los ficheros de una carpeta. */
function hashTree(dir: string): Map<string, string> {
  const map = new Map<string, string>()
  for (const file of listFiles(dir).sort()) {
    const hash = createHash('sha256').update(readFileSync(file)).digest('hex')
    map.set(posix(relative(dir, file)), hash)
  }
  return map
}

function copyInto(fromRoot: string, rel: string, toRoot: string): void {
  const target = join(toRoot, rel)
  mkdirSync(dirname(target), { recursive: true })
  copyFileSync(join(fromRoot, rel), target)
}

// ---------------------------------------------------------------------------
// Compilación de la versión anterior
// ---------------------------------------------------------------------------

/**
 * Compila la versión `tag` en una carpeta temporal y devuelve las huellas de
 * su `dist/`. Reutiliza `node_modules` si las dependencias no cambiaron; si
 * cambiaron, instala las de esa versión (tarda más).
 */
function buildOldVersion(tag: string): Map<string, string> {
  const tmp = mkdtempSync(join(tmpdir(), 'taxes-version-anterior-'))
  const modules = join(tmp, 'node_modules')
  try {
    console.log(`\n▸ Compilando ${tag} para comparar…`)
    const tar = join(tmp, 'fuente.tar')
    run('git', ['archive', '--format=tar', '-o', tar, tag])
    run('tar', ['-xf', tar, '-C', tmp])
    unlinkSync(tar)

    const oldLock = readFileSync(join(tmp, 'package-lock.json'), 'utf8')
    const newLock = readFileSync(join(ROOT, 'package-lock.json'), 'utf8')
    if (oldLock === newLock) {
      symlinkSync(join(ROOT, 'node_modules'), modules, 'dir')
    } else {
      console.log(`  Las dependencias cambiaron desde ${tag}: instalando las de esa versión…`)
      run('npm', ['ci', '--no-audit', '--no-fund'], tmp)
    }
    // Sin vue-tsc: esa versión ya pasó el typecheck al publicarse.
    run(join(tmp, 'node_modules', '.bin', 'vite'), ['build', '--logLevel', 'warn'], tmp)
    return hashTree(join(tmp, 'dist'))
  } finally {
    // Primero el enlace a node_modules, para no tocar nunca su destino.
    if (existsSync(modules) && lstatSync(modules).isSymbolicLink()) unlinkSync(modules)
    rmSync(tmp, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------
// LEEME
// ---------------------------------------------------------------------------

interface Plan {
  version: string
  since: string | null
  commit: string
  webFiles: string[]
  webRemoved: string[]
  serverFiles: string[]
  serverRemoved: string[]
  lockChanged: boolean
  unchanged: number
}

/**
 * El service worker (modo sin conexión) guarda en el navegador la lista de
 * ficheros que trae: subido antes que ellos, guardaría los de la versión
 * anterior y los usuarios se quedarían en ella hasta la siguiente.
 */
const SW_LAST =
  'Sube `sw.js` el último. Es el que avisa a los navegadores de que hay versión nueva y la guarda para usarla sin conexión: si llegara antes que el resto, guardaría ficheros de la versión anterior.'

function readme(p: Plan): string {
  const date = new Date().toISOString().slice(0, 10)
  const title = p.since
    ? `# taxES ${p.version}: actualización desde la ${p.since}`
    : `# taxES ${p.version}: instalación completa`
  const lines: string[] = [
    title,
    '',
    `Generado el ${date} desde el commit \`${p.commit}\`.`,
    '',
    ...(p.since
      ? [
          `Antes de nada, comprueba que el servidor tiene la ${p.since}: abre \`/version.json\` en tu web. Si no existe (instalaciones anteriores a estos paquetes), asegúrate por otra vía; si no estás seguro de qué versión hay, usa el paquete completo (\`npm run deploy:package\`).`,
          '',
        ]
      : []),
    '## Contenido',
    '',
    p.since
      ? `- \`web/\`: ${p.webFiles.length} ficheros de la web nuevos o cambiados (${p.unchanged} siguen igual y no hace falta subirlos).`
      : `- \`web/\`: la web completa (${p.webFiles.length} ficheros).`,
  ]
  if (p.since) {
    lines.push(
      `- \`ELIMINAR.txt\`: ${p.webRemoved.length + p.serverRemoved.length} ficheros que ya no se usan.`,
    )
  }
  if (p.serverFiles.length > 0) {
    lines.push(
      `- \`servidor/\`: ${p.serverFiles.length} ficheros de la instalación con Express${p.since ? ' que cambiaron' : ''}.`,
    )
  }
  lines.push(
    `- \`web/version.json\`: versión instalada (${p.version}). Súbelo siempre: el próximo paquete de actualización parte de él.`,
    '- `manifest.json`: huella SHA-256 de cada fichero de la web de esta versión, para comprobar lo que hay en el servidor. No hace falta subirlo.',
    '',
    '## Cloudflare Pages',
    '',
    'No necesita este paquete: despliega solo en cada push a `main`.',
    '',
    '## Hosting estático (FTP, SFTP, Apache, nginx…)',
    '',
  )
  if (p.since) {
    lines.push(
      '1. Sube el contenido de `web/assets/` a la carpeta `assets/` de la web.',
      '2. Sube el resto de `web/` (`index.html` y demás) a la raíz de la web, menos `sw.js`. En este orden, nadie carga un `index.html` que pida ficheros aún no subidos.',
      `3. ${SW_LAST}`,
      '4. Borra de la web los ficheros de la sección «Web» de `ELIMINAR.txt`. Mejor tras unos minutos: alguien con la página abierta aún podría pedirlos.',
      `5. Abre la web y recarga sin caché. \`/version.json\` debe decir ${p.version}.`,
    )
  } else {
    lines.push(
      '1. Sube el contenido de `web/` a la raíz de la web: primero `assets/`, después el resto menos `sw.js`.',
      `2. ${SW_LAST}`,
      '3. Si había una versión anterior, borra los ficheros de `assets/` que no estén en este paquete (o vacía la carpeta antes de subir).',
      `4. Abre la web y recarga sin caché. \`/version.json\` debe decir ${p.version}.`,
    )
  }
  lines.push(
    '',
    '`_headers` y `_redirects` solo los entienden Cloudflare Pages y Netlify. En Apache o nginx hay que configurar las mismas cabeceras de seguridad (CSP…), `Cache-Control: no-cache` para `sw.js` y `manifest.webmanifest`, y enviar a `index.html` cualquier ruta que no sea un fichero: ver «Despliegue» en `CONTRIBUTING.md`.',
    '',
    '## Instalación con Express (`npm start`)',
    '',
  )
  if (p.since) {
    let n = 1
    lines.push(`${n++}. Para la app.`)
    lines.push(
      `${n++}. Copia el contenido de \`web/\` en la carpeta \`dist/\` de la instalación y borra de \`dist/\` los ficheros de la sección «Web» de \`ELIMINAR.txt\`.`,
    )
    if (p.serverFiles.length > 0) {
      lines.push(
        `${n++}. Copia el contenido de \`servidor/\` en la raíz de la instalación, sustituyendo lo que haya.`,
      )
    }
    if (p.serverRemoved.length > 0) {
      lines.push(`${n++}. Borra los ficheros de la sección «Servidor» de \`ELIMINAR.txt\`.`)
    }
    if (p.lockChanged) lines.push(`${n++}. Las dependencias cambiaron: ejecuta \`npm ci\`.`)
    lines.push(`${n++}. Arranca de nuevo: \`NODE_ENV=production npm start\`.`)
    if (p.serverFiles.length === 0 && p.serverRemoved.length === 0) {
      lines.push('', 'Los ficheros del servidor no cambiaron: basta con actualizar `dist/`.')
    }
  } else {
    lines.push(
      '1. Copia el contenido de `servidor/` en la carpeta de la instalación.',
      '2. Copia `web/` dentro de esa carpeta con el nombre `dist/`.',
      '3. Ejecuta `npm ci` (hace falta Node 20 o posterior).',
      '4. Si el proceso va detrás de un proxy en otra máquina o en un contenedor, copia `.env.example` a `.env` y pon `HOST=0.0.0.0`.',
      '5. Arranca: `NODE_ENV=production npm start`.',
    )
  }
  lines.push('')
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// Principal
// ---------------------------------------------------------------------------

function parseArgs(argv: string[]): { since: string | null; allowDirty: boolean } {
  let since: string | null = null
  let allowDirty = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--since') since = argv[++i] ?? ''
    else if (a.startsWith('--since=')) since = a.slice('--since='.length)
    else if (a === '--allow-dirty') allowDirty = true
    else if (a === '--help' || a === '-h') {
      console.log(
        'Uso: npm run deploy:package [<versión>]\n' +
          '  Sin versión: paquete completo. Con 1.3.0: solo lo que cambió desde v1.3.0.',
      )
      process.exit(0)
    } else if (!a.startsWith('-') && since === null) since = a
    else throw new UsageError(`Opción desconocida: ${a}`)
  }
  if (since === '') throw new UsageError('Falta la versión (p. ej. npm run deploy:package 1.3.0).')
  return { since, allowDirty }
}

function main(): void {
  const { since, allowDirty } = parseArgs(process.argv.slice(2))

  if (!allowDirty && git(['status', '--porcelain']) !== '') {
    throw new UsageError(
      'Hay cambios sin commit: el paquete no correspondería a ninguna versión. Haz commit antes (o usa --allow-dirty).',
    )
  }
  const sinceTag = since ? resolveTag(since) : null
  const commit = git(['rev-parse', '--short', 'HEAD'])
  // `v1.3.0` si HEAD está etiquetado; si no, `v1.3.0-2-gdcce591`.
  const version = git(['describe', '--tags', '--always']).replace(/^v/, '')
  const sinceLabel = sinceTag?.replace(/^v/, '') ?? null
  if (sinceTag && git(['rev-parse', `${sinceTag}^{commit}`]) === git(['rev-parse', 'HEAD'])) {
    throw new UsageError(`HEAD es la propia ${sinceTag}: no hay nada que actualizar.`)
  }

  console.log(`▸ Compilando la versión actual (${version})…`)
  run('npm', ['run', 'build'])
  const dist = join(ROOT, 'dist')
  const current = hashTree(dist)

  let webFiles: string[]
  let webRemoved: string[] = []
  let unchanged = 0
  let serverFiles: string[]
  let serverRemoved: string[] = []
  let lockChanged = false

  if (sinceTag) {
    const old = buildOldVersion(sinceTag)
    webFiles = [...current].filter(([f, h]) => old.get(f) !== h).map(([f]) => f)
    webRemoved = [...old.keys()].filter((f) => !current.has(f))
    unchanged = current.size - webFiles.length

    const changed = git(['diff', '--name-status', sinceTag, 'HEAD', '--', ...SERVER_PATHS])
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split('\t'))
    serverFiles = []
    for (const [status, ...paths] of changed) {
      // Renombrado: «R100\tviejo\tnuevo».
      if (status!.startsWith('R')) {
        serverRemoved.push(paths[0]!)
        serverFiles.push(paths[1]!)
      } else if (status === 'D') serverRemoved.push(paths[0]!)
      else serverFiles.push(paths[0]!)
    }
    lockChanged = serverFiles.includes('package-lock.json')
  } else {
    webFiles = [...current.keys()]
    serverFiles = git(['ls-files', '--', ...SERVER_PATHS]).split('\n').filter(Boolean)
  }

  if (webFiles.length === 0 && webRemoved.length === 0 && serverFiles.length === 0 && serverRemoved.length === 0) {
    console.log(`\nNo hay diferencias con la ${sinceLabel}: no hace falta subir nada.`)
    return
  }

  const name = sinceLabel ? `taxES-${version}-desde-${sinceLabel}` : `taxES-${version}-completo`
  const out = join(OUT_ROOT, name)
  rmSync(out, { recursive: true, force: true })
  rmSync(`${out}.zip`, { force: true })
  mkdirSync(out, { recursive: true })

  for (const f of webFiles) copyInto(dist, f, join(out, 'web'))
  // Fuera de las huellas: la versión anterior no lo tenía o tenía otro.
  mkdirSync(join(out, 'web'), { recursive: true })
  writeFileSync(
    join(out, 'web', 'version.json'),
    JSON.stringify({ app: 'taxES', version, commit, generatedAt: new Date().toISOString() }, null, 2) +
      '\n',
  )
  for (const f of serverFiles) copyInto(ROOT, f, join(out, 'servidor'))

  if (sinceLabel) {
    const del = [
      `# Ficheros que sobran al pasar de la ${sinceLabel} a la ${version}.`,
      '',
      '## Web (raíz de la web, o dist/ con Express)',
      ...(webRemoved.length > 0 ? webRemoved : ['(ninguno)']),
      '',
      '## Servidor (solo instalación con Express)',
      ...(serverRemoved.length > 0 ? serverRemoved : ['(ninguno)']),
      '',
    ]
    writeFileSync(join(out, 'ELIMINAR.txt'), del.join('\n'))
  }
  writeFileSync(
    join(out, 'manifest.json'),
    JSON.stringify(
      {
        app: 'taxES',
        version,
        since: sinceLabel,
        commit,
        generatedAt: new Date().toISOString(),
        web: Object.fromEntries(current),
      },
      null,
      2,
    ) + '\n',
  )
  const plan: Plan = {
    version,
    since: sinceLabel,
    commit,
    webFiles,
    webRemoved,
    serverFiles,
    serverRemoved,
    lockChanged,
    unchanged,
  }
  writeFileSync(join(out, 'LEEME.md'), readme(plan))

  const zip = spawnSync('zip', ['-qr', `${name}.zip`, name], { cwd: OUT_ROOT, stdio: 'inherit' })
  const zipped = zip.status === 0

  console.log(`\n✓ Paquete listo: ${posix(relative(ROOT, out))}${zipped ? ` (y ${name}.zip)` : ''}`)
  console.log(
    sinceLabel
      ? `  Web: ${webFiles.length} para subir, ${webRemoved.length} para borrar, ${unchanged} sin cambios.`
      : `  Web: ${webFiles.length} ficheros.`,
  )
  console.log(
    `  Servidor (Express): ${serverFiles.length} para subir${sinceLabel ? `, ${serverRemoved.length} para borrar` : ''}${lockChanged ? ' · dependencias cambiadas: npm ci' : ''}.`,
  )
  if (!zipped) console.log('  (No se pudo crear el .zip: falta la orden `zip`. La carpeta vale igual.)')
  console.log('  Pasos para subirlo: LEEME.md dentro del paquete.')
}

try {
  main()
} catch (err) {
  console.error(`\n✗ ${err instanceof Error ? err.message : String(err)}`)
  process.exit(err instanceof UsageError ? 2 : 1)
}
