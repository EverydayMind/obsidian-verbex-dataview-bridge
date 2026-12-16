import { expect, it } from 'vitest'
import { createBridgeRuntime } from '../src/provider/provider'
import { fakeApi, ports, texts, evidenceOf, errorOf, link } from './fakeDataview'

const list = { type: 'list', values: [link('A.md')], primaryMeaning: { type: 'path' } } as never
const invoke = (api: ReturnType<typeof fakeApi>, notes: Record<string, string> = {}) => {
  const runtime = createBridgeRuntime(ports({ api, notes }), '0.1.0')
  return runtime.provider.callTool as (name: string, args: unknown) => Promise<any>
}

it('reports field cuts and zero tasks while preserving selected sources', async () => {
  const api = fakeApi(list, ['A.md'])
  api.page = () => ({ file: { path: 'A.md', tasks: [] }, ...Object.fromEntries(Array.from({ length: 45 }, (_, i) => [`k${i}`, Array.from({ length: 10 }, (_, n) => `value${n}-${"x".repeat(70)}`)])) })
  const result = await invoke(api)('fields', {})
  expect(texts(result)).toContain('Showing 40 of 45 fields')
  expect(texts(result)).toContain('10 distinct values; first 8')
  expect(texts(result)).toContain('Text truncated')
  expect(texts(result)).not.toContain('Use TASK for tasks')
  expect(evidenceOf(result)).toEqual(['A.md'])
  expect(texts(result).length).toBeLessThanOrEqual(8000)
})

it('distinguishes omitted and invalid sources and provides only exact existing note paths', async () => {
  const api = fakeApi(list)
  const call = invoke(api, { 'Folder/Note.md': '', '.private/Note.md': '' })
  expect(texts(await call('fields', {}))).toContain('(whole vault)')
  expect(texts(await call('fields', { from: '' }))).toContain('FROM has no source')
  expect(texts(await call('fields', { from: 'FROM #tag' }))).toContain('unsupported')
  const missing = await call('query', { query: 'LIST', origin: 'Folder/Note' })
  expect(errorOf(missing)?.code).toBe('INVALID_ARGUMENT')
  expect(evidenceOf(missing)).toEqual(['Folder/Note.md'])
  expect(evidenceOf(await call('render_note_blocks', { path: '.private/Note' }))).toEqual([])
  const normal = await call('query', { query: 'LIST', origin: 'Folder/Note.md' })
  expect(evidenceOf(normal)).toEqual(['Folder/Note.md', 'A.md'])
  expect(texts(normal)).toContain('Dataview LIST result: 1 row')
})

it('reports safe failure kind and source without exception paths for grouped queries', async () => {
  const api = fakeApi({ type: 'list', values: [], primaryMeaning: { type: 'group' } } as never)
  api.pagePaths = () => { throw new TypeError('secret/private.md') }
  const call = invoke(api)
  const fields = await call('fields', { from: '#tag' })
  expect(texts(fields)).toContain('TypeError')
  expect(texts(fields)).not.toContain('secret/private.md')
  const grouped = await call('query', { query: 'LIST FROM #tag GROUP BY x' })
  expect(errorOf(grouped)?.code).toBe('SOURCE_UNKNOWN')
  expect(texts(grouped)).toContain('#tag')
  expect(texts(grouped)).toContain('TypeError')
  expect(texts(grouped)).not.toContain('secret/private.md')
})

it('counts discovered, executed and displayed blocks and continues after individual source refusal', async () => {
  const note = Array.from({ length: 21 }, (_, i) => `\`\`\`dataview\nLIST ${i}\n\`\`\``).join('\n')
  const api = fakeApi((q) => q === 'LIST 0' ? ({ type: 'list', values: [], primaryMeaning: { type: 'group' } } as never) : list, Array.from({ length: 151 }, (_, i) => `P/${i}.md`))
  const result = await invoke(api, { 'N.md': note })('render_note_blocks', { path: 'N.md' })
  expect(texts(result)).toContain('21 dataview blocks found')
  expect(texts(result)).toContain('20 blocks executed; 19 results shown')
  expect(texts(result)).toContain('Error (SOURCE_LIMIT)')
  expect(api.calls).toHaveLength(20)
  expect(evidenceOf(result)).toEqual(['N.md', 'A.md'])
})
