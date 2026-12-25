import { describe, expect, it } from 'vitest'
import { wrongJsSources } from '../src/dql/jsSources'
import { fakeApi } from './fakeDataview'

/** Reads a source as Dataview does: a folder in quotes, a tag or a link; anything else throws. */
function sources(folders: string[] = ['30 Policy']) {
  return fakeApi({ type: 'list', values: [], primaryMeaning: { type: 'path' } }, (query) => {
    if (query && !/^(?:"[^"]*"|#[^\s]+|\[\[[^\]]+\]\])(?: (?:or|and) (?:"[^"]*"|#[^\s]+))*$/i.test(query)) throw new Error('PARSING FAILED')
    return folders.map((folder) => `${folder}/a.md`)
  })
}
const wrong = (code: string) => wrongJsSources(sources(), code, 'Dash.md')

describe('wrongJsSources', () => {
  it('names a folder that has no quotes of its own', () => {
    expect(wrong('const rows = dv.pages("30 Policy")\n  .where((p) => p.type === "x");')).toEqual([
      `In it dv.pages("30 Policy") fails, because the text is no valid source. A folder needs quotes of its own inside the text: dv.pages('"30 Policy"').`,
    ])
    expect(wrong("dv.pagePaths( '30 Policy' )")[0]).toContain(`dv.pagePaths('"30 Policy"').`)
    expect(wrong("dv.pages(`It's`)")[0]).toContain('dv.pages(`"It\'s"`).')
  })

  it('says what a source is when quotes do not mend it', () => {
    expect(wrong(`dv.pages('"30 Policy')`)).toEqual([
      `In it dv.pages('"30 Policy') fails, because the text is no valid source. A source is '"folder"', '#tag' or '[[note]]'.`,
    ])
  })

  it.each([
    `dv.pages('"30 Policy"')`,
    'dv.pages("\\"30 Policy\\"")',
    'dv.pages("#policy")',
    'dv.pages(\'"A" or #b\')',
    'dv.pages("[[Mina]]")',
    'dv.pages()',
    'dv.pages("")',
    // Known only when the block runs.
    'dv.pages(folder)',
    'dv.pages(`${folder}`)',
    'dv.pages("a" + b)',
    'dv.pages("\\u0041")',
    // Not run at all.
    '// dv.pages("30 Policy")',
    '/* dv.pages("30 Policy") */',
    'const n = 1; // dv.pages("30 Policy")\r\nconst m = 2;',
    'adv.pages("30 Policy")',
  ])('says nothing about %s', (code) => {
    expect(wrong(code)).toEqual([])
  })

  it('reads on behind an address, which is no comment', () => {
    expect(wrong('const url = "https://example.com"; dv.pages("30 Policy")')).toHaveLength(1)
  })

  it('names a source that selects no note', () => {
    const empty = fakeApi({ type: 'list', values: [], primaryMeaning: { type: 'path' } }, () => [])
    expect(wrongJsSources(empty, `dv.pages('"30 Polcy"').length`, 'Dash.md')).toEqual([
      `In it dv.pages('"30 Polcy"') selects no note now. Check the name of the folder, tag or note.`,
    ])
  })

  it('names a call once and stops after three', () => {
    expect(wrong('dv.pages("a"); dv.pages("a")')).toHaveLength(1)
    expect(wrong('dv.pages("a"); dv.pages("b"); dv.pages("c"); dv.pages("d")')).toHaveLength(3)
  })
})
