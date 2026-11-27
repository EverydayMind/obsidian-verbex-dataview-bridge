/** agentinterop v1 constants shared by the provider modules. No Obsidian imports. */

export const AGENT_CAPABILITY_PROVIDER = Symbol.for('dev.agentinterop.capability-provider')
export const HOST_ADVERTISEMENT = Symbol.for('dev.agentinterop.host')
export const PROVIDERS_CHANGED_EVENT = 'agentinterop:providers-changed'
export const HOST_CAPABILITIES_CONTRACT = 'host-capabilities-v1'

export const PLUGIN_ID = 'verbex-dataview-bridge'
export const DATAVIEW_PLUGIN_ID = 'dataview'
export const VERBEX_PLUGIN_ID = 'verbex'

export const META_EFFECT = 'dev.agentinterop/effect'
export const META_GROUP = 'dev.agentinterop/group'
export const META_KEYWORDS = 'dev.agentinterop/keywords'
export const META_MAX_RESULT_CHARS = 'dev.agentinterop/maxResultChars'
export const META_CODE_BLOCK_LANGUAGES = 'dev.agentinterop/codeBlockLanguages'
export const META_ERROR = 'dev.agentinterop/error'
export const META_EVIDENCE_PATHS = 'dev.agentinterop/evidencePaths'

/** The host rejects results with more evidence paths than this (resultReader.ts). */
export const HOST_MAX_EVIDENCE_PATHS = 256
export const MAX_EVIDENCE_PATHS = 150

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type JsonObject = { [key: string]: Json }

export type ToolResult = {
  content: Array<{ type: 'text'; text: string }>
  isError?: boolean
  _meta?: JsonObject
}

/** The part of the host invocation context this provider reads. */
export type InvocationContext = { signal?: AbortSignal }

export const TOOL_NAMES = ['query', 'render_note_blocks', 'fields'] as const
export type ToolName = (typeof TOOL_NAMES)[number]
