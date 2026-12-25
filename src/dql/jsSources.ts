import type { DataviewApiLike } from './dataviewTypes'

/** dv.pages("...") and dv.pagePaths("...") with one plain text as the argument. */
const CALL = /\bdv\s*\.\s*(pages|pagePaths)\s*\(\s*(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\$]|\\.)*)`)\s*\)/g
const COMMENT = /\/\*[\s\S]*?\*\/|^[ \t]*\/\/.*$/gm
const MAX_FACTS = 3
const MAX_SHOWN = 120

function isSource(api: DataviewApiLike, source: string, origin: string): boolean {
  try {
    api.pagePaths(source, origin)
    return true
  } catch {
    return false
  }
}

/**
 * The calls of a DataviewJS block that fail whatever the notes hold, because their text is no source Dataview can
 * read. They are found in the text of the block; the block itself is never run.
 */
export function wrongJsSources(api: DataviewApiLike, code: string, origin: string): string[] {
  const facts = new Set<string>()
  for (const [call, name, double, single, back] of code.replace(COMMENT, '').matchAll(CALL)) {
    const written = double ?? single ?? back ?? ''
    if (/\\[^"'`\\]/.test(written)) continue
    const source = written.replace(/\\(.)/g, '$1')
    if (!source.trim() || call.length > MAX_SHOWN || isSource(api, source, origin)) continue
    const folder = `"${source}"`
    const quote = source.includes("'") ? '`' : "'"
    const hint =
      !source.includes('"') && !source.includes('`') && isSource(api, folder, origin)
        ? `A folder needs quotes of its own inside the text: dv.${name}(${quote}${folder}${quote}).`
        : `A source is '"folder"', '#tag' or '[[note]]'.`
    facts.add(`In it ${call} fails, because the text is no valid source. ${hint}`)
    if (facts.size === MAX_FACTS) break
  }
  return [...facts]
}
