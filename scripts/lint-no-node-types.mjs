// Runs the same lint as `npm run lint`, but with @types/node unavailable (as in the Obsidian review bot).
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const eslintBin = join(process.cwd(), 'node_modules', 'eslint', 'bin', 'eslint.js')
const result = spawnSync(process.execPath, [eslintBin, 'src'], {
  stdio: 'inherit',
  env: { ...process.env, LINT_NO_NODE_TYPES: '1' },
})
process.exitCode = result.status ?? 1
