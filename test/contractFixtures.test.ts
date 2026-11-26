import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import hostManifest from '../contracts/agentinterop/host-capabilities-v1/manifest.json'

/** Verbex owns host-capabilities-v1; this repository keeps byte-identical copies and compares them by hash. */
const hostRoot = path.resolve(__dirname, '../contracts/agentinterop/host-capabilities-v1')
const sorted = (keys: Iterable<string>) => [...keys].sort()

describe('host-capabilities-v1 contract copy', () => {
  it('matches the Verbex manifest (LF-normalized SHA-256) and lists every file', () => {
    for (const file of hostManifest.files) {
      const text = readFileSync(path.join(hostRoot, file.path), 'utf8').replace(/\r\n/g, '\n')
      expect({ path: file.path, sha256: createHash('sha256').update(text, 'utf8').digest('hex') }).toEqual({
        path: file.path,
        sha256: file.sha256,
      })
    }
    expect(sorted(hostManifest.files.map((f) => f.path))).toEqual(
      sorted(readdirSync(hostRoot).filter((name) => name !== 'manifest.json')),
    )
  })
  it('names the contract this plugin detects on the host advertisement', () => {
    expect(hostManifest.protocol).toBe('agentinterop')
    expect(hostManifest.contractVersion).toMatch(/^host-capabilities-v1-/)
  })
})
