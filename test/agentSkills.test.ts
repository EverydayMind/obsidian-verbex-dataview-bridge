import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import generated from '../src/provider/agent-assets.generated.json'
import pluginManifest from '../manifest.json'
import config from '../agent-skills/config.json'
import { agentSkillNames, describeAgentAssets, readAgentAsset } from '../src/provider/agentSkills'
import { createBridgeRuntime } from '../src/provider/provider'
import { ports } from './fakeDataview'

const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const root = path.resolve(__dirname, '../agent-skills')

function sources(): Record<string, Buffer> {
  const result: Record<string, Buffer> = {}
  for (const id of readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    for (const loc of readdirSync(path.join(root, id.name), { withFileTypes: true }).filter((e) => e.isDirectory())) {
      result[`${id.name}/${loc.name}`] = readFileSync(path.join(root, id.name, loc.name, 'SKILL.md'))
    }
  }
  return result
}

describe('generated agent assets', () => {
  it('are fresh against agent-skills sources (the Verbex generator `check` is the authority)', () => {
    const files = sources()
    expect(config).toEqual({ pluginId: 'verbex-dataview-bridge', out: 'src/provider/agent-assets.generated.json' })
    expect(generated.generator).toBe('verbex-plugin-skills@1')
    expect(generated.pluginId).toBe(pluginManifest.id)
    expect(Object.keys(files).sort()).toEqual(['obsidian-dataview/en', 'obsidian-dataview/ko'])
    expect(Object.keys(generated.sources).sort()).toEqual(Object.keys(files).sort())
    for (const [key, data] of Object.entries(files)) {
      expect(data.includes(13), key).toBe(false)
      expect((generated.sources as Record<string, string>)[key], key).toBe(sha(data))
      const match = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?/.exec(data.toString('utf8'))
      expect(match, key).not.toBeNull()
      const body = data.toString('utf8').slice(match![0].length)
      expect((generated.bodies as Record<string, string>)[key], key).toBe(body)
      const [id, locale] = key.split('/')
      const entry = generated.assets.skills.find((s) => s.id === id && s.locale === locale)
      expect(entry?.bodySha256, key).toBe(sha(body))
      expect(entry!.bodyTokens, key).toBeLessThanOrEqual(4000)
    }
  })
  it('point at this plugin and drop the retired Verbex-internal syntax', () => {
    for (const skill of generated.assets.skills) {
      const fm = skill.frontmatter as Record<string, unknown>
      expect(fm['preferred-tools']).toEqual([
        'plg__verbex-dataview-bridge__fields',
        'plg__verbex-dataview-bridge__query',
        'plg__verbex-dataview-bridge__render_note_blocks',
      ])
      expect(fm['required-plugins']).toEqual(['verbex-dataview-bridge', 'dataview'])
      expect(fm.tools).toBeUndefined()
      if (skill.locale === 'en') expect(JSON.stringify(fm)).not.toMatch(/[ㄱ-힣]/)
    }
    for (const body of Object.values(generated.bodies)) {
      expect(body).not.toMatch(/dataview_results|dataview_query|render_dataview|@dataview|\{\{/)
      expect(body).toMatch(/150/)
      expect(body).not.toMatch(/256/)
      expect(body).toMatch(/WITHOUT ID/)
      expect(body).toMatch(/GROUP BY/)
    }
  })
  it('describeAssets returns independent copies and readAsset accepts only exact requests', () => {
    const first = describeAgentAssets()
    expect(first).toEqual(generated.assets)
    first.skills.length = 0
    expect(describeAgentAssets().skills).toHaveLength(2)
    expect(readAgentAsset({ kind: 'skill', id: 'obsidian-dataview', locale: 'en' })).toEqual({ body: (generated.bodies as Record<string, string>)['obsidian-dataview/en'] })
    for (const bad of [
      { kind: 'skill', id: 'nope', locale: 'ko' },
      { kind: 'skill', id: 'obsidian-dataview', locale: 'fr' },
      { kind: 'tool', id: 'obsidian-dataview', locale: 'en' },
      { kind: 'skill', id: 'obsidian-dataview', locale: 'en', extra: 1 },
      { kind: 'skill', id: '__proto__', locale: 'en' },
      null,
      'x',
      [],
    ])
      expect(() => readAgentAsset(bad), JSON.stringify(bad)).toThrow()
    expect(agentSkillNames('en')).toEqual(['Obsidian Dataview Guide'])
  })
  it('the provider exposes them only through the advertised host members', () => {
    const runtime = createBridgeRuntime(ports({ host: true }), '0.1.0')
    const p = runtime.provider as { describeAssets(): unknown; readAsset(request: unknown): unknown }
    expect(p.describeAssets()).toEqual(generated.assets)
    expect(p.readAsset({ kind: 'skill', id: 'obsidian-dataview', locale: 'ko' })).toEqual({ body: (generated.bodies as Record<string, string>)['obsidian-dataview/ko'] })
    const absent = createBridgeRuntime(ports({ host: false }), '0.1.0')
    expect('describeAssets' in absent.provider).toBe(false)
  })
})
