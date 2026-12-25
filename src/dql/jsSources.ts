import type { DataviewApiLike } from './dataviewTypes'

/** dv.pages("...") and dv.pagePaths("...") with one plain text as the argument. */
const CALL = /\bdv\s*\.\s*(pages|pagePaths)\s*\(\s*(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\$]|\\.)*)`)\s*\)/g
/** Texts are matched too, so that the // of an address in one of them is no comment. */
const TEXT_OR_COMMENT = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g
const MAX_FACTS = 3
const MAX_SHOWN = 120

/** How many notes a source selects now; undefined for a text that is no source. */
function notesOf(api: DataviewApiLike, source: string, origin: string): number | undefined {
  try {
    return Array.from(api.pagePaths(source, origin)).length
  } catch {
    return undefined
  }
}

/**
 * The calls of a DataviewJS block that cannot give a note: their text is no source Dataview can read, or it selects
 * nothing. They are found in the text of the block; the block itself is never run.
 */
export function wrongJsSources(api: DataviewApiLike, code: string, origin: string): string[] {
  const facts = new Set<string>()
  for (const [call, name, double, single, back] of code.replace(TEXT_OR_COMMENT, (part) => (part.startsWith('/') ? ' ' : part)).matchAll(CALL)) {
    const written = double ?? single ?? back ?? ''
    if (/\\[^"'`\\]/.test(written)) continue
    const source = written.replace(/\\(.)/g, '$1')
    if (!source.trim() || call.length > MAX_SHOWN) continue
    const count = notesOf(api, source, origin)
    if (count === 0) facts.add(`In it ${call} selects no note now. Check the name of the folder, tag or note.`)
    if (count !== undefined) continue
    const folder = `"${source}"`
    const quote = source.includes("'") ? '`' : "'"
    const hint =
      !source.includes('"') && !source.includes('`') && notesOf(api, folder, origin) !== undefined
        ? `A folder needs quotes of its own inside the text: dv.${name}(${quote}${folder}${quote}).`
        : `A source is '"folder"', '#tag' or '[[note]]'.`
    facts.add(`In it ${call} fails, because the text is no valid source. ${hint}`)
  }
  return [...facts].slice(0, MAX_FACTS)
}
