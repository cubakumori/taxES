/**
 * Localiza un extracto de muestra para los scripts de verificación offline.
 *
 * Orden: argumento de línea de comandos si lo hay; si no, el primer fichero de
 * `samples/` cuyo nombre encaje con `pattern`. Así ningún script lleva nombres
 * de fichero concretos (que en IBKR incluyen el número de cuenta) escritos en
 * el código.
 */

import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

export function findSample(pattern: RegExp, what: string): string {
  const cliArg = process.argv[2]
  if (cliArg) return resolve(cliArg)

  const dir = resolve('samples')
  if (existsSync(dir)) {
    const match = readdirSync(dir)
      .filter((name) => pattern.test(name))
      .sort()[0]
    if (match) return resolve(dir, match)
  }
  throw new Error(
    `No se encontró ${what} en samples/. Copia ahí el fichero o pasa la ruta como argumento.`,
  )
}
