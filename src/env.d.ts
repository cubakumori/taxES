/** Versión de `package.json`, inyectada por Vite al compilar (`define`). */
declare const __APP_VERSION__: string

/**
 * Commit corto del código compilado: el de Cloudflare Pages o GitHub Actions
 * si compilan ellos, o el de `git rev-parse` en local. Vacío si no hay git.
 */
declare const __APP_COMMIT__: string
