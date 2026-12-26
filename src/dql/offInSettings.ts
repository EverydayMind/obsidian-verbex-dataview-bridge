import type { DataviewSettingsLike } from './dataviewTypes'
import type { UnrunItem } from './noteBlocks'

const usual = (value: unknown, text: string) => value === undefined || value === text
const at = (items: UnrunItem[]) => `line${items.length === 1 ? '' : 's'} ${[...new Set(items.map((item) => item.line))].join(', ')}`

/**
 * What the note itself shows for the items that are not run here, where Dataview's settings keep them from running too.
 * Its JavaScript settings are off unless the user turned them on. Where the user has a keyword or prefix of their own,
 * the items found by the usual one are none of Dataview's, and nothing is said about them.
 */
export function offInSettings(settings: DataviewSettingsLike | undefined, items: UnrunItem[]): string[] {
  const facts: string[] = []
  const found = (kind: UnrunItem['kind'], js: boolean, known: boolean) =>
    known ? items.filter((item) => item.kind === kind && item.excerpt.startsWith('`$=') === js) : []
  const blocks = found('dataviewjs', false, usual(settings?.dataviewJsKeyword, 'dataviewjs'))
  const inlineJs = found('inline', true, usual(settings?.inlineJsQueryPrefix, '$='))
  const inline = found('inline', false, usual(settings?.inlineQueryPrefix, '='))
  const jsOff = settings?.enableDataviewJs === false
  const inlineOff = settings?.enableInlineDataview === false
  if (blocks.length && jsOff)
    facts.push(
      `JavaScript queries are off in Dataview's settings, so at ${at(blocks)} the note shows "Dataview JS queries are disabled" and no result. Two ways: write it as a \`\`\`dataview block, which needs no setting (in it this.<property> is a property of this note), or tell the user to turn on "Enable JavaScript queries" in Dataview's settings.`,
    )
  if (inlineJs.length && (jsOff || settings?.enableInlineDataviewJs === false))
    facts.push(`Inline JavaScript queries are off in Dataview's settings, so at ${at(inlineJs)} the note shows no result.${inlineOff ? '' : ' An inline query without $ (`= this.<property>`) needs no such setting.'}`)
  if (inline.length && inlineOff)
    facts.push(`Inline queries are off in Dataview's settings, so at ${at(inline)} the note shows no result.`)
  return facts
}
