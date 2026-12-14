import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {
  assertPublicHttpUrl,
  createPinnedAgent,
  createPinnedLookup,
  getPinnedDnsInfo,
  isLikelyPublicHttpUrl,
  isPrivateOrLocalIp,
  parseIpv6Hextets,
  resolvePublicHttpUrl,
  safeNeedleGet,
  SafeHttpUrlError,
} from './safeHttpUrl.js'
import { createPlayProxyHandler } from '../routes/play.js'

test('isPrivateOrLocalIp table-driven IPv4 coverage', () => {
  const cases = [
    // Private / local / reserved -> true
    ['0.0.0.0', true],
    ['0.1.2.3', true],
    ['10.0.0.1', true],
    ['10.255.255.254', true],
    ['100.64.0.1', true],
    ['100.127.255.254', true],
    ['127.0.0.1', true],
    ['127.255.255.254', true],
    ['169.254.169.254', true],
    ['172.16.0.1', true],
    ['172.31.255.254', true],
    ['192.0.0.1', true],
    ['192.0.2.1', true],
    ['192.88.99.1', true],
    ['192.168.0.1', true],
    ['192.168.1.1', true],
    ['198.18.0.1', true],
    ['198.19.255.254', true],
    ['198.51.100.1', true],
    ['203.0.113.1', true],
    ['224.0.0.1', true],
    ['239.255.255.250', true],
    ['240.0.0.1', true],
    ['255.255.255.255', true],
    // Public -> false
    ['1.1.1.1', false],
    ['8.8.8.8', false],
    ['93.184.216.34', false],
    ['100.63.255.255', false],
    ['100.128.0.1', false],
    ['172.15.255.255', false],
    ['172.32.0.1', false],
    ['198.17.255.255', false],
    ['198.20.0.1', false],
    ['223.255.255.254', false],
  ]
  for (const [ip, expected] of cases) {
    assert.equal(isPrivateOrLocalIp(ip), expected, `IPv4 ${ip} expected ${expected}`)
  }
})

test('isPrivateOrLocalIp table-driven IPv6 coverage including hex IPv4-mapped and NAT64', () => {
  const cases = [
    // Unspecified & loopback
    ['::', true],
    ['0:0:0:0:0:0:0:0', true],
    ['::1', true],
    ['0:0:0:0:0:0:0:1', true],
    ['[::1]', true],
    // Deprecated IPv4-compatible ::/96
    ['::127.0.0.1', true],
    ['::7f00:1', true],
    ['::8.8.8.8', true],
    // IPv4-mapped dotted & hex forms
    ['::ffff:127.0.0.1', true],
    ['::ffff:7f00:1', true],
    ['::ffff:7f00:0001', true],
    ['0:0:0:0:0:ffff:7f00:1', true],
    ['::ffff:a00:1', true],
    ['::ffff:a9fe:a9fe', true],
    ['::ffff:c0a8:101', true],
    ['::ffff:ac10:1', true],
    ['::ffff:6440:1', true],
    ['::ffff:0:1', true],
    // IPv4-mapped public IPv4 -> false
    ['::ffff:8.8.8.8', false],
    ['::ffff:808:808', false],
    ['0:0:0:0:0:ffff:5db8:d822', false],
    // IPv4-translated RFC 2765
    ['::ffff:0:127.0.0.1', true],
    ['::ffff:0:7f00:1', true],
    // NAT64 well-known & local-use
    ['64:ff9b::127.0.0.1', true],
    ['64:ff9b::7f00:1', true],
    ['64:ff9b::808:808', true],
    ['0064:ff9b:0:0:0:0:7f00:1', true],
    ['64:ff9b:1::1', true],
    // Discard, Teredo, Benchmarking, ORCHID, Documentation, 6to4
    ['100::1', true],
    ['2001::1', true],
    ['2001:2::1', true],
    ['2001:10::1', true],
    ['2001:20::1', true],
    ['2001:db8::1', true],
    ['2002:7f00:1::1', true],
    ['2002:808:808::1', true],
    ['3fff::1', true],
    // ULA, Link-local, Site-local, Multicast, Zone index
    ['fc00::1', true],
    ['fd12:3456:789a::1', true],
    ['fe80::1', true],
    ['febf::1', true],
    ['fe80::1%eth0', true],
    ['fec0::1', true],
    ['ff00::1', true],
    ['ff02::1', true],
    // Public IPv6 -> false
    ['2001:4860:4860::8888', false],
    ['2606:4700:4700::1111', false],
    ['240e::1', false],
    ['2a00:1450:4001:828::200e', false],
  ]
  for (const [ip, expected] of cases) {
    assert.equal(isPrivateOrLocalIp(ip), expected, `IPv6 ${ip} expected ${expected}`)
  }
  assert.deepEqual(parseIpv6Hextets('::ffff:7f00:1'), [0, 0, 0, 0, 0, 0xffff, 0x7f00, 1])
})

test('isLikelyPublicHttpUrl rejects localhost, private, metadata, and IPv6 hex mapped literals', () => {
  assert.equal(isLikelyPublicHttpUrl('https://example.com/a'), true)
  assert.equal(isLikelyPublicHttpUrl('http://127.0.0.1/secret'), false)
  assert.equal(isLikelyPublicHttpUrl('http://192.168.0.1/x'), false)
  assert.equal(isLikelyPublicHttpUrl('http://localhost/x'), false)
  assert.equal(isLikelyPublicHttpUrl('http://metadata.google.internal/x'), false)
  assert.equal(isLikelyPublicHttpUrl('http://[::ffff:127.0.0.1]/admin'), false)
  assert.equal(isLikelyPublicHttpUrl('http://[::ffff:7f00:1]/admin'), false)
  assert.equal(isLikelyPublicHttpUrl('http://[::ffff:a9fe:a9fe]/latest/meta-data/'), false)
  assert.equal(isLikelyPublicHttpUrl('http://[64:ff9b::7f00:1]/'), false)
  assert.equal(isLikelyPublicHttpUrl('http://[2001:db8::1]/'), false)
  assert.equal(isLikelyPublicHttpUrl('file:///etc/passwd'), false)
  assert.equal(isLikelyPublicHttpUrl('https://user:pass@example.com/'), false)
})

test('assertPublicHttpUrl rejects private IPv4 and IPv6 mapped/reserved URL literals', async () => {
  const blocked = [
    'http://127.0.0.1/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::ffff:127.0.0.1]/admin',
    'http://[::ffff:7f00:1]/admin',
    'http://[::ffff:a00:1]/internal',
    'http://[::ffff:a9fe:a9fe]/latest/meta-data/',
    'http://[64:ff9b::7f00:1]/',
    'http://[100::1]/',
    'http://[2001:db8::1]/',
    'http://[ff02::1]/',
    'ftp://example.com/a',
  ]
  for (const raw of blocked) {
    await assert.rejects(
      () => assertPublicHttpUrl(raw),
      (e) => e instanceof SafeHttpUrlError,
      `Expected ${raw} to be rejected`,
    )
  }
})

test('assertPublicHttpUrl accepts normal public IPv4/IPv6 URL shapes and attaches pinned DNS', async () => {
  const u4 = await assertPublicHttpUrl('https://8.8.8.8/health')
  assert.equal(u4.hostname, '8.8.8.8')
  assert.equal(getPinnedDnsInfo(u4)?.address, '8.8.8.8')
  assert.equal(getPinnedDnsInfo(u4)?.family, 4)

  const u6 = await assertPublicHttpUrl('https://[2001:4860:4860::8888]/health')
  assert.equal(getPinnedDnsInfo(u6)?.address, '2001:4860:4860::8888')
  assert.equal(getPinnedDnsInfo(u6)?.family, 6)
})

test('resolvePublicHttpUrl & createPinnedLookup pin verified public IP and prevent DNS rebinding', async () => {
  let dnsCalls = 0
  const lookupFn = async () => {
    dnsCalls += 1
    if (dnsCalls === 1) {
      return [{ address: '93.184.216.34', family: 4 }]
    }
    // 模拟二次查询被 DNS Rebinding 劫持到内网
    return [{ address: '127.0.0.1', family: 4 }]
  }

  const resolved = await resolvePublicHttpUrl('https://rebind.example.test/audio.mp3', { lookupFn })
  assert.equal(dnsCalls, 1)
  assert.equal(resolved.address, '93.184.216.34')
  assert.equal(resolved.family, 4)

  const pinnedLookup = createPinnedLookup(resolved.url)
  // 单地址查询固定返回首次校验通过的公网 IP，不触发二次 DNS
  const single = await new Promise((resolve, reject) => {
    pinnedLookup('rebind.example.test', (err, addr, fam) => (err ? reject(err) : resolve({ addr, fam })))
  })
  assert.deepEqual(single, { addr: '93.184.216.34', fam: 4 })

  // Node 20+ autoSelectFamily ({ all: true }) 兼容返回数组
  const allRes = await new Promise((resolve, reject) => {
    pinnedLookup('rebind.example.test', { all: true }, (err, rows) => (err ? reject(err) : resolve(rows)))
  })
  assert.deepEqual(allRes, [{ address: '93.184.216.34', family: 4 }])
  assert.equal(dnsCalls, 1)

  // 主机名不匹配必须拒绝（防止 agent 被误复用到其他域名）
  await assert.rejects(
    () => new Promise((resolve, reject) => {
      pinnedLookup('other.example.test', (err, addr) => (err ? reject(err) : resolve(addr)))
    }),
    (e) => e instanceof SafeHttpUrlError,
  )

  // 若域名解析结果中混入私网/IPv4-mapped IPv6，必须直接拒绝
  await assert.rejects(
    () => resolvePublicHttpUrl('https://mixed.example.test/', {
      lookupFn: async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '::ffff:7f00:1', family: 6 },
      ],
    }),
    (e) => e instanceof SafeHttpUrlError,
  )
})

test('safeNeedleGet uses pinned lookup, preserves Host header, strips cross-origin auth, and blocks private redirect', async (t) => {
  const seenRequests = []
  const server = http.createServer((req, res) => {
    seenRequests.push({
      url: req.url,
      host: req.headers.host,
      auth: req.headers.authorization || '',
    })
    if (req.url === '/ok') {
      res.writeHead(200, { 'Content-Type': 'text/plain' })
      res.end('pinned-ok')
      return
    }
    if (req.url === '/redir-to-hop2') {
      res.writeHead(302, { Location: `http://hop2.invalid.test:${port}/ok` })
      res.end()
      return
    }
    if (req.url === '/redir-to-v6-loopback') {
      res.writeHead(302, { Location: 'http://[::ffff:7f00:1]/secret' })
      res.end()
      return
    }
    res.writeHead(404)
    res.end()
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const { port } = server.address()

  // 构造模拟已校验的 pinned URL：域名为不存在的 *.invalid.test，pinned IP 指向本机测试服务
  // 证明实际连接完全走 pinned lookup 而不查询真实 DNS，且保留原始 Host 头
  const makePinnedTestValidator = () => async (raw) => {
    const u = new URL(raw)
    if (!u.hostname.endsWith('.invalid.test')) {
      return assertPublicHttpUrl(raw)
    }
    Object.defineProperty(u, Symbol.for('lemon.safeHttpUrl.pinnedDns'), {
      value: {
        hostname: u.hostname,
        address: '127.0.0.1',
        family: 4,
        addresses: [{ address: '127.0.0.1', family: 4 }],
      },
      enumerable: false,
      configurable: true,
    })
    return u
  }

  // 1) 直连 + Host 头保真
  const r1 = await safeNeedleGet(
    `http://pinned.invalid.test:${port}/ok`,
    { headers: { Authorization: 'Bearer secret-token' } },
    { assertUrlFn: makePinnedTestValidator() },
  )
  assert.equal(r1.statusCode, 200)
  assert.equal(String(r1.body), 'pinned-ok')
  assert.equal(seenRequests[0].host, `pinned.invalid.test:${port}`)
  assert.equal(seenRequests[0].auth, 'Bearer secret-token')

  // 2) 跨 origin 跳转：每跳独立重新绑定 pinned DNS 且剥离 Authorization
  const r2 = await safeNeedleGet(
    `http://hop1.invalid.test:${port}/redir-to-hop2`,
    { headers: { Authorization: 'Bearer secret-token' } },
    { assertUrlFn: makePinnedTestValidator() },
  )
  assert.equal(r2.statusCode, 200)
  assert.equal(seenRequests[seenRequests.length - 1].host, `hop2.invalid.test:${port}`)
  assert.equal(seenRequests[seenRequests.length - 1].auth, '')

  // 3) 跳转到十六进制 IPv4-mapped IPv6 回环地址，第二跳必须被 assertPublicHttpUrl 立即阻断
  await assert.rejects(
    () => safeNeedleGet(
      `http://hop1.invalid.test:${port}/redir-to-v6-loopback`,
      {},
      { assertUrlFn: makePinnedTestValidator() },
    ),
    (e) => e instanceof SafeHttpUrlError,
  )
})

test('playProxyHandler passes pinned agent/lookup derived from validated URL to upstream stream', async () => {
  let capturedOpts = null
  const fakeAssertUrl = async (raw) => {
    const u = await resolvePublicHttpUrl(raw, {
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    })
    return u.url
  }

  const handler = createPlayProxyHandler({
    assertUrlFn: fakeAssertUrl,
    resolveRedirectsFn: async (startUrl, _headers, { assertUrlFn, onValidated }) => {
      const v = await assertUrlFn(startUrl)
      onValidated?.(v)
      return v.href
    },
    getStreamFn: (_targetUrl, opts) => {
      capturedOpts = opts
      return {
        on() {},
        pipe() {},
        request: { destroy() {}, abort() {} },
        resume() {},
      }
    },
  })

  const req = {
    query: { url: 'https://cdn.example.test/song.mp3', source: 'kw' },
    headers: {},
    on() {},
    destroyed: false,
  }
  const res = {
    headersSent: false,
    destroyed: false,
    writableEnded: false,
    on() {},
    status() { return this },
    json() { return this },
    setHeader() {},
  }

  await handler(req, res)
  assert.ok(capturedOpts?.agent, 'playProxyHandler should attach pinned agent')
  assert.equal(typeof capturedOpts?.lookup, 'function', 'playProxyHandler should attach pinned lookup')
  const resolved = await new Promise((resolve, reject) => {
    capturedOpts.lookup('cdn.example.test', (err, addr, fam) => (err ? reject(err) : resolve({ addr, fam })))
  })
  assert.deepEqual(resolved, { addr: '93.184.216.34', fam: 4 })
  assert.ok(createPinnedAgent(await fakeAssertUrl('https://cdn.example.test/a.mp3')))
})
