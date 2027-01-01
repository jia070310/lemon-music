import test from 'node:test'
import assert from 'node:assert/strict'
import dns from 'node:dns'
import net from 'node:net'
import {
  resolvePublicHttpUrl,
  createPinnedLookup,
  createPinnedAgent,
} from './safeHttpUrl.js'
import { orderIpv4First, applyOutboundNetDefaults } from './outboundNet.js'

test('orderIpv4First 稳定地把 IPv4 排到 IPv6 前面，且不丢地址', () => {
  const input = [
    { address: '2001:4860:4860::8888', family: 6 },
    { address: '2001:4860:4860::8844', family: 6 },
    { address: '93.184.216.34', family: 4 },
    { address: '1.1.1.1', family: 4 },
  ]
  const out = orderIpv4First(input)
  assert.deepEqual(out.map((r) => r.address), [
    '93.184.216.34',
    '1.1.1.1',
    '2001:4860:4860::8888',
    '2001:4860:4860::8844',
  ])
  // 单一协议族保持原样
  const v6Only = [{ address: '2001:4860:4860::8888', family: 6 }]
  assert.equal(orderIpv4First(v6Only), v6Only)
})

test('双栈域名解析后优先绑定 IPv4，并保留 IPv6 作为回退地址', async () => {
  const lookupFn = async () => [
    { address: '2001:4860:4860::8888', family: 6 },
    { address: '93.184.216.34', family: 4 },
  ]
  const resolved = await resolvePublicHttpUrl('https://dual.example.test/a.mp3', { lookupFn })
  assert.equal(resolved.address, '93.184.216.34')
  assert.equal(resolved.family, 4)
  assert.deepEqual(resolved.addresses.map((r) => r.family), [4, 6])
  assert.deepEqual(resolved.addresses.map((r) => r.address), [
    '93.184.216.34',
    '2001:4860:4860::8888',
  ])

  const pinnedLookup = createPinnedLookup(resolved.url)
  const single = await new Promise((resolve, reject) => {
    pinnedLookup('dual.example.test', (err, addr, fam) => (err ? reject(err) : resolve({ addr, fam })))
  })
  assert.deepEqual(single, { addr: '93.184.216.34', fam: 4 })

  const all = await new Promise((resolve, reject) => {
    pinnedLookup('dual.example.test', { all: true }, (err, rows) => (err ? reject(err) : resolve(rows)))
  })
  assert.deepEqual(all, [
    { address: '93.184.216.34', family: 4 },
    { address: '2001:4860:4860::8888', family: 6 },
  ])

  const agent = createPinnedAgent(resolved.url)
  assert.equal(agent?.options?.autoSelectFamily, true)
})

test('只有 IPv6 的域名仍然绑定 IPv6，不被 IPv4 优先策略破坏', async () => {
  const lookupFn = async () => [{ address: '2001:4860:4860::8888', family: 6 }]
  const resolved = await resolvePublicHttpUrl('https://v6only.example.test/a.mp3', { lookupFn })
  assert.equal(resolved.address, '2001:4860:4860::8888')
  assert.equal(resolved.family, 6)
})

test('applyOutboundNetDefaults 设置 DNS 为 ipv4first 并开启 Happy Eyeballs', () => {
  const prevOrder = dns.getDefaultResultOrder()
  const prevAsf = net.getDefaultAutoSelectFamily()
  try {
    const summary = applyOutboundNetDefaults()
    assert.equal(summary.ipv4First, true)
    assert.equal(dns.getDefaultResultOrder(), 'ipv4first')
    assert.equal(net.getDefaultAutoSelectFamily(), true)
    assert.equal(summary.autoSelectFamily, true)
  } finally {
    dns.setDefaultResultOrder(prevOrder)
    net.setDefaultAutoSelectFamily(prevAsf)
  }
})
