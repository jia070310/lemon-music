import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lemon-radio-probe-'))
process.env.CONFIG_PATH = tmpRoot
process.env.LEMON_RADIO_PROBE_IDLE_MS = '90000'
process.env.LEMON_RADIO_PROBE_INTERVAL_MS = '45000'
process.env.LEMON_RADIO_PROBE_BATCH = '2'

const {
  tickRadioProbeOnce,
  noteRadioUserActivity,
  isRadioProbeIdleOk,
  getRadioProbeStatus,
  getRadioBufferTarget,
  RADIO_BUFFER_TARGET,
  __resetRadioProbeForTest,
  __setRadioProbeIdleForTest,
} = await import('./radioStreamProbe.js')

test('用户刚活动时探测 tick 应跳过', async () => {
  __resetRadioProbeForTest()
  noteRadioUserActivity('test')
  assert.equal(isRadioProbeIdleOk(), false)
  const r = await tickRadioProbeOnce()
  assert.equal(r.skipped, true)
  assert.equal(r.reason, 'user-active')
  assert.equal(getRadioProbeStatus().lastSkipReason, 'user-active')
})

test('空闲达标后才允许继续（无待测台则 probed=0）', async () => {
  __resetRadioProbeForTest()
  __setRadioProbeIdleForTest(true)
  assert.equal(isRadioProbeIdleOk(), true)
  const r = await tickRadioProbeOnce()
  // 无索引时可能 probed=0，或因 warm/download 跳过；关键是不再因 user-active
  assert.notEqual(r.reason, 'user-active')
})

test('两屏缓冲目标：hot=48 / cn·fm=96', () => {
  assert.equal(getRadioBufferTarget('hot'), 48)
  assert.equal(getRadioBufferTarget('cn'), 96)
  assert.equal(getRadioBufferTarget('fm'), 96)
  assert.equal(RADIO_BUFFER_TARGET.hot, 48)
})
