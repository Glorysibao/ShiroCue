import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
const require = createRequire(import.meta.url)
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
mkdirSync('.tmp', { recursive: true })
await build({
  bundle: true,
  entryPoints: ['tests/renderer.ts'],
  outfile: '.tmp/render-test.cjs',
  format: 'cjs',
  target: 'node24',
  platform: 'node',
  external: ['electron'],
})
execFileSync(require('electron'), [resolve('.tmp/render-test.cjs')], {
  stdio: 'inherit',
  windowsHide: true,
  timeout: 115000,
  env,
})
