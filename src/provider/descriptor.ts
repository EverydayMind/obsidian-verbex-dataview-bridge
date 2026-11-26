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
  'A GROUP BY query counts as reading every note its FROM selects (refused above 256 notes or when FROM cannot be determined). ' +
  'Results are cut at 256 source notes. Values read through links from other notes (for example author.name) are not traced.'

function tool(name: string, description: string, inputSchema: JsonObject, hostAdvertises: boolean): JsonObject {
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
    },
  }
}

export function buildTools(hostAdvertises: boolean): JsonObject[] {
  return [
    tool(
      'query',
      `Runs one Dataview DQL query (TABLE, LIST, TASK or CALENDAR) over the vault index and returns the result as Markdown. ` +
        `query is the bare DQL text (at most ${MAX_QUERY_CHARS} characters, no code fence). origin is the vault path of a Markdown note that this refers to. ${READ_ONLY_NOTE}`,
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
      `Finds the dataview code blocks of one Markdown note (at most 20) and runs each as DQL with that note as this. ` +
        `Returns each block's start line, its DQL and its result or error. dataviewjs blocks and inline queries are listed as not executed. ${READ_ONLY_NOTE}`,
      {
        type: 'object',
        additionalProperties: false,
        properties: { path: { type: 'string', minLength: 1, maxLength: 1024, description: 'Vault path of the Markdown note.' } },
        required: ['path'],
      },
      hostAdvertises,
    ),
  ]
}

/** describe(): with no host advertisement the provider is present but offers no tools and no new _meta keys. */
export function buildDescriptor(version: string, hostAdvertises: boolean): JsonObject {
  return {
    provider: {
      id: PLUGIN_ID,
      name: 'Verbex Dataview Bridge',
      version,
      description: 'Read-only Dataview (DQL) queries for the Verbex AI agent, with the source note of every row.',
    },
    tools: hostAdvertises ? buildTools(true) : [],
  }
}
