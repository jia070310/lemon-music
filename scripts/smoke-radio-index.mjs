/**
 * 本地冒烟：Radio Browser 索引「远程拉取 → 入库 → 本地搜索」
 * 用法: node scripts/smoke-radio-index.mjs
 */
import path from 'path'
import { fileURLToPath } from 'url'
import { initDB } from '../server/db.js'
import {
  getRadioBrowserIndexStatus,
  searchRadioBrowserIndex,
  upsertRadioBrowserStations,
} from '../server/utils/radioBrowserIndex.js'
import {
  fetchRadioBrowserRemote,
  searchRadioBrowser,
} from '../server/utils/radioStore.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const configPath = path.join(__dirname, '..', 'config')

initDB(configPath)

console.log('1) remote fetch hot…')
const remote = await fetchRadioBrowserRemote({ limit: 20, offset: 0 })
console.log('   remote:', remote.length, remote[0]?.name || '')

console.log('2) upsert…')
const n = upsertRadioBrowserStations(remote)
console.log('   upserted:', n, 'status:', getRadioBrowserIndexStatus())

console.log('3) local search (empty = hot by votes)…')
const local = searchRadioBrowserIndex({ limit: 10 })
console.log('   local:', local.length, local.slice(0, 3).map((s) => s.name))

console.log('4) searchRadioBrowser (local-first)…')
const t0 = Date.now()
const viaApi = await searchRadioBrowser({ limit: 10 })
console.log('   result:', viaApi.length, `${Date.now() - t0}ms`, viaApi.slice(0, 2).map((s) => s.name))

if (remote[0]?.name) {
  const q = String(remote[0].name).slice(0, 4)
  console.log('5) keyword search:', JSON.stringify(q))
  const hit = await searchRadioBrowser({ q, limit: 8 })
  console.log('   hits:', hit.length, hit.slice(0, 3).map((s) => s.name))
}

console.log('OK')
