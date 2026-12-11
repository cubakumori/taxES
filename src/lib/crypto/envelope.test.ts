import { describe, expect, it } from 'vitest'
import {
  decryptEnvelope,
  type EncryptedEnvelope,
  encryptJsonToEnvelope,
  ENVELOPE_VERSION,
  InvalidEnvelopeError,
  isEncryptedEnvelope,
  MIN_PASSPHRASE_LENGTH,
  PBKDF2_MAX_ITERATIONS_ON_IMPORT,
  PBKDF2_MIN_ITERATIONS_ON_IMPORT,
  WeakEnvelopeError,
  WrongPassphraseError,
} from './envelope'

// Iteraciones de test = mínimo aceptado en import. Corrección criptográfica no
// depende del número, pero por debajo de este umbral el descifrado falla con
// WeakEnvelopeError (defensa contra backups con KDF rebajada).
const TEST_ITERATIONS = PBKDF2_MIN_ITERATIONS_ON_IMPORT
const PASS = 'correcto caballo batería grapa'
const PASS_ALT = 'otra passphrase larga 1234'

// ---------------------------------------------------------------------------
// Envelopes REALES de formatos anteriores (contenido sintético). Son la red de
// seguridad contra romper la lectura de backups ya existentes: si un cambio en
// `envelope.ts` hace fallar estos tests, hay usuarios que perderían acceso a
// sus copias. No regenerar; añadir uno nuevo por cada formato que aparezca.
// ---------------------------------------------------------------------------

const FIXTURE_PLAINTEXT = '{"app":"taxES","fixture":"backup-de-regresion","n":42}'

/** Formato de taxES ≤ 1.1.0: `v: 1`, AES-GCM sin AAD, passphrase de 8 caracteres. */
const LEGACY_NO_AAD_PASS = 'clave-08'
const LEGACY_NO_AAD: EncryptedEnvelope = {
  app: 'taxES',
  v: 1,
  kind: 'encrypted-session',
  algo: 'AES-GCM-256',
  kdf: {
    name: 'PBKDF2',
    hash: 'SHA-256',
    iterations: 600000,
    salt: 'WOrkWMxUnVIwJSO9tUS/XA==',
  },
  iv: 'tuv+JfhfcQE5Edcj',
  ciphertext:
    'Ynw4Dm7OmXjsfqui+W+eGgxwa3V1zMf3LyGxn9W7Dd5r8weScwjtO+hpSk9MjnQhIKkagMFHqyyq59ATPGstslWCN9YPkg==',
  createdAt: '2026-04-21T09:00:00.000Z',
}

/** Formato de taxES 1.1.1: `v: 1` con AAD `taxES/v1|…` (generado con aquel código). */
const V1_WITH_AAD_PASS = 'passphrase-de-1.1.1'
const V1_WITH_AAD: EncryptedEnvelope = {
  app: 'taxES',
  v: 1,
  kind: 'encrypted-session',
  algo: 'AES-GCM-256',
  kdf: {
    name: 'PBKDF2',
    hash: 'SHA-256',
    iterations: 600000,
    salt: '6YdHsSD+AHEsw0/lV6HSJg==',
  },
  iv: 'jZGCnlDdlttN0suB',
  ciphertext:
    'cEabcnnZjZFSvnwahIVNWVYr/CDdDeRmBBrb4oCdh17clHJjQoqP8O8kKRf32wc9oVqPiWTbc9XlZN2hbluqO3K71vZjhw==',
  createdAt: '2026-12-11T10:13:18.321Z',
}

describe('encryptJsonToEnvelope / decryptEnvelope', () => {
  it('round-trip preserva el plaintext exacto', async () => {
    const plaintext = JSON.stringify({ hello: 'world', n: 42, emoji: '🔐' })
    const envelope = await encryptJsonToEnvelope(plaintext, PASS, TEST_ITERATIONS)
    const decrypted = await decryptEnvelope(envelope, PASS)
    expect(decrypted).toBe(plaintext)
  })

  it(`escribe siempre el formato actual (v${ENVELOPE_VERSION})`, async () => {
    const envelope = await encryptJsonToEnvelope('x', PASS, TEST_ITERATIONS)
    expect(envelope.v).toBe(ENVELOPE_VERSION)
  })

  it('genera salt e IV distintos en cada cifrado', async () => {
    const a = await encryptJsonToEnvelope('mismo texto', PASS, TEST_ITERATIONS)
    const b = await encryptJsonToEnvelope('mismo texto', PASS, TEST_ITERATIONS)
    expect(a.kdf.salt).not.toBe(b.kdf.salt)
    expect(a.iv).not.toBe(b.iv)
    expect(a.ciphertext).not.toBe(b.ciphertext)
  })

  it('lanza WrongPassphraseError con passphrase incorrecta', async () => {
    const envelope = await encryptJsonToEnvelope('secreto', PASS, TEST_ITERATIONS)
    await expect(decryptEnvelope(envelope, PASS_ALT)).rejects.toBeInstanceOf(
      WrongPassphraseError,
    )
  })

  it('lanza WrongPassphraseError si el ciphertext está tampered', async () => {
    const envelope = await encryptJsonToEnvelope('secreto', PASS, TEST_ITERATIONS)
    // Flip el último byte del ciphertext (base64 → bytes → flip → base64).
    const bytes = Uint8Array.from(atob(envelope.ciphertext), (c) => c.charCodeAt(0))
    bytes[bytes.length - 1] ^= 0x01
    let bin = ''
    for (const b of bytes) bin += String.fromCharCode(b)
    const tampered = { ...envelope, ciphertext: btoa(bin) }
    await expect(decryptEnvelope(tampered, PASS)).rejects.toBeInstanceOf(
      WrongPassphraseError,
    )
  })

  it('lanza WrongPassphraseError si las iteraciones del envelope se manipulan', async () => {
    // AAD incluye iterations: cambiarlas (manteniéndolas ≥ mínimo) debe romper GCM.
    const envelope = await encryptJsonToEnvelope('secreto', PASS, TEST_ITERATIONS + 50_000)
    const tampered = {
      ...envelope,
      kdf: { ...envelope.kdf, iterations: TEST_ITERATIONS },
    }
    await expect(decryptEnvelope(tampered, PASS)).rejects.toBeInstanceOf(
      WrongPassphraseError,
    )
  })

  it('lanza WeakEnvelopeError si el envelope viene con iteraciones por debajo del mínimo', async () => {
    const envelope = await encryptJsonToEnvelope('secreto', PASS, TEST_ITERATIONS)
    const weak = {
      ...envelope,
      kdf: { ...envelope.kdf, iterations: 1000 },
    }
    await expect(decryptEnvelope(weak, PASS)).rejects.toBeInstanceOf(
      WeakEnvelopeError,
    )
  })

  it(`rechaza passphrase con menos de ${MIN_PASSPHRASE_LENGTH} caracteres`, async () => {
    await expect(
      encryptJsonToEnvelope('x', 'corta', TEST_ITERATIONS),
    ).rejects.toThrow(/al menos/)
  })
})

describe('compatibilidad con backups de versiones anteriores', () => {
  it('abre un backup de taxES ≤ 1.1.0 (v1 sin AAD, passphrase corta)', async () => {
    expect(LEGACY_NO_AAD_PASS.length).toBeLessThan(MIN_PASSPHRASE_LENGTH)
    await expect(decryptEnvelope(LEGACY_NO_AAD, LEGACY_NO_AAD_PASS)).resolves.toBe(
      FIXTURE_PLAINTEXT,
    )
  })

  it('abre un backup de taxES 1.1.1 (v1 con AAD)', async () => {
    await expect(decryptEnvelope(V1_WITH_AAD, V1_WITH_AAD_PASS)).resolves.toBe(
      FIXTURE_PLAINTEXT,
    )
  })

  it('sigue rechazando la passphrase incorrecta en ambos formatos v1', async () => {
    await expect(decryptEnvelope(LEGACY_NO_AAD, PASS)).rejects.toBeInstanceOf(
      WrongPassphraseError,
    )
    await expect(decryptEnvelope(V1_WITH_AAD, PASS)).rejects.toBeInstanceOf(
      WrongPassphraseError,
    )
  })

  it('un envelope v2 no se puede degradar a v1 para saltarse el AAD', async () => {
    const envelope = await encryptJsonToEnvelope('secreto', PASS, TEST_ITERATIONS)
    const downgraded = { ...envelope, v: 1 } as EncryptedEnvelope
    await expect(decryptEnvelope(downgraded, PASS)).rejects.toBeInstanceOf(
      WrongPassphraseError,
    )
  })
})

describe('validación de envelopes malformados', () => {
  // Cada caso parte de un envelope válido y rompe un único campo. Ninguno debe
  // llegar a derivar clave ni filtrar un error crudo del motor criptográfico.
  const cases: Array<[string, (e: EncryptedEnvelope) => unknown, RegExp]> = [
    ['iterations ausente', (e) => ({ ...e, kdf: { ...e.kdf, iterations: undefined } }), /iteraciones/],
    ['iterations no numérico', (e) => ({ ...e, kdf: { ...e.kdf, iterations: 'abc' } }), /iteraciones/],
    ['iterations decimal', (e) => ({ ...e, kdf: { ...e.kdf, iterations: 150000.5 } }), /iteraciones/],
    [
      'iterations por encima del máximo',
      (e) => ({ ...e, kdf: { ...e.kdf, iterations: PBKDF2_MAX_ITERATIONS_ON_IMPORT + 1 } }),
      /anómalo/,
    ],
    ['kdf ausente', (e) => ({ ...e, kdf: null }), /algoritmo/],
    ['hash desconocido', (e) => ({ ...e, kdf: { ...e.kdf, hash: 'MD5' } }), /algoritmo/],
    ['algo desconocido', (e) => ({ ...e, algo: 'ROT13' }), /algoritmo/],
    ['salt ausente', (e) => ({ ...e, kdf: { ...e.kdf, salt: undefined } }), /salt/],
    ['iv no base64', (e) => ({ ...e, iv: '***' }), /iv/],
    ['iv de tamaño incorrecto', (e) => ({ ...e, iv: 'AAAA' }), /tamaño/],
    ['ciphertext vacío', (e) => ({ ...e, ciphertext: '' }), /ciphertext/],
    ['versión de formato futura', (e) => ({ ...e, v: 99 }), /más reciente/],
    ['versión de formato inválida', (e) => ({ ...e, v: 0 }), /desconocida/],
  ]

  it.each(cases)('%s → InvalidEnvelopeError', async (_label, mutate, messageRe) => {
    const envelope = await encryptJsonToEnvelope('secreto', PASS, TEST_ITERATIONS)
    const broken = mutate(envelope) as EncryptedEnvelope
    const error = await decryptEnvelope(broken, PASS).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(InvalidEnvelopeError)
    expect((error as Error).message).toMatch(messageRe)
  })
})

describe('isEncryptedEnvelope', () => {
  it('reconoce un envelope válido', async () => {
    const envelope = await encryptJsonToEnvelope('x', PASS, TEST_ITERATIONS)
    expect(isEncryptedEnvelope(envelope)).toBe(true)
  })

  it('reconoce envelopes de formatos anteriores y posteriores', () => {
    // Los posteriores se reconocen para poder decir «actualiza la app» en vez
    // de «archivo no reconocido».
    expect(isEncryptedEnvelope(LEGACY_NO_AAD)).toBe(true)
    expect(isEncryptedEnvelope(V1_WITH_AAD)).toBe(true)
    expect(isEncryptedEnvelope({ ...V1_WITH_AAD, v: 99 })).toBe(true)
  })

  it('rechaza un JSON de sesión en claro', () => {
    expect(
      isEncryptedEnvelope({ app: 'taxES', v: 1, dividendDoc: null }),
    ).toBe(false)
  })

  it('rechaza basura', () => {
    expect(isEncryptedEnvelope(null)).toBe(false)
    expect(isEncryptedEnvelope('string')).toBe(false)
    expect(isEncryptedEnvelope({})).toBe(false)
  })
})
