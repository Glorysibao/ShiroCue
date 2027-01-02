import { build } from 'esbuild'
import { englishPlugin } from './translate.mjs'
import { readFileSync as read, writeFileSync as write, mkdirSync, copyFileSync as copy } from 'node:fs'
import sharp from 'sharp'
import { rmSync } from 'node:fs'
import pngToIco from 'png-to-ico'
import { execFileSync } from 'node:child_process'
const out = 'dist'
mkdirSync(out, { recursive: true })
execFileSync(
  'powershell.exe',
  ['-NoLogo', '-NonInteractive', '-NoProfile', '-File', 'scripts/build-host.ps1'],
  { windowsHide: true, stdio: 'inherit' },
)
rmSync('dist/mark.svg', { force: true })
const sizes = [16, 20, 24, 28, 32, 40, 48, 56, 64, 80, 96, 128, 256]
const icons = await Promise.all(
  sizes.map((n) =>
    sharp(n <= 32 ? 'assets/shirocue-small.png' : 'assets/shirocue.png')
      .resize(n, n, { fit: 'contain', kernel: sharp.kernel.lanczos3 })
      .png()
      .toBuffer(),
  ),
)
write('dist/icon.png', icons.at(-1))
write('dist/icon.ico', await pngToIco(icons))
write('dist/tray.png', icons[sizes.indexOf(32)])
await sharp('assets/shirocue-small.png').resize(96, 96).png().toFile('dist/mark.png')
copy('src/ui/index.html', 'dist/index.html')
write(
  'dist/index-en.html',
  read('src/ui/index.html', 'utf8')
    .replace('lang="zh-CN"', 'lang="en"')
    .replace('白铃 ShiroCue', 'ShiroCue')
    .replace('ui.js', 'ui-en.js')
    .replace('ui.css', 'ui-en.css'),
)
const node = {
  platform: 'node',
  bundle: true,
  target: 'node24',
  format: 'cjs',
  external: ['electron'],
  legalComments: 'eof',
}
const rendererOptions = {
  entryPoints: ['src/ui/index.tsx'],
  outfile: 'dist/ui.js',
  platform: 'browser',
  target: 'chrome140',
  bundle: true,
  jsx: 'automatic',
  minify: true,
  legalComments: 'eof',
  metafile: true,
  define: { 'process.env.NODE_ENV': '"production"' },
}
const [, , renderer] = await Promise.all([
  build({ ...node, entryPoints: ['src/main/index.ts'], outfile: 'dist/main.cjs' }),
  build({ ...node, entryPoints: ['src/main/preload.ts'], outfile: 'dist/preload.cjs' }),
  build(rendererOptions),
  build({ ...rendererOptions, outfile: 'dist/ui-en.js', plugins: [englishPlugin] }),
  build({ ...node, entryPoints: ['src/main/linked-host.ts'], outfile: 'dist/ShiroCueLink.cjs' }),
])
const pkgs = [
  'node_modules/ws',
  ...new Set(
    Object.keys(renderer.metafile.inputs)
      .filter((k) => k.startsWith('node_modules/'))
      .map((k) =>
        k
          .split('/')
          .slice(0, k.startsWith('node_modules/@') ? 3 : 2)
          .join('/'),
      ),
  ),
]
const licenses = [
  'Chinese Simplified translation for Inno Setup\nhttps://github.com/kira-96/Inno-Setup-Chinese-Simplified-Translation/tree/1ff90acc4ed4aee82b1cda43253243deee3daed4\n' +
    read('installer/ChineseSimplified.LICENSE.txt', 'utf8'),
]
for (const pkg of pkgs.sort()) {
  const p = JSON.parse(read(pkg + '/package.json'))
  let content = ''
  for (const name of [
    'LICENSE',
    'LICENSE.md',
    'LICENSE.txt',
    'LICENSE.MIT',
    'LICENSE-MIT',
    'license',
    'license.md',
    'License.md',
  ]) {
    try {
      content = read(pkg + '/' + name, 'utf8')
      break
    } catch {}
  }
  if (!content) console.warn('Review license:', pkg, p.license)
  licenses.push(p.name + ' ' + p.version + ' (' + p.license + ')\n' + content)
}
write('dist/THIRD-PARTY-NOTICES.txt', licenses.join('\n\n' + ''.padEnd(72, '-') + '\n\n'))
console.log('白铃 ShiroCue desktop bundle ready. Renderer libraries:', pkgs.length)
