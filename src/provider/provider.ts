import type { DataviewApiLike, DataviewStatus } from '../dql/dataviewTypes'
import { guardQuery, normalizeNotePath } from '../dql/guards'
import { scanNote } from '../dql/noteBlocks'
import { scanFrom, validFrom } from '../dql/fromScanner'
import { collectFields } from '../dql/fields'
import { wrongJsSources } from '../dql/jsSources'
import { offInSettings } from '../dql/offInSettings'
import { QueryOutcome, RESULT_TEXT_CHARS, boundedMessage, runDql } from '../dql/runQuery'
import { buildToolAvailability } from './availability'
import { resolveDataview } from './capabilities'
import { describeAgentAssets, readAgentAsset } from './agentSkills'
import { buildDescriptor } from './descriptor'
import {
  InvocationContext,
  JsonObject,
  MAX_EVIDENCE_PATHS,
  HOST_MAX_EVIDENCE_PATHS,
  META_ERROR,
  META_EVIDENCE_PATHS,
  TOOL_NAMES,
  ToolName,
  ToolResult,
} from './protocol'

export type BridgePorts = {
  /** True while a host advertising host-capabilities-v1 is loaded. Read on every call. */
  hostSupported(): boolean
  savedNoteHintSupported?(): boolean
  dataview(): DataviewStatus
  /** Obsidian UI language, for the people-facing reasons of toolAvailability(). */
  locale(): 'ko' | 'en'
  noteExists(path: string): boolean
  readNote(path: string): Promise<string>
}

export type BridgeRuntime = {
  provider: Record<string, unknown>
  /** Adds or removes the host-only members to match the host advertisement. Idempotent. */
  syncHostMembers(): boolean
  dispose(): void
}

/** Error codes. UNKNOWN_TOOL, INVALID_ARGUMENT, DISPOSED, CANCELLED and INTERNAL reuse the names of the other providers' lists. */
export const ERROR_CODES = [
  'UNKNOWN_TOOL',
  'INVALID_ARGUMENT',
  'DISPOSED',
  'CANCELLED',
  'INTERNAL',
  'HOST_UNSUPPORTED',
  'DATAVIEW_DISABLED',
  'DATAVIEW_API_UNAVAILABLE',
  'INDEX_NOT_READY',
  'QUERY_FAILED',
  'SOURCE_UNKNOWN',
  'SOURCE_LIMIT',
] as const

function errorResult(code: string, message: string, retryable = false): ToolResult {
  return { isError: true, content: [{ type: 'text', text: message }], _meta: { [META_ERROR]: { code, retryable } } }
}

function okResult(text: string, evidence: string[]): ToolResult {
  // Never drop a source silently: a result whose sources cannot all be reported is not returned.
  if (evidence.length > MAX_EVIDENCE_PATHS || evidence.length > HOST_MAX_EVIDENCE_PATHS)
    return errorResult('SOURCE_LIMIT', `This result reads more than ${MAX_EVIDENCE_PATHS} notes and was not returned.`)
  return { content: [{ type: 'text', text }], _meta: { [META_EVIDENCE_PATHS]: evidence } }
}

const fromOutcome = (outcome: QueryOutcome & { ok: false }): ToolResult =>
  errorResult(outcome.code, outcome.message, outcome.retryable)

function closedArgs(args: unknown, allowed: string[], required: string[]): JsonObject | string {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return 'Arguments must be an object.'
  const record = args as JsonObject
  for (const key of Object.keys(record)) if (!allowed.includes(key)) return `Unknown argument "${key}".`
  for (const key of required) if (record[key] === undefined) return `Missing argument "${key}".`
  return record
}

function checkNote(ports: BridgePorts, raw: unknown, label: string): { path: string } | { error: ToolResult } {
  const path = normalizeNotePath(raw)
  if (!path && typeof raw === 'string' && !/\.md$/i.test(raw.trim())) {
    const candidate = normalizeNotePath(`${raw.trim()}.md`)
    if (candidate && candidate.length <= 256 && !candidate.split('/').some(part => part.startsWith('.')) && ports.noteExists(candidate)) {
      const result = errorResult('INVALID_ARGUMENT', `${label} must be a Markdown note path. Existing path: ${JSON.stringify(candidate)}; call with ${label}: ${JSON.stringify(candidate)}.`)
      result._meta![META_EVIDENCE_PATHS] = [candidate]
      return { error: result }
    }
  }
  if (!path) return { error: errorResult('INVALID_ARGUMENT', `${label} must be the vault path of a Markdown (.md) note, for example "Projects/Plan.md".`) }
  if (!ports.noteExists(path)) return { error: errorResult('INVALID_ARGUMENT', `${label} "${path}" is not an existing Markdown note in the vault.`) }
  return { path }
}

/** Dataview must be on and indexed. The tool list never depends on this, so approvals do not change when it toggles. */
function readyApi(ports: BridgePorts, tool: ToolName): { api: DataviewApiLike } | { error: ToolResult } {
  const resolved = resolveDataview(ports.dataview(), tool)
  if (resolved.ok) return { api: resolved.api }
  if (resolved.problem === 'disabled')
    return { error: errorResult('DATAVIEW_DISABLED', 'Dataview is not enabled; turn it on in Settings → Community plugins.') }
  if (resolved.problem === 'api_missing')
    return {
      error: errorResult(
        'DATAVIEW_API_UNAVAILABLE',
        `The installed Dataview plugin${resolved.version ? ` (version ${resolved.version})` : ''} does not offer ${resolved.missing.join(', ')}. Update the Dataview plugin.`,
      ),
    }
  return { error: errorResult('INDEX_NOT_READY', 'The Dataview index is not ready yet. Try again in a few seconds.', true) }
}

async function toolQuery(ports: BridgePorts, args: unknown): Promise<ToolResult> {
  const record = closedArgs(args, ['query', 'origin'], ['query'])
  if (typeof record === 'string') return errorResult('INVALID_ARGUMENT', record)
  const guarded = guardQuery(record.query)
  if (!guarded.ok) return errorResult('INVALID_ARGUMENT', guarded.message)
  let origin: string | undefined
  if (record.origin !== undefined) {
    const checked = checkNote(ports, record.origin, 'origin')
    if ('error' in checked) return checked.error
    origin = checked.path
  }
  const ready = readyApi(ports, 'query')
  if ('error' in ready) return ready.error
  const outcome = await runDql(ready.api, guarded.dql, origin)
  const stillReady = readyApi(ports, 'query')
  if ('error' in stillReady) return stillReady.error
  return outcome.ok ? okResult(outcome.text, outcome.evidence) : fromOutcome(outcome)
}

function toolFields(ports: BridgePorts, args: unknown): ToolResult {
  const record = closedArgs(args, ['from', 'origin'], [])
  if (typeof record === 'string') return errorResult('INVALID_ARGUMENT', record)
  if (record.from !== undefined && (typeof record.from !== 'string' || record.from.length > 1000 || !validFrom(record.from))) {
    const scan = typeof record.from === 'string' ? scanFrom(`FROM ${record.from}`) : undefined
    const reason = scan?.kind === 'unsure' ? ` ${scan.reason.slice(0, 128)}.` : ''
    return errorResult('INVALID_ARGUMENT', `from must be a valid FROM source of at most 1000 characters.${reason} Supply the source alone, for example {"from":"#tag"}.`)
  }
  let origin: string | undefined
  if (record.origin !== undefined) {
    const checked = checkNote(ports, record.origin, 'origin')
    if ('error' in checked) return checked.error
    origin = checked.path
  }
  const ready = readyApi(ports, 'fields')
  if ('error' in ready) return ready.error
  const outcome = collectFields(ready.api, record.from ?? '', origin)
  return outcome.ok ? okResult(outcome.text, outcome.evidence) : fromOutcome(outcome)
}

const oneLine = (text: string, limit: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit)}...` : flat
}

async function toolRenderNoteBlocks(ports: BridgePorts, args: unknown): Promise<ToolResult> {
  const record = closedArgs(args, ['path'], ['path'])
  if (typeof record === 'string') return errorResult('INVALID_ARGUMENT', record)
  const checked = checkNote(ports, record.path, 'path')
  if ('error' in checked) return checked.error
  const path = checked.path
  const ready = readyApi(ports, 'render_note_blocks')
  if ('error' in ready) return ready.error
  let markdown: string
  try {
    markdown = await ports.readNote(path)
  } catch (error) {
    return errorResult('INTERNAL', `Could not read "${path}": ${boundedMessage(error)}`)
  }
  const afterRead = readyApi(ports, 'render_note_blocks')
  if ('error' in afterRead) return afterRead.error
  const scan = scanNote(markdown)
  const evidence = new Set<string>([path])
  const sections: string[] = []
  const count = scan.blocks.length
  const overhead = 320
  const perBlock = Math.max(300, Math.floor((RESULT_TEXT_CHARS - overhead * (count + 1)) / Math.max(1, count)))
  let stopped = 0
  let executed = 0
  let shown = 0
  let broken = 0
  for (let index = 0; index < count; index++) {
    const block = scan.blocks[index]
    const head = `### Block ${index + 1} (line ${block.line})\nQuery: ${oneLine(block.dql, 200)}`
    if (stopped) {
      stopped++
      continue
    }
    const guarded = guardQuery(block.dql)
    if (!guarded.ok) {
      sections.push(`${head}\nNot run: ${guarded.message}`)
      broken++
      continue
    }
    executed++
    const outcome = await runDql(afterRead.api, guarded.dql, path, perBlock)
    const stillReady = readyApi(ports, 'render_note_blocks')
    if ('error' in stillReady) return stillReady.error
    if (!outcome.ok) {
      sections.push(`${head}\nError (${outcome.code}): ${outcome.message}`)
      broken++
      continue
    }
    const merged = new Set([...evidence, ...outcome.evidence])
    if (merged.size > MAX_EVIDENCE_PATHS) {
      // This block would push the combined source set past the host limit: stop here and say so.
      sections.push(`${head}\nNot shown: adding this block would exceed the ${MAX_EVIDENCE_PATHS}-source-note limit.`)
      stopped = 1
      continue
    }
    for (const item of outcome.evidence) evidence.add(item)
    sections.push(`${head}\n${outcome.text}`)
    if (outcome.broken) broken++
    shown++
  }
  const lines = [`Note "${path}": ${count + scan.extraBlocks} dataview block${count + scan.extraBlocks === 1 ? '' : 's'} found${broken ? `, ${broken} with a problem` : ''}.`]
  if (scan.extraBlocks || stopped || executed !== count || shown !== executed) lines.push(`${executed} blocks executed; ${shown} results shown.`)
  if (stopped > 1)
    lines.push(`${stopped - 1} further block${stopped - 1 === 1 ? ' was' : 's were'} not run because the ${MAX_EVIDENCE_PATHS}-source-note limit was reached.`)
  if (scan.extraBlocks) lines.push(`${scan.extraBlocks} further dataview block${scan.extraBlocks === 1 ? '' : 's'} not run (limit 20 per call).`)
  if (!count) lines.push('No ```dataview blocks to run.')
  for (const item of scan.unrun)
    lines.push(
      item.kind === 'dataviewjs'
        ? [`Line ${item.line}: dataviewjs block not executed (DataviewJS/inline is never run).`, ...wrongJsSources(afterRead.api, item.code ?? '', path)].join(' ')
        : `Line ${item.line}: inline query ${item.excerpt} not executed (DataviewJS/inline is never run).`,
    )
  if (scan.extraUnrun) lines.push(`${scan.extraUnrun} more not-executed items are not listed.`)
  lines.push(...offInSettings(afterRead.api.settings, scan.unrun))
  const text = [lines.join('\n'), ...sections].join('\n\n')
  return okResult(text, [...evidence])
}

const HOST_MEMBERS = ['describeAssets', 'readAsset', 'toolAvailability']

export function createBridgeRuntime(ports: BridgePorts, version: string): BridgeRuntime {
  let disposed = false
  const provider: Record<string, unknown> = {
    protocol: 'agentinterop',
    protocolVersion: 1,
    async describe(): Promise<JsonObject> {
      if (disposed) throw new Error('Provider disposed')
      // Verbex may have loaded after this plugin: re-check at every describe().
      syncHostMembers()
      return JSON.parse(JSON.stringify(buildDescriptor(version, ports.hostSupported(), ports.savedNoteHintSupported?.() === true))) as JsonObject
    },
    async callTool(name: string, args: unknown, ctx?: InvocationContext): Promise<ToolResult> {
      if (disposed) return errorResult('DISPOSED', 'Verbex Dataview Bridge is shutting down.')
      if (!(TOOL_NAMES as readonly string[]).includes(name)) return errorResult('UNKNOWN_TOOL', `Unknown tool "${name}".`)
      if (ctx?.signal?.aborted) return errorResult('CANCELLED', 'The call was cancelled.')
      if (!ports.hostSupported())
        return errorResult('HOST_UNSUPPORTED', 'Verbex Dataview Bridge needs a newer Verbex.')
      try {
        const result =
          (name as ToolName) === 'query' ? await toolQuery(ports, args) : name === 'fields' ? toolFields(ports, args) : await toolRenderNoteBlocks(ports, args)
        return ctx?.signal?.aborted ? errorResult('CANCELLED', 'The call was cancelled.') : result
      } catch (error) {
        return errorResult('INTERNAL', `Unexpected error: ${boundedMessage(error)}`)
      }
    },
    async dispose(): Promise<void> {
      disposed = true
      for (const member of HOST_MEMBERS) Reflect.deleteProperty(provider, member)
    },
  }

  function syncHostMembers(): boolean {
    const supported = !disposed && ports.hostSupported()
    const present = Object.getOwnPropertyDescriptor(provider, 'describeAssets') !== undefined
    if (supported && !present) {
      // Own data properties, never getters: the host reads them without running provider code.
      Object.defineProperty(provider, 'describeAssets', {
        value: () => {
          if (disposed) throw new Error('Provider disposed')
          return describeAgentAssets()
        },
        enumerable: true,
        writable: true,
        configurable: true,
      })
      // host-capabilities-v1 section 8: hide-only availability, read live and never part of the approval digest.
      Object.defineProperty(provider, 'toolAvailability', {
        value: () => buildToolAvailability(() => ports.dataview(), () => ports.locale()),
        enumerable: true,
        writable: true,
        configurable: true,
      })
      Object.defineProperty(provider, 'readAsset', {
        value: (request: unknown) => {
          if (disposed) throw new Error('Provider disposed')
          return readAgentAsset(request)
        },
        enumerable: true,
        writable: true,
        configurable: true,
      })
    } else if (!supported && present) {
      for (const member of HOST_MEMBERS) Reflect.deleteProperty(provider, member)
    }
    return supported
  }

  syncHostMembers()
  return {
    provider,
    syncHostMembers,
    dispose() {
      disposed = true
      for (const member of HOST_MEMBERS) Reflect.deleteProperty(provider, member)
    },
  }
}
