import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isSameSongIdentity,
  isSameSongForLibraryMatch,
  dedupeSameSongs,
  findSameSongIndex,
  mergeSameSongSnapshots,
  songDupKey,
  normalizeSongTitle,
  normalizeSongArtist,
} from './sameSong.js'

test('same song across platforms merges', () => {
  const mg = { key: 'mg:1', name: '晴天', singer: '周杰伦', duration: 269, picUrl: '' }
  const wy = { key: 'wy:2', name: '晴天', singer: '周杰伦', duration: 270, picUrl: 'http://c' }
  assert.equal(isSameSongIdentity(mg, wy), true)
  assert.equal(findSameSongIndex([mg], wy), 0)
  const m = mergeSameSongSnapshots(mg, { ...wy, playedAt: 2 })
  assert.equal(m.key, 'wy:2')
  assert.equal(m.picUrl, 'http://c')
})

test('live version does not merge with original (identity)', () => {
  const a = { key: 'mg:1', name: '晴天', singer: '周杰伦', duration: 269 }
  const b = { key: 'wy:2', name: '晴天 (Live)', singer: '周杰伦', duration: 270 }
  assert.equal(isSameSongIdentity(a, b), false)
})

test('live groups with original for library cleanup dup key', () => {
  assert.equal(
    songDupKey('晴天', '周杰伦'),
    songDupKey('晴天 (Live)', '周杰伦'),
  )
})

test('traditional/simplified chinese matches', () => {
  const a = { name: '17歲', singer: '劉德華', duration: 240 }
  const b = { name: '17岁', singer: '刘德华', duration: 241 }
  assert.equal(isSameSongIdentity(a, b), true)
  assert.equal(normalizeSongArtist('劉德華'), normalizeSongArtist('刘德华'))
  assert.equal(normalizeSongTitle('17歲'), normalizeSongTitle('17岁'))
  assert.equal(songDupKey('17歲', '劉德華'), songDupKey('17岁', '刘德华'))
})

test('trailing noise (英)[Duet] still same song', () => {
  const a = { name: 'In Your Eyes', singer: '刘德华', duration: 200 }
  const b = { name: 'In Your Eyes(英)[Duet with someone]', singer: '刘德华', duration: 201 }
  assert.equal(isSameSongIdentity(a, b), true)
  assert.equal(songDupKey(a.name, a.singer), songDupKey(b.name, b.singer))
})

test('same title different artist is not duplicate', () => {
  const a = { name: 'In Your Eyes', singer: '刘德华', duration: 200 }
  const b = { name: 'In your eyes', singer: 'Alexander Pierce', duration: 200 }
  assert.equal(isSameSongIdentity(a, b), false)
  assert.notEqual(songDupKey(a.name, a.singer), songDupKey(b.name, b.singer))
})

test('spacing and case in mixed title', () => {
  const a = { name: 'JENNY我不会', singer: '刘德华', duration: 200 }
  const b = { name: 'Jenny 我不會', singer: '刘德华', duration: 200 }
  assert.equal(isSameSongIdentity(a, b), true)
})

test('library match ignores duration', () => {
  const a = { name: 'ABCDE', singer: '劉德華', duration: 100 }
  const b = { name: 'ABCDE', singer: '刘德华', duration: 999 }
  assert.equal(isSameSongForLibraryMatch(a, b), true)
})

test('dedupeSameSongs collapses list', () => {
  const list = [
    { key: 'mg:1', name: '晴天', singer: '周杰伦', duration: 269 },
    { key: 'wy:2', name: '晴天', singer: '周杰伦', duration: 270, picUrl: 'x' },
    { key: 'kw:3', name: '七里香', singer: '周杰伦', duration: 300 },
  ]
  const out = dedupeSameSongs(list)
  assert.equal(out.length, 2)
  assert.equal(out[0].picUrl, 'x')
})
