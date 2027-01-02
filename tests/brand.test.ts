import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import sharp from 'sharp'
import { accountKey } from '../src/main/quota'
import { createHash } from 'node:crypto'
import { fixture } from './fixture'

const read = (path: string) => readFileSync(path, 'utf8')
test('ShiroCue packaging and UI use one release identity without invalidating saved accounts', () => {
  const pkg = JSON.parse(read('package.json'))
  const locked = JSON.parse(read('package-lock.json')).packages['']
  assert.equal(pkg.name, 'shirocue')
  assert.equal(pkg.productName, '白铃 ShiroCue')
  assert.equal(pkg.executableName, 'ShiroCue')
  assert.equal(locked.name, pkg.name)
  assert.equal(locked.version, pkg.version)
  const f = fixture()
  try {
    assert.equal(f.engine.snapshot().version, pkg.version)
  } finally {
    f.close()
  }
  assert.ok(read('src/ui/index.html').includes('<title>' + pkg.productName + '</title>'))
  assert.ok(!/Codex[ -]?Flow/i.test(read('src/main/index.ts')))
  assert.ok(read('src/main/index.ts').includes("'FlowData'"))
  assert.equal(accountKey('fixture'), createHash('sha256').update('codex-flow/account/fixture').digest('hex'))
})
for (const asset of ['shirocue.png', 'shirocue-small.png']) {
  test(asset + ' is a transparent silver-white icon with a legible dark outline', async () => {
    const { data, info } = await sharp('assets/' + asset)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    assert.equal(info.width, info.height)
    let light = 0,
      hair = 0,
      transparent = 0,
      outline = 0
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]]
      if (a < 12) transparent++
      if (a > 230 && r < 42 && g < 42 && b < 92) outline++
      const y = Math.floor(i / 4 / info.width) / info.height,
        x = ((i / 4) % info.width) / info.width
      if (y > 0.27 && y < 0.48 && x > 0.26 && x < 0.59 && a > 230) {
        hair++
        if (r > 190 && g > 190 && b > 190 && Math.abs(r - b) < 52) light++
      }
    }
    assert.ok(transparent > info.width * info.height * 0.08)
    assert.ok(outline > info.width * info.height * 0.03)
    assert.ok(hair > 5000 && light / hair > 0.59)
  })
}
