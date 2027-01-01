/**
 * 出站网络默认策略：优先 IPv4，保留 IPv6 回退。
 *
 * 背景：部分家庭宽带的 IPv6 属于「有地址、有默认路由，但出口实际不通」的半残状态。
 * 系统解析器按 RFC 6724 往往把 AAAA 排在 A 前面，而本应用的受控出站请求会把
 * 解析结果绑定（pin）为地址直连（见 safeHttpUrl），首选 IPv6 时请求只能等到超时，
 * 还会占住限流并发槽，表现就是「用一会儿就卡」。
 *
 * 两层兜底：
 * 1. 绑定连接时把地址列表按 IPv4 优先排序（orderIpv4First）；
 * 2. 进程级默认：DNS 结果 IPv4 优先 + 开启 Happy Eyeballs 多地址回退，
 *    让 axios / fetch / needle 等未走 pinned 的请求同样先试 IPv4、失败再试 IPv6。
 */
import dns from 'node:dns'
import net from 'node:net'

/** 稳定的 IPv4 优先排序：同一协议族内保持原顺序；只有一种协议族时原样返回 */
export function orderIpv4First(records) {
  if (!Array.isArray(records) || records.length < 2) return records
  const v4 = []
  const v6 = []
  for (const row of records) {
    const fam = Number(row?.family) || net.isIP(String(row?.address || ''))
    if (fam === 4) v4.push(row)
    else v6.push(row)
  }
  if (!v4.length || !v6.length) return records
  return [...v4, ...v6]
}

/**
 * 应用进程级出站网络默认值（幂等），返回生效结果便于启动日志记录。
 * @returns {{ ipv4First: boolean, autoSelectFamily: boolean|null, attemptTimeoutMs: number|null }}
 */
export function applyOutboundNetDefaults() {
  const summary = { ipv4First: false, autoSelectFamily: null, attemptTimeoutMs: null }
  try {
    if (typeof dns.setDefaultResultOrder === 'function') {
      dns.setDefaultResultOrder('ipv4first')
      summary.ipv4First = typeof dns.getDefaultResultOrder === 'function'
        ? dns.getDefaultResultOrder() === 'ipv4first'
        : true
    }
  } catch {}
  try {
    if (typeof net.setDefaultAutoSelectFamily === 'function') {
      net.setDefaultAutoSelectFamily(true)
      summary.autoSelectFamily = typeof net.getDefaultAutoSelectFamily === 'function'
        ? Boolean(net.getDefaultAutoSelectFamily())
        : true
    }
    if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === 'function') {
      net.setDefaultAutoSelectFamilyAttemptTimeout(250)
      summary.attemptTimeoutMs = typeof net.getDefaultAutoSelectFamilyAttemptTimeout === 'function'
        ? Number(net.getDefaultAutoSelectFamilyAttemptTimeout()) || 250
        : 250
    }
  } catch {}
  return summary
}
