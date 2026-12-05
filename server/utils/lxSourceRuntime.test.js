import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {
  createLxDocumentShim,
  prependLxCompatShim,
  looksLikeLxSourceScript,
  mimicNative,
  installNativeToStringMask,
  installCleanErrorStack,
} from './lxSourceRuntime.js'

test('mimicNative + installNativeToStringMask spoofs Function.prototype.toString.call', () => {
  const ctx = { setTimeout: mimicNative(function setTimeout() {}, 'setTimeout') }
  vm.createContext(ctx)
  installNativeToStringMask(vm.runInContext('Function', ctx))
  const out = vm.runInContext(
    'Function.prototype.toString.call(setTimeout)',
    ctx,
  )
  assert.match(out, /\[native code\]/)
  const own = vm.runInContext(
    '(function ownFn(){ return 1 }).toString()',
    ctx,
  )
  assert.match(own, /return 1/)
  assert.doesNotMatch(own, /\[native code\]/)
})

test('installCleanErrorStack drops node:vm frames', () => {
  const ctx = {}
  vm.createContext(ctx)
  installCleanErrorStack(vm.runInContext('Error', ctx))
  const stack = vm.runInContext('String(new Error("x").stack)', ctx)
  assert.match(stack, /Error: x/)
  assert.doesNotMatch(stack, /node:vm/)
  assert.doesNotMatch(stack, /evalmachine/)
})

test('createLxDocumentShim exposes script innerText for obfuscated LX sources', () => {
  const raw = '/* @name demo */\nglobalThis.lx.send("inited", {})'
  const doc = createLxDocumentShim(raw)
  const list = doc.getElementsByTagName('script')
  assert.equal(list.length, 1)
  assert.equal(list[0].innerText, raw)
  assert.equal(doc.currentScript.innerText, raw)
})

test('prependLxCompatShim is idempotent and guards redefine', () => {
  const raw = 'const { EVENT_NAMES } = globalThis.lx'
  const once = prependLxCompatShim(raw)
  assert.match(once, /getElementsByTagName/)
  assert.match(once, /currentScriptInfo\.rawScript/)
  assert.match(once, /getElementsByTagName\|\|Object\.defineProperty/)
  assert.equal(prependLxCompatShim(once), once)
})

test('looksLikeLxSourceScript detects LX vs MusicFree', () => {
  assert.equal(looksLikeLxSourceScript('const { EVENT_NAMES, send } = globalThis.lx'), true)
  assert.equal(
    looksLikeLxSourceScript('module.exports = { platform: "kw", getMediaSource() {} }'),
    false,
  )
})
