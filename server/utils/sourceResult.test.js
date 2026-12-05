import test from 'node:test'
import assert from 'node:assert/strict'
import { assertMusicUrl, isPlaceholderMusicUrl, extractMusicUrl } from './sourceResult.js'

test('extractMusicUrl accepts http(s) strings', () => {
  assert.equal(extractMusicUrl('https://a.example/x.mp3'), 'https://a.example/x.mp3')
})

test('isPlaceholderMusicUrl detects ikun gitcode decoy', () => {
  const decoy = 'https://cdn-img.gitcode.com/db/ee/d36b953eeef28a05c5086233ca7dbf7af1bfdf9bbbf1d9cc69789f79d619c9bd.mp3?response-content-type=audio/mpeg'
  assert.equal(isPlaceholderMusicUrl(decoy), true)
  assert.equal(isPlaceholderMusicUrl('https://music.example.com/real.mp3'), false)
})

test('assertMusicUrl rejects placeholder decoy', () => {
  const decoy = 'https://cdn-img.gitcode.com/db/ee/abc.mp3?response-content-type=audio/mpeg'
  assert.throws(() => assertMusicUrl(decoy), /占位链接|密钥/)
})
