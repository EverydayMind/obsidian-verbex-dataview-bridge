// Builds twice and fails when main.js differs (the review bot rebuilds main.js and compares it with the release asset).
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const hashes = []
for (let run = 0; run < 2; run += 1) {
  const result = spawnSync(process.execPath, ['scripts/build.mjs'], { stdio: 'ignore' })
  if (result.status !== 0) throw new Error('Build failed')
  hashes.push(createHash('sha256').update(readFileSync('main.js')).digest('hex'))
}
console.log(`build 1: ${hashes[0]}\nbuild 2: ${hashes[1]}`)
if (hashes[0] !== hashes[1]) throw new Error('main.js is not reproducible')
console.log('Reproducible build check passed.')
