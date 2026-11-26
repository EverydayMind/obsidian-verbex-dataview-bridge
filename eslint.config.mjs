// Lint rules the Obsidian community review applies (eslint-plugin-obsidianmd).
// The review bot lints without @types/node: LINT_NO_NODE_TYPES=1 (npm run lint:no-node-types)
// points the type-aware parser at tsconfig.lint.json, which sets "types": [].
import { defineConfig } from 'eslint/config'
import obsidianmd from 'eslint-plugin-obsidianmd'

const noNodeTypes = process.env.LINT_NO_NODE_TYPES === '1'

export default defineConfig([
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'main.js',
      '*.mjs',
      '*.js',
      'scripts/**',
      'contracts/**',
      'test/**',
      'src/provider/agent-assets.generated.json',
      'vitest.config.ts',
    ],
  },
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: noNodeTypes
        ? { projectService: false, project: './tsconfig.lint.json', tsconfigRootDir: import.meta.dirname }
        : { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
])
