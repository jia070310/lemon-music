import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lemon-mix-index-'))
process.env.CONFIG_PATH = tmpRoot

const {
  readOrKickLibraryMixIndex,
  getLibraryMixIndex,
  shanghaiMixDateKey,
} = await import('./libraryMixIndex.js')
const { getAppCacheSubdir } = await import('./appPaths.js')

test('mix-index miss 立刻 ready:false 并标记 building', () => {
  const dateKey = shanghaiMixDateKey()
  const out = readOrKickLibraryMixIndex('user-mix-miss-test', { force: false })
  assert.equal(out.ready, false)
  assert.equal(out.dateKey, dateKey)
  assert.equal(out.building, true)
  assert.equal(getLibraryMixIndex('user-mix-miss-test'), null)
})

test('磁盘当日索引可被 get/readOrKick 命中', () => {
  const uid = 'user-mix-disk-hit'
  const dateKey = shanghaiMixDateKey()
  const key = `${uid}:${dateKey}`
  const hash = crypto.createHash('sha1').update(key).digest('hex')
  const dir = path.join(getAppCacheSubdir('library-mix'), hash.slice(0, 2))
  fs.mkdirSync(dir, { recursive: true })
  const payload = {
    ready: true,
    userId: uid,
    dateKey,
    tracks: [{ filePath: '/tmp/a.flac', title: 'A', artist: 'B' }],
    network: { platforms: [], platformsSig: '', hot: null, car: null, night: null, at: Date.now() },
    builtAt: Date.now(),
    source: 'device-index',
  }
  fs.writeFileSync(path.join(dir, `${hash}.json`), JSON.stringify(payload))

  const hit = getLibraryMixIndex(uid)
  assert.ok(hit?.ready)
  assert.equal(hit.tracks.length, 1)
  const read = readOrKickLibraryMixIndex(uid)
  assert.equal(read.ready, true)
  assert.equal(read.building, false)
  assert.equal(read.tracks[0].title, 'A')
})
