/**
 * Envoltorio cifrado para exportar sesiones de forma portable.
 *
 * Objetivo: el usuario puede guardar el archivo donde quiera (Drive, iCloud,
 * Proton Drive, USB). Aunque la ubicación se comprometa, sin la passphrase
 * nadie puede leer el contenido.
 *
 * Criptografía:
 * - **AES-GCM-256** (authenticated encryption: integridad + confidencialidad)
 * - **PBKDF2** con SHA-256 y 600 000 iteraciones (recomendación OWASP 2023)
 * - Salt aleatorio 16 bytes, IV aleatorio 12 bytes (tamaño óptimo para GCM)
 * - Implementación 100 % con Web Crypto API: sin dependencias, disponible en
 *   todos los navegadores modernos y en Node 20+
 *
 * Amenaza contemplada: atacante con acceso al ciphertext (Drive comprometido,
 * USB perdido). Fuera de alcance: keylogger local, extensión maliciosa en el
 * navegador. Es una herramienta de defensa en profundidad, no una bóveda.
 *
 * Versiones del formato (campo `v`):
 * - **v1 sin AAD** — taxES ≤ 1.1.0.
 * - **v1 con AAD `taxES/v1|…`** — taxES 1.1.1 (añadió AAD sin subir `v`).
 * - **v2 con AAD `taxES/v2|…`** — formato actual; es el único que se escribe.
 *
 * Los tres se pueden leer. Al añadir un formato nuevo: subir `ENVELOPE_VERSION`
 * y NO tocar las ramas de lectura de los anteriores (hay backups de usuarios
 * ahí fuera que solo existen en esos formatos). Los tests llevan un envelope
 * real de cada variante como regresión.
 */

export const PBKDF2_ITERATIONS = 600_000
/**
 * Mínimo aceptado al descifrar un envelope. Bloquea backups generados con
 * iteraciones de test (`encryptJsonToEnvelope(..., 1000)` por ejemplo) que
 * abrirían la puerta a fuerza bruta offline si el archivo cae en malas manos.
 */
export const PBKDF2_MIN_ITERATIONS_ON_IMPORT = 100_000
/**
 * Máximo aceptado al descifrar. PBKDF2 en Web Crypto no se puede cancelar: un
 * envelope manipulado con miles de millones de iteraciones dejaría la pestaña
 * derivando clave durante minutos.
 */
export const PBKDF2_MAX_ITERATIONS_ON_IMPORT = 10_000_000
/** Versión del formato que escribe esta versión de la app. */
export const ENVELOPE_VERSION = 2
/**
 * Longitud mínima de la passphrase al CIFRAR. Al descifrar no se exige: los
 * backups creados por versiones anteriores pueden tener passphrases más cortas
 * y deben seguir pudiéndose abrir.
 */
export const MIN_PASSPHRASE_LENGTH = 12
const SALT_BYTES = 16
const IV_BYTES = 12
const GCM_TAG_BYTES = 16
const KEY_LENGTH_BITS = 256

export interface EncryptedEnvelope {
  app: 'taxES'
  /** Versión del formato; ver la cabecera del fichero. */
  v: 1 | 2
  kind: 'encrypted-session'
  algo: 'AES-GCM-256'
  kdf: {
    name: 'PBKDF2'
    hash: 'SHA-256'
    iterations: number
    /** Base64 de los bytes de salt (16 bytes). */
    salt: string
  }
  /** Base64 del IV (12 bytes). */
  iv: string
  /** Base64 del ciphertext (incluye el tag GCM al final). */
  ciphertext: string
  createdAt: string
}

/** Se lanza cuando el ciphertext no descifra — passphrase incorrecta o datos corruptos. */
export class WrongPassphraseError extends Error {
  constructor() {
    super(
      'No se pudo descifrar el backup. Revisa la passphrase o comprueba que el archivo no esté corrupto.',
    )
    this.name = 'WrongPassphraseError'
  }
}

/** Se lanza al importar un envelope con parámetros KDF demasiado débiles. */
export class WeakEnvelopeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WeakEnvelopeError'
  }
}

/**
 * Se lanza cuando el envelope no se puede ni intentar descifrar: campos
 * ausentes o malformados, algoritmo desconocido o versión de formato posterior
 * a la que entiende esta app. Distinto de `WrongPassphraseError` para que la UI
 * no invite a reintentar la passphrase cuando el problema es el archivo.
 */
export class InvalidEnvelopeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidEnvelopeError'
  }
}

// ---------------------------------------------------------------------------
// Helpers base64 <-> ArrayBuffer (sin deps; funciona en navegador y Node 20+)
// ---------------------------------------------------------------------------

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin)
}

/**
 * Decodifica base64 a un `Uint8Array` con buffer garantizado `ArrayBuffer`
 * (no `SharedArrayBuffer`). TypeScript 5 distingue ambos y Web Crypto solo
 * acepta el primero; construimos el buffer explícitamente para evitar el
 * incidente `Uint8Array<ArrayBufferLike>` / `BufferSource`.
 */
function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64)
  const buf = new ArrayBuffer(bin.length)
  const out = new Uint8Array(buf)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

// ---------------------------------------------------------------------------
// Derivación de clave
// ---------------------------------------------------------------------------

async function deriveKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  const passBytes = new TextEncoder().encode(passphrase)
  const passBuf = new ArrayBuffer(passBytes.byteLength)
  new Uint8Array(passBuf).set(passBytes)
  const material = await crypto.subtle.importKey(
    'raw',
    passBuf,
    { name: 'PBKDF2' },
    false,
    ['deriveKey'],
  )
  const saltBuf = new ArrayBuffer(salt.byteLength)
  new Uint8Array(saltBuf).set(salt)
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBuf,
      iterations,
      hash: 'SHA-256',
    },
    material,
    { name: 'AES-GCM', length: KEY_LENGTH_BITS },
    false,
    ['encrypt', 'decrypt'],
  )
}

// ---------------------------------------------------------------------------
// API pública
// ---------------------------------------------------------------------------

/**
 * Construye el AAD (Additional Authenticated Data) que GCM autentica junto al
 * ciphertext. Cubrimos la versión del formato, los parámetros KDF y el IV en
 * una representación canónica para que cualquier manipulación del envelope
 * (rebajar iteraciones, cambiar salt, degradar `v`) cause un fallo de
 * descifrado.
 */
function buildAad(
  version: number,
  iterations: number,
  saltBase64: string,
  ivBase64: string,
): Uint8Array<ArrayBuffer> {
  const aad = `taxES/v${version}|kdf=PBKDF2|hash=SHA-256|iter=${iterations}|salt=${saltBase64}|iv=${ivBase64}`
  const bytes = new TextEncoder().encode(aad)
  const buf = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buf).set(bytes)
  return new Uint8Array(buf)
}

/**
 * Cifra un string de plaintext y devuelve un envelope JSON-serializable.
 * `iterations` se expone solo para tests; en producción usa el default.
 */
export async function encryptJsonToEnvelope(
  plaintext: string,
  passphrase: string,
  iterations: number = PBKDF2_ITERATIONS,
): Promise<EncryptedEnvelope> {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(
      `La passphrase debe tener al menos ${MIN_PASSPHRASE_LENGTH} caracteres.`,
    )
  }
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES))
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const key = await deriveKey(passphrase, salt, iterations)

  const saltB64 = bytesToBase64(salt)
  const ivB64 = bytesToBase64(iv)
  const aad = buildAad(ENVELOPE_VERSION, iterations, saltB64, ivB64)

  const plaintextBytes = new TextEncoder().encode(plaintext)
  const plaintextBuf = new ArrayBuffer(plaintextBytes.byteLength)
  new Uint8Array(plaintextBuf).set(plaintextBytes)
  const ivBuf = new ArrayBuffer(iv.byteLength)
  new Uint8Array(ivBuf).set(iv)
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: ivBuf, additionalData: aad.buffer },
      key,
      plaintextBuf,
    ),
  )

  return {
    app: 'taxES',
    v: ENVELOPE_VERSION,
    kind: 'encrypted-session',
    algo: 'AES-GCM-256',
    kdf: {
      name: 'PBKDF2',
      hash: 'SHA-256',
      iterations,
      salt: saltB64,
    },
    iv: ivB64,
    ciphertext: bytesToBase64(ciphertext),
    createdAt: new Date().toISOString(),
  }
}

/** Decodifica un campo base64 del envelope o lanza `InvalidEnvelopeError`. */
function decodeField(value: unknown, field: string): Uint8Array<ArrayBuffer> {
  if (typeof value !== 'string' || value === '') {
    throw new InvalidEnvelopeError(
      `El backup cifrado está dañado: falta el campo «${field}».`,
    )
  }
  try {
    return base64ToBytes(value)
  } catch {
    throw new InvalidEnvelopeError(
      `El backup cifrado está dañado: el campo «${field}» no es base64 válido.`,
    )
  }
}

interface ValidatedEnvelope {
  version: 1 | 2
  iterations: number
  salt: Uint8Array<ArrayBuffer>
  iv: Uint8Array<ArrayBuffer>
  ciphertext: Uint8Array<ArrayBuffer>
}

/**
 * Comprueba la forma del envelope ANTES de derivar la clave. El objeto viene de
 * un `JSON.parse` de un archivo elegido por el usuario: no se puede confiar en
 * que respete el tipo `EncryptedEnvelope`.
 */
function validateEnvelope(envelope: EncryptedEnvelope): ValidatedEnvelope {
  const version: unknown = envelope.v
  if (version !== 1 && version !== 2) {
    throw new InvalidEnvelopeError(
      typeof version === 'number' && version > ENVELOPE_VERSION
        ? `Este backup lo creó una versión más reciente de taxES (formato v${version}). Actualiza la app para abrirlo.`
        : 'El backup cifrado tiene una versión de formato desconocida.',
    )
  }
  const kdf: Partial<EncryptedEnvelope['kdf']> = envelope.kdf ?? {}
  if (
    envelope.algo !== 'AES-GCM-256' ||
    kdf.name !== 'PBKDF2' ||
    kdf.hash !== 'SHA-256'
  ) {
    throw new InvalidEnvelopeError(
      'El backup cifrado usa un algoritmo que esta versión de taxES no soporta.',
    )
  }
  const iterations: unknown = kdf.iterations
  if (typeof iterations !== 'number' || !Number.isInteger(iterations)) {
    throw new InvalidEnvelopeError(
      'El backup cifrado está dañado: el número de iteraciones PBKDF2 no es válido.',
    )
  }
  if (iterations < PBKDF2_MIN_ITERATIONS_ON_IMPORT) {
    throw new WeakEnvelopeError(
      `Backup con iteraciones PBKDF2 demasiado bajas (${iterations}). Mínimo aceptado: ${PBKDF2_MIN_ITERATIONS_ON_IMPORT}.`,
    )
  }
  if (iterations > PBKDF2_MAX_ITERATIONS_ON_IMPORT) {
    throw new InvalidEnvelopeError(
      `Backup con un número de iteraciones PBKDF2 anómalo (${iterations}). Máximo aceptado: ${PBKDF2_MAX_ITERATIONS_ON_IMPORT}.`,
    )
  }
  const salt = decodeField(kdf.salt, 'salt')
  const iv = decodeField(envelope.iv, 'iv')
  const ciphertext = decodeField(envelope.ciphertext, 'ciphertext')
  if (iv.byteLength !== IV_BYTES || ciphertext.byteLength < GCM_TAG_BYTES) {
    throw new InvalidEnvelopeError(
      'El backup cifrado está dañado: el IV o el contenido tienen un tamaño inesperado.',
    )
  }
  return { version, iterations, salt, iv, ciphertext }
}

/**
 * Descifra un envelope. Lanza:
 * - `InvalidEnvelopeError` si el archivo está malformado o es de un formato
 *   posterior;
 * - `WeakEnvelopeError` si los parámetros KDF están por debajo del mínimo;
 * - `WrongPassphraseError` si el descifrado falla (passphrase incorrecta,
 *   ciphertext o AAD manipulado).
 */
export async function decryptEnvelope(
  envelope: EncryptedEnvelope,
  passphrase: string,
): Promise<string> {
  const { version, iterations, salt, iv, ciphertext } = validateEnvelope(envelope)
  const key = await deriveKey(passphrase, salt, iterations)
  const aad = buildAad(version, iterations, envelope.kdf.salt, envelope.iv)

  // v2 exige AAD. En v1 conviven dos variantes: con AAD (1.1.1) y sin AAD
  // (≤ 1.1.0); probamos ambas con la misma clave ya derivada. El segundo
  // intento no debilita nada: el tag GCM de un envelope cifrado con AAD nunca
  // valida sin él, y viceversa.
  const aadCandidates: Array<ArrayBuffer | undefined> =
    version === 1 ? [aad.buffer, undefined] : [aad.buffer]

  for (const additionalData of aadCandidates) {
    try {
      const plaintext = await crypto.subtle.decrypt(
        additionalData
          ? { name: 'AES-GCM', iv: iv.buffer, additionalData }
          : { name: 'AES-GCM', iv: iv.buffer },
        key,
        ciphertext.buffer,
      )
      return new TextDecoder().decode(plaintext)
    } catch {
      // Probar el siguiente candidato (si lo hay).
    }
  }
  throw new WrongPassphraseError()
}

/**
 * Discriminador: detecta si un JSON parseado ES un backup cifrado de taxES
 * (de cualquier versión de formato). Solo decide a qué flujo de importación
 * va el archivo; la validación campo a campo la hace `decryptEnvelope`, que
 * puede dar un mensaje concreto de qué está mal.
 */
export function isEncryptedEnvelope(data: unknown): data is EncryptedEnvelope {
  if (!data || typeof data !== 'object') return false
  const d = data as Record<string, unknown>
  return (
    d.app === 'taxES' &&
    typeof d.v === 'number' &&
    d.kind === 'encrypted-session' &&
    typeof d.kdf === 'object' &&
    d.kdf !== null
  )
}
