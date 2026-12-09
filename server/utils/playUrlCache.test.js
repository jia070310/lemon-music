import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildPlayUrlCacheKey,
  setCachedPlayUrl,
  getCachedPlayUrl,
  getCachedPlayUrlEntry,
  clearCachedPlayUrl,
  clearCachedPlayUrlsBySource,
  getOrFetchPlayUrl,
  getOrFetchPlayUrlEntry,
  trimPlayUrlCache,
} from './playUrlCache.js'

test('buildPlayUrlCacheKey composes source/song/quality', () => {
  assert.equal(buildPlayUrlCacheKey('kg', 'abc', '128k'), 'kg:abc:128k')
  assert.equal(buildPlayUrlCacheKey('', '', ''), '::128k')
})

test('set and get cached play url (legacy signature compatible)', () => {
  trimPlayUrlCache(0)
  const key = buildPlayUrlCacheKey('kg', 'song-1', '128k')
  setCachedPlayUrl(key, '/api/play/proxy?url=test')
  assert.equal(getCachedPlayUrl(key), '/api/play/proxy?url=test')
  const entry = getCachedPlayUrlEntry(key)
  assert.equal(entry.url, '/api/play/proxy?url=test')
  assert.equal(entry.sourceId, '')
  assert.equal(entry.sourceInfo, null)
})

test('setCachedPlayUrl stores sanitized sourceInfo and clearCachedPlayUrlsBySource targets only matching source/platform', () => {
  trimPlayUrlCache(0)
  const k1 = buildPlayUrlCacheKey('tx', 's1', '320k')
  const k2 = buildPlayUrlCacheKey('wy', 's2', '320k')
  const k3 = buildPlayUrlCacheKey('tx', 's3', '320k')
  setCachedPlayUrl(k1, '/api/play/proxy?url=u1', {
    sourceId: 'src_a',
    platform: 'tx',
    sourceInfo: {
      id: 'src_a',
      name: '音源A',
      switched: false,
      fromId: null,
      fromName: null,
      token: 'should-be-stripped',
      cookie: 'should-be-stripped',
    },
  })
  setCachedPlayUrl(k2, '/api/play/proxy?url=u2', {
    sourceId: 'src_a',
    platform: 'wy',
    sourceInfo: { id: 'src_a', name: '音源A' },
  })
  setCachedPlayUrl(k3, '/api/play/proxy?url=u3', {
    sourceId: 'src_b',
    platform: 'tx',
    sourceInfo: { id: 'src_b', name: '音源B' },
  })

  const e1 = getCachedPlayUrlEntry(k1)
  assert.equal(e1.sourceId, 'src_a')
  assert.equal(e1.platform, 'tx')
  assert.deepEqual(e1.sourceInfo, {
    id: 'src_a',
    name: '音源A',
    switched: false,
    fromId: null,
    fromName: null,
  })
  assert.equal('token' in e1.sourceInfo, false)
  assert.equal('cookie' in e1.sourceInfo, false)

  // 只清理 src_a 在 tx 平台的缓存，不影响 src_a 的 wy 和 src_b 的 tx
  assert.equal(clearCachedPlayUrlsBySource('src_a', 'tx'), 1)
  assert.equal(getCachedPlayUrl(k1), '')
  assert.equal(getCachedPlayUrl(k2), '/api/play/proxy?url=u2')
  assert.equal(getCachedPlayUrl(k3), '/api/play/proxy?url=u3')

  // 不传 platform 时清理该源全部平台，但仍不影响 src_b
  assert.equal(clearCachedPlayUrlsBySource('src_a'), 1)
  assert.equal(getCachedPlayUrl(k2), '')
  assert.equal(getCachedPlayUrl(k3), '/api/play/proxy?url=u3')
})

test('getOrFetchPlayUrlEntry coalesces concurrent fetches with sourceInfo and supports bypassCache', async () => {
  trimPlayUrlCache(0)
  const key = buildPlayUrlCacheKey('tx', 'coalesce-1', 'flac')
  let calls = 0
  const fetcher = async () => {
    calls += 1
    await new Promise((r) => setTimeout(r, 15))
    return {
      url: '/api/play/proxy?url=fresh-1',
      sourceId: 'src_1',
      platform: 'tx',
      sourceInfo: { id: 'src_1', name: '音源1', switched: false, fromId: null, fromName: null },
    }
  }
  const [r1, r2] = await Promise.all([
    getOrFetchPlayUrlEntry(key, fetcher),
    getOrFetchPlayUrlEntry(key, fetcher),
  ])
  assert.equal(calls, 1)
  assert.equal(r1.url, '/api/play/proxy?url=fresh-1')
  assert.equal(r2.url, '/api/play/proxy?url=fresh-1')
  assert.equal(r1.sourceInfo?.id, 'src_1')
  assert.equal(r2.sourceInfo?.id, 'src_1')

  // 再次读取命中缓存，返回 cached: true 且保留 sourceInfo
  const hit = await getOrFetchPlayUrlEntry(key, fetcher)
  assert.equal(calls, 1)
  assert.equal(hit.cached, true)
  assert.equal(hit.sourceInfo?.id, 'src_1')

  // 向后兼容 getOrFetchPlayUrl 返回字符串
  assert.equal(await getOrFetchPlayUrl(key, fetcher), '/api/play/proxy?url=fresh-1')

  // bypassCache 绕过旧缓存并更新为新音源条目
  const bypassed = await getOrFetchPlayUrlEntry(key, async () => ({
    url: '/api/play/proxy?url=fresh-2',
    sourceId: 'src_2',
    platform: 'tx',
    sourceInfo: { id: 'src_2', name: '音源2', switched: true, fromId: 'src_1', fromName: '音源1' },
  }), { bypassCache: true })
  assert.equal(bypassed.cached, false)
  assert.equal(bypassed.sourceId, 'src_2')
  assert.equal(getCachedPlayUrlEntry(key)?.sourceId, 'src_2')
})

test('clearCachedPlayUrl makes the next resolve refetch', () => {
  const key = buildPlayUrlCacheKey('kg', 'song-2', '128k')
  setCachedPlayUrl(key, '/api/play/proxy?url=dead-link')
  clearCachedPlayUrl(key)
  assert.equal(getCachedPlayUrl(key), '')
  assert.equal(getCachedPlayUrl('kg:song-2:128k'), '')
})

test('expired entry is evicted on read', () => {
  const key = buildPlayUrlCacheKey('kg', 'song-3', '128k')
  setCachedPlayUrl(key, '/old', -1)
  assert.equal(getCachedPlayUrl(key), '')
  assert.equal(getCachedPlayUrlEntry(key), null)
})
