import {
  readFileSync as read,
  writeFileSync as write,
  copyFileSync as copy,
  mkdirSync as mkdir,
  readdirSync as ls,
  existsSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { createPackageWithOptions } from '@electron/asar'
import * as R from 'resedit'
import * as PE from 'pe-library'

const pkg = JSON.parse(read('package.json', 'utf8'))
const arch = process.argv.find((x) => x.startsWith('--arch='))?.split('=')[1] || 'x64'
const machines = { x64: 0x8664, arm64: 0xaa64 }
if (!Object.hasOwn(machines, arch)) throw Error('Unsupported architecture')
const release = resolve('release', arch === 'x64' ? '' : arch, pkg.executableName)
const executable = pkg.executableName + '.exe'
const dist = resolve(
  arch === 'x64'
    ? 'node_modules/electron/dist'
    : process.env['SHIRO_ELECTRON_' + arch.toUpperCase()] || '../tools/electron-' + arch,
)
const helpers = arch === 'x64' ? 'dist' : resolve('.tmp', 'native', arch)
const runtime = read(join(dist, 'version'), 'utf8').trim()
if (runtime !== pkg.devDependencies.electron) throw Error('Wrong runtime: ' + runtime)
for (const path of [
  join(dist, 'electron.exe'),
  join(helpers, 'ShiroCueJob.exe'),
  join(helpers, 'ShiroCueConsole.exe'),
]) {
  const bytes = read(path)
  if (bytes.readUInt16LE(bytes.readUInt32LE(0x3c) + 4) !== machines[arch])
    throw Error('Invalid machine: ' + path)
}
const root = 'dist'
for (const dir of ['', 'resources', 'locales', 'agreements']) mkdir(join(release, dir), { recursive: true })
for (const forbidden of ['FlowData', 'resources/installation.lang', 'resources/default_app.asar'])
  if (existsSync(join(release, forbidden))) throw Error('Expected a clean build output, found ' + forbidden)
const copyRuntime = process.argv.includes('--runtime') || !existsSync(join(release, executable))
if (copyRuntime) {
  for (const entry of ls(dist, { withFileTypes: true })) {
    if (entry.isFile() && entry.name !== 'electron.exe' && !entry.name.endsWith('.log'))
      copy(join(dist, entry.name), join(release, entry.name))
  }
  for (const locale of ['zh-CN', 'zh-TW', 'en-US'])
    copy(join(dist, 'locales', locale + '.pak'), join(release, 'locales', locale + '.pak'))
}
{
  const exe = PE.NtExecutable.from(read(join(dist, 'electron.exe')), { ignoreCert: true })
  const res = PE.NtExecutableResource.from(exe)
  const ico = R.Data.IconFile.from(read(join(root, 'icon.ico')))
  for (const group of R.Resource.IconGroupEntry.fromEntries(res.entries)) {
    R.Resource.IconGroupEntry.replaceIconsForResource(
      res.entries,
      group.id,
      group.lang,
      ico.icons.map((icon) => icon.data),
    )
  }
  for (const info of R.Resource.VersionInfo.fromEntries(res.entries)) {
    info.setFileVersion(...pkg.version.split('.').map(Number), 0, 1033)
    info.setProductVersion(...pkg.version.split('.').map(Number), 0, 1033)
    const translations = info.getAllLanguagesForStringValues()
    for (const pair of translations)
      info.setStringValues(pair, {
        FileDescription: pkg.productName,
        ProductName: pkg.productName,
        CompanyName: pkg.author,
        LegalCopyright: '© 2026 ' + pkg.author + ' · CC BY-NC-ND 4.0 · Electron contributors',
        InternalName: pkg.executableName,
        OriginalFilename: executable,
        ProductVersion: pkg.version,
        FileVersion: pkg.version + '.0',
      })
    info.outputToResourceEntries(res.entries)
  }
  res.outputResource(exe)
  write(join(release, executable), new Uint8Array(exe.generate()))
}
write(
  join(root, 'package.json'),
  JSON.stringify({
    name: pkg.name,
    productName: pkg.productName,
    version: pkg.version,
    author: pkg.author,
    license: pkg.license,
    main: 'main.cjs',
  }),
)
for (const locale of ['en', 'zh-CN']) {
  const file = join('agreements', 'Agreement.' + locale + '.txt')
  const content = read(file, 'utf8').replace(/^\uFEFF/, '')
  if (![pkg.version, pkg.author, 'CC BY-NC-ND 4.0'].every((x) => content.includes(x)))
    throw Error('Stale agreement ' + file)
  write(join(release, file), '\uFEFF' + content.replace(/\r?\n/g, '\r\n'))
}
write(
  join(release, 'THIRD-PARTY-NOTICES.txt'),
  read(join(root, 'THIRD-PARTY-NOTICES.txt'), 'utf8') +
    (arch === 'arm64' ? '\n\nLLVM-MinGW runtime\n' + read('native/LLVM-LICENSE.txt', 'utf8') : ''),
)
copy(join(helpers, 'ShiroCueJob.exe'), join(release, 'resources', 'ShiroCueJob.exe'))
copy(join(root, 'icon.ico'), join(release, 'resources', 'icon.ico'))
copy(join(root, 'ShiroCueLink.cjs'), join(release, 'resources', 'ShiroCueLink.cjs'))
copy(join(helpers, 'ShiroCueConsole.exe'), join(release, 'resources', 'ShiroCueConsole.exe'))
await createPackageWithOptions(root, join(release, 'resources', 'app.asar'), {
  globOptions: { ignore: ['**/ShiroCueJob.exe', '**/ShiroCueLink.cjs', '**/ShiroCueConsole.exe'] },
})
console.log('Portable Windows', arch, 'Electron', runtime, release)
