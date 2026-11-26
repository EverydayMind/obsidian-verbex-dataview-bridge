import { mkdir, copyFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distDir = path.join(rootDir, 'dist')
await mkdir(distDir, { recursive: true })

// minify stays false on purpose: identifier-shortened bundles were measurably slower to start
// (antivirus scan of the plugin file), so this plugin ships readable identifiers.
await esbuild.build({
  entryPoints: [path.join(rootDir, 'src/main.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  external: ['obsidian', 'electron'],
  outfile: path.join(distDir, 'main.js'),
  minify: false,
  minifyIdentifiers: false,
  minifySyntax: false,
  minifyWhitespace: false,
  keepNames: false,
  sourcemap: false,
  logLevel: 'silent',
})
await copyFile(path.join(rootDir, 'manifest.json'), path.join(distDir, 'manifest.json'))
// Release assets (and the review bot's rebuild comparison) expect main.js at the repository root; it is git-ignored.
await copyFile(path.join(distDir, 'main.js'), path.join(rootDir, 'main.js'))
const size = (await stat(path.join(distDir, 'main.js'))).size
console.log(`Build succeeded: dist/main.js (${size} bytes, not minified)`)
