import {
  JsonObject,
  META_CODE_BLOCK_LANGUAGES,
  META_EFFECT,
  META_GROUP,
  META_KEYWORDS,
  META_MAX_RESULT_CHARS,
  PLUGIN_ID,
} from './protocol'
import { MAX_QUERY_CHARS } from '../dql/guards'

/** Per-tool result ceiling (host maximum is 40,000). The query text itself is bounded lower, in runQuery.ts. */
export const TOOL_MAX_RESULT_CHARS = 24_000
export const KEYWORDS = ['dataview', 'dql', '데이터뷰']
export const CODE_BLOCK_LANGUAGES = ['dataview']

const READ_ONLY_NOTE =
  'Read-only: nothing is changed. DQL only; DataviewJS and inline JS are never executed. ' +
  'Every row is reported with its source note, and Verbex refuses the whole result if any source note is AI-private. ' +
  'A TABLE or LIST with GROUP BY counts as reading every note its FROM selects (refused above 150 notes or when FROM cannot be determined). ' +
  'Results are cut at 150 source notes. Values read through links from other notes (for example author.name) are not traced.'

function tool(name: string, description: string, inputSchema: JsonObject, hostAdvertises: boolean, savedNoteHintSupported = false): JsonObject {
  return {
    name,
    description,
    inputSchema,
    _meta: {
      [META_EFFECT]: 'read',
      [META_GROUP]: 'core',
      [META_KEYWORDS]: [...KEYWORDS],
      [META_MAX_RESULT_CHARS]: TOOL_MAX_RESULT_CHARS,
      // New host-capabilities-v1 key; only emitted when the host advertises the contract.
      ...(hostAdvertises ? { [META_CODE_BLOCK_LANGUAGES]: [...CODE_BLOCK_LANGUAGES] } : {}),
      ...(hostAdvertises && savedNoteHintSupported && name === 'render_note_blocks' ? { 'dev.agentinterop/savedNoteTriggers': ['```dataview'] } : {}),
    },
  }
}

export function buildTools(hostAdvertises: boolean, savedNoteHintSupported = false): JsonObject[] {
  return [
    tool('fields', `Lists the fields of the notes FROM selects (frontmatter and inline fields): how many notes have each field, the value type (text, number, date, link, list) and the most common values, plus task fields such as due. Call it before writing a query when field names or values are not certain. from is a FROM source such as "Projects" or #tag (omit for the whole vault); origin is the note used as this. ${READ_ONLY_NOTE}`, {
      type: 'object', additionalProperties: false,
      properties: { from: { type: 'string', maxLength: 1000, description: 'FROM source expression.' }, origin: { type: 'string', maxLength: 1024, description: 'Vault path of an existing Markdown note.' } },
    }, hostAdvertises),
    tool(
      'query',
      `Runs one Dataview DQL query (TABLE, LIST, TASK or CALENDAR) over the vault index and returns the result as Markdown. ` +
        `query is the bare DQL text (at most ${MAX_QUERY_CHARS} characters, no code fence). origin is the vault path of a Markdown note that this refers to. ${READ_ONLY_NOTE} Dataview has no count(): after GROUP BY use length(rows). If field names or values are unknown, call fields first.`,
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          query: { type: 'string', minLength: 1, maxLength: MAX_QUERY_CHARS, description: 'DQL query text, for example: TABLE status FROM "Projects" WHERE status != "done"' },
          origin: { type: 'string', maxLength: 1024, description: 'Vault path of an existing .md note used as this (optional).' },
        },
        required: ['query'],
      },
      hostAdvertises,
    ),
    tool(
      'render_note_blocks',
      `Use this to see what a note's dataview blocks show right now (reading the note file shows only the query text). Finds the dataview code blocks of one Markdown note (at most 20) and runs each as DQL with that note as this. ` +
        `Returns each block's start line, its DQL and its result or error. dataviewjs blocks and inline queries are listed as not executed. ${READ_ONLY_NOTE}`,
      {
        type: 'object',
        additionalProperties: false,
        properties: { path: { type: 'string', minLength: 1, maxLength: 1024, description: 'Vault path of the Markdown note.' } },
        required: ['path'],
      },
      hostAdvertises,
      savedNoteHintSupported,
    ),
  ]
}

/** describe(): with no host advertisement the provider is present but offers no tools and no new _meta keys. */
export function buildDescriptor(version: string, hostAdvertises: boolean, savedNoteHintSupported = false): JsonObject {
  return {
    provider: {
      id: PLUGIN_ID,
      name: 'Verbex Dataview Bridge',
      version,
      description: 'Read-only Dataview (DQL) queries for the Verbex AI agent, with the source note of every row.',
    },
    tools: hostAdvertises ? buildTools(true, savedNoteHintSupported) : [],
  }
}
