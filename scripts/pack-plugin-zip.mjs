#!/usr/bin/env node
/**
 * Pack plugin-packs/<id>/ into plugin-packs/<id>.zip with POSIX (/) entry paths.
 * Do NOT use Windows Compress-Archive — it writes backslash paths that break Linux tar.
 *
 * Usage:
 *   node scripts/pack-plugin-zip.mjs community.online-sources
 *   node scripts/pack-plugin-zip.mjs lemon.podcast lemon.radio
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const packsRoot = path.join(root, 'plugin-packs')
const ids = process.argv.slice(2).filter(Boolean)
if (!ids.length) {
  console.error('Usage: node scripts/pack-plugin-zip.mjs <plugin-dir-name> [...]')
  process.exit(1)
}

const py = `
import os, sys, zipfile
src, out = sys.argv[1], sys.argv[2]
if os.path.exists(out):
    os.remove(out)
with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as z:
    for root, dirs, files in os.walk(src):
        dirs[:] = [d for d in dirs if d not in (".git", "node_modules")]
        for name in files:
            full = os.path.join(root, name)
            rel = os.path.relpath(full, src).replace("\\\\", "/").replace(chr(92), "/")
            z.write(full, rel)
print(out, os.path.getsize(out))
`

for (const id of ids) {
  const dir = path.join(packsRoot, id)
  if (!fs.existsSync(path.join(dir, 'lemon-plugin.json'))) {
    console.error(`skip ${id}: missing lemon-plugin.json`)
    continue
  }
  const zipPath = path.join(packsRoot, `${id}.zip`)
  const r = spawnSync('python', ['-c', py, dir, zipPath], { encoding: 'utf8' })
  if (r.status !== 0) {
    const r2 = spawnSync('python3', ['-c', py, dir, zipPath], { encoding: 'utf8' })
    if (r2.status !== 0) {
      console.error(r.stderr || r2.stderr || `pack failed: ${id}`)
      process.exit(1)
    }
    console.log(`wrote ${path.relative(root, zipPath)} (${(r2.stdout || '').trim()})`)
  } else {
    console.log(`wrote ${path.relative(root, zipPath)} (${(r.stdout || '').trim()})`)
  }
}
