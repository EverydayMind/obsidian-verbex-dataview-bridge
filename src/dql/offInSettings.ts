import type { DataviewSettingsLike } from './dataviewTypes'
import type { UnrunItem } from './noteBlocks'

const at = (items: UnrunItem[]) => `line${items.length === 1 ? '' : 's'} ${[...new Set(items.map((item) => item.line))].join(', ')}`

/**
 * What the note itself shows for the items that are not run here, where Dataview's settings keep them from running too.
 * Its JavaScript settings are off unless the user turned them on.
 */
export function offInSettings(settings: DataviewSettingsLike | undefined, items: UnrunItem[]): string[] {
  const facts: string[] = []
  const blocks = items.filter((item) => item.kind === 'dataviewjs')
  const inlineJs = items.filter((item) => item.kind === 'inline' && item.excerpt.startsWith('`$='))
  const inline = items.filter((item) => item.kind === 'inline' && !item.excerpt.startsWith('`$='))
  const jsOff = settings?.enableDataviewJs === false
  if (blocks.length && jsOff)
    facts.push(
      `JavaScript queries are off in Dataview's settings, so at ${at(blocks)} the note shows "Dataview JS queries are disabled" and no result. Two ways: write it as a \`\`\`dataview block, which needs no setting (in it this.<property> is a property of this note), or tell the user to turn on "Enable JavaScript queries" in Dataview's settings.`,
    )
  if (inlineJs.length && (jsOff || settings?.enableInlineDataviewJs === false))
    facts.push(`Inline JavaScript queries are off in Dataview's settings, so at ${at(inlineJs)} the note shows "(disabled; enable in settings)". An inline query without $ (\`= this.<property>\`) needs no such setting.`)
  if (inline.length && settings?.enableInlineDataview === false)
    facts.push(`Inline queries are off in Dataview's settings, so at ${at(inline)} the note shows the text of the query.`)
  return facts
}
