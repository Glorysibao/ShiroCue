import assert from 'node:assert/strict'
import { readFileSync as read } from 'node:fs'
import { resolve, join } from 'node:path'
import * as R from 'resedit'
import * as PE from 'pe-library'
import { extractFile, listPackage } from '@electron/asar'
const dir = resolve(process.argv[2] || 'release/ShiroCue')
const ico = read(join(dir, 'resources/icon.ico'))
assert.deepEqual(ico, read('dist/icon.ico'))
const contents = R.Data.IconFile.from(ico).icons
const sizes = contents.map((x) => x.width || 256)
assert.deepEqual(sizes, [16, 20, 24, 28, 32, 40, 48, 56, 64, 80, 96, 128, 256])
const exe = PE.NtExecutable.from(read(join(dir, 'ShiroCue.exe')), { ignoreCert: true })
const res = PE.NtExecutableResource.from(exe)
const groups = R.Resource.IconGroupEntry.fromEntries(res.entries)
assert.ok(groups.length > 0)
for (const group of groups) {
  const icons = group.getIconItemsFromEntries(res.entries)
  assert.equal(icons.length, contents.length)
  for (let i = 0; i < contents.length; i++)
    assert.deepEqual(Buffer.from(icons[i].generate()), Buffer.from(contents[i].data.generate()))
}
const pack = join(dir, 'resources/app.asar')
assert.ok(!listPackage(pack).some((p) => p.endsWith('mark.svg')))
for (const f of ['mark.png', 'icon.png', 'tray.png']) assert.deepEqual(extractFile(pack, f), read('dist/' + f))
assert.equal(JSON.parse(extractFile(pack, 'package.json')).version, JSON.parse(read('package.json')).version)
console.log('OK Windows executable group icons, external ICO and ASAR', sizes.join(' / '))
