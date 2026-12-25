import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lemon-radio-warm-'))
process.env.CONFIG_PATH = tmpRoot
process.env.LEMON_RADIO_WARM_INTERVAL_MS = '30000'
process.env.LEMON_RADIO_WARM_MAX_COOL_MS = String(6 * 60 * 60 * 1000)

const {
  tickOnce,
  getRadioBrowserWarmStatus,
  __resetRadioBrowserWarmForTest,
  __setRadioBrowserFetchForTest,
  __clearCoolKeepStreakForTest,
} = await import('./radioBrowserWarm.js')

test('连续失败进入冷却，冷却期内不再打外网', async () => {
  __resetRadioBrowserWarmForTest()
  let fetches = 0
  __setRadioBrowserFetchForTest(async () => {
    fetches += 1
    throw new Error('socket hang up')
  })

  const first = await tickOnce()
  assert.equal(first.ok, false)
  assert.ok(first.coolUntil > Date.now())
  assert.equal(first.failStreak, 1)
  assert.equal(fetches, 1)

  const skipped = await tickOnce()
  assert.equal(skipped.skipped, true)
  assert.equal(skipped.reason, 'cooling')
  assert.equal(fetches, 1, '冷却期内不得再次 fetch')
})

test('failStreak 递增时冷却时间按指数拉长', async () => {
  __resetRadioBrowserWarmForTest()
  __setRadioBrowserFetchForTest(async () => {
    throw new Error('socket hang up')
  })

  const remainders = []
  for (let i = 0; i < 4; i++) {
    __clearCoolKeepStreakForTest()
    await tickOnce()
    const st = getRadioBrowserWarmStatus()
    assert.equal(st.failStreak, i + 1)
    remainders.push(st.coolUntil - Date.now())
  }
  // 2^streak * 30s：约 60s, 120s, 240s, 480s（允许时钟误差）
  assert.ok(remainders[0] >= 45_000 && remainders[0] < 90_000, `streak1=${remainders[0]}`)
  assert.ok(remainders[1] >= 90_000 && remainders[1] < 180_000, `streak2=${remainders[1]}`)
  assert.ok(remainders[2] >= 180_000 && remainders[2] < 360_000, `streak3=${remainders[2]}`)
  assert.ok(remainders[3] >= 360_000 && remainders[3] < 720_000, `streak4=${remainders[3]}`)
})

test('成功后清除冷却与 streak', async () => {
  __resetRadioBrowserWarmForTest()
  __setRadioBrowserFetchForTest(async () => {
    throw new Error('socket hang up')
  })
  await tickOnce()
  assert.equal(getRadioBrowserWarmStatus().cooling, true)

  __clearCoolKeepStreakForTest()
  // 空列表即可走成功路径，避免依赖电台索引 DB 形态
  __setRadioBrowserFetchForTest(async () => [])
  const ok = await tickOnce()
  assert.equal(ok.ok, true)
  const st = getRadioBrowserWarmStatus()
  assert.equal(st.failStreak, 0)
  assert.equal(st.cooling, false)
})
