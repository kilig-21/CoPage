import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const initialDist = fileURLToPath(new URL('../dist', import.meta.url))
const [dist = initialDist, baseline] = process.argv.slice(2)

function loadBuild(directory) {
  const root = resolve(directory)
  const manifest = JSON.parse(readFileSync(join(root, '.vite', 'manifest.json'), 'utf8'))
  const sizes = new Map()

  function total(files) {
    let raw = 0
    let gzip = 0
    for (const file of files) {
      if (!sizes.has(file)) {
        const bytes = readFileSync(join(root, file))
        sizes.set(file, { raw: bytes.length, gzip: gzipSync(bytes).length })
      }
      raw += sizes.get(file).raw
      gzip += sizes.get(file).gzip
    }
    return { raw, gzip }
  }

  function initialEntries(route) {
    const pending = ['index.html', route]
    const seen = new Set()
    while (pending.length) {
      const id = pending.pop()
      if (seen.has(id)) continue
      seen.add(id)
      const chunk = manifest[id]
      assert.ok(chunk, `Manifest entry is missing for ${id}`)
      pending.push(...(chunk.imports ?? []))
    }
    return seen
  }

  function initialFiles(route) {
    return new Set([...initialEntries(route)].map(id => manifest[id].file).filter(file => file.endsWith('.js')))
  }

  return { manifest, initialEntries, initialFiles, total }
}

const candidate = loadBuild(dist)
const previous = baseline ? loadBuild(baseline) : null
const guide = candidate.manifest['src/components/UserGuide.jsx']
assert.ok(guide?.isDynamicEntry, 'UserGuide must emit a dynamic entry')
for (const route of ['src/pages/TemplateCenter.jsx', 'src/pages/Projects.jsx']) {
  const initial = [...candidate.initialEntries(route)].map(id => candidate.manifest[id])
  const templatePreview = initial.flatMap(chunk => chunk.dynamicImports ?? [])
    .map(id => candidate.manifest[id])
    .find(chunk => /^assets\/DocumentPreview-[^/]+\.js$/.test(chunk.file))
  assert.ok(templatePreview?.isDynamicEntry, `DocumentPreview must be loaded on demand from ${route}`)
  assert.ok(!initial.some(chunk => chunk.file === templatePreview.file),
    `DocumentPreview is in the initial dependency graph of ${route}`)
}
const editor = 'src/pages/Editor.jsx'
const editorInitial = candidate.initialFiles(editor)
for (const tool of ['HistoryDrawer', 'ExportModal', 'PrintModal', 'CopyModal', 'SavePersonalTemplateModal']) {
  const id = `src/components/${tool}.jsx`
  const chunk = candidate.manifest[id]
  assert.ok(chunk?.isDynamicEntry && candidate.manifest[editor]?.dynamicImports?.includes(id),
    `${tool} must be loaded on demand from the editor`)
  assert.ok(!editorInitial.has(chunk.file), `${tool} is in the initial dependency graph of the editor`)
}
const entryRoutes = candidate.manifest['index.html'].dynamicImports ?? []
const routes = Object.keys(candidate.manifest).filter(id => candidate.manifest[id].isDynamicEntry &&
  (id.startsWith('src/pages/') || entryRoutes.includes(id)))
for (const page of ['Login', 'Home', 'Editor']) {
  assert.ok(routes.some(id => candidate.manifest[id].name === page), `Expected a lazy route for ${page}`)
}

const rows = ['index.html', ...routes.sort()].map(route => {
  const initial = candidate.initialFiles(route)
  assert.ok(!initial.has(guide.file), `UserGuide is in the initial dependency graph of ${route}`)
  const { raw, gzip } = candidate.total(initial)
  const previousEntry = previous?.manifest[route] ? route : Object.keys(previous?.manifest ?? {})
    .find(id => previous.manifest[id].isDynamicEntry && previous.manifest[id].name === candidate.manifest[route].name)
  const old = previousEntry ? previous.total(previous.initialFiles(previousEntry)) : null
  return {
    route, 'raw B': raw, 'gzip B': gzip,
    ...(old ? { 'previous gzip B': old.gzip, 'gzip change B': gzip - old.gzip } : {}),
  }
})
console.table(rows)
const { raw, gzip } = candidate.total([guide.file])
console.log(`On-demand UserGuide: ${raw} raw B, ${gzip} gzip B`)
