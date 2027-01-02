import ts from 'typescript'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
const han = /[\u3400-\u9fff]/
const catalogPath = resolve('locales/en.json')
const dictionary = existsSync(catalogPath) ? JSON.parse(readFileSync(catalogPath, 'utf8')) : {}
// Only translate string literals in our source. User prompts, task names, paths,
// session contents and protocol messages never pass through this compiler.
export function collect(file, code) {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true)
  const entries = []
  function visit(n) {
    const jsx = ts.isJsxText(n)
    const template = ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)
    if ((jsx || ts.isStringLiteralLike(n) || template) && han.test(n.text)) {
      const value = jsx
        ? n.text
            .replace(/^\s*\n\s*/, '')
            .replace(/\s*\n\s*$/, '')
            .replace(/\s*\n\s*/g, ' ')
        : n.text
      const start = jsx ? n.pos : n.getStart(source)
      const end = n.getEnd()
      entries.push({ value, start, end, jsx, template })
    }
    ts.forEachChild(n, visit)
  }
  visit(source)
  return entries
}
export function messages() {
  const catalog = new Map()
  for (const root of ['src/common', 'src/ui', 'src/main']) {
    for (const name of readdirSync(root).sort()) {
      if (!/\.tsx?$/.test(name) || name === 'presentation.ts' || name === 'language.ts') continue
      const path = join(root, name),
        code = readFileSync(path, 'utf8')
      for (const { value, template } of collect(path, code)) {
        if (template) throw Error('Use complete translatable phrases in ' + path + ' instead of ' + value)
        if (!catalog.has(value)) catalog.set(value, [])
        const files = catalog.get(value)
        if (!files.includes(name)) files.push(name)
      }
    }
  }
  return catalog
}
export function translate(path, code) {
  const changes = collect(path, code)
  for (const { start, end, value, jsx, template } of changes.reverse()) {
    if (!Object.hasOwn(dictionary, value) || template)
      throw Error('Missing translation in ' + path + ' ' + JSON.stringify(value))
    const text = JSON.stringify(dictionary[value])
    code = code.slice(0, start) + (jsx ? '{' + text + '}' : text) + code.slice(end)
  }
  return code
}
export const englishPlugin = {
  name: 'shirocue-english',
  setup(build) {
    build.onLoad({ filter: /\.tsx?$/ }, ({ path }) => {
      if (!/^src[\\/](ui|common)[\\/]/.test(relative('.', path))) return
      return {
        contents: translate(path, readFileSync(path, 'utf8')),
        loader: path.endsWith('x') ? 'tsx' : 'ts',
      }
    })
  },
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const entries = [...messages()].filter(([value]) => !Object.hasOwn(dictionary, value))
  if (process.argv.includes('--dump')) console.log(JSON.stringify(entries))
  else if (entries.length)
    throw Error('Missing English translations: ' + entries.map((e) => JSON.stringify(e[0])).join(' / '))
  else console.log('Translation coverage:', messages().size, 'strings')
}
