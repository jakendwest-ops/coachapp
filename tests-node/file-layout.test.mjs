// The app is plain scripts that share one global scope, loaded one after another, so what each file may do while it LOADS depends on the files before it.
// Written 2026-12-28, when the three biggest files were split (docs/superpowers/plans/2026-12-28-split-the-biggest-files.md).
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { loadApp } from './load-app.mjs'
import appSource from '../scripts/lib/app-source.cjs'

describe('half-loaded: the page is usable between two script files', () => {
  test('nothing the browser can fire between two files breaks (a phone unlocked, a signal back, a tap)', () => {
    const errors = []
    let fired = 0
    loadApp({
      afterEach: (file, listeners, ctx) => {
        for (const state of ['hidden', 'visible']) {
          ctx.document.visibilityState = state
          for (const { type, fn } of listeners) {
            fired++
            try { fn({ type, target: { closest: () => null, matches: () => false }, preventDefault () {}, stopPropagation () {} }) } catch (e) { errors.push(`after ${file}: ${type} (${state}): ${e.message}`) }
          }
        }
      }
    })
    assert.ok(fired > 20, `only ${fired} listeners were tried; the harness is not catching them`)
    assert.deepEqual([...new Set(errors)], [])
  })
})

describe('the app starts only when every file is there', () => {
  // What starts it: the sign-in listener, and opening a form or the kept copy straight from the page load.
  const START = [/^\s*db\.auth\.onAuthStateChange\(/m, /^\s+try \{ showInviteForm\(\) \}/m, /^\s+if \(navigator\.onLine === false\) _openWithoutAccount\(\)/m]
  test('the start-up code is in app-boot.js, which index.html loads last', () => {
    const files = appSource.files()
    assert.equal(files.at(-1), 'js/app-boot.js')
    for (const re of START) assert.deepEqual(files.filter(f => re.test(appSource.read(f))), ['js/app-boot.js'], String(re))
  })
})

describe('the source helper the other tests rely on', () => {
  test('it finds the one file a function lives in, and refuses to guess', () => {
    assert.equal(appSource.fileOf('saveRunnerSession'), 'js/app-runner-finish.js')
    assert.equal(appSource.fileOf('SOUND_LOG_KEY'), 'js/app-runner-timers.js')
    assert.throws(() => appSource.fileOf('saveRunnerSessio'), /declared in no file/)
    assert.throws(() => appSource.fileOf('noSuchThing'), /declared in no file/)
  })
  test('sourceOf joins the files in page order and holds what was asked for', () => {
    const src = appSource.sourceOf('saveRunnerSession', '_unlockAudio')
    assert.ok(src.indexOf('function _unlockAudio(') !== -1 && src.indexOf('function _unlockAudio(') < src.indexOf('async function saveRunnerSession('))
  })
})

describe('an error report says which version of EVERY file it came from', () => {
  // The database refuses more than 120 characters, and the app cuts it there: with names on all of them, the last files would be lost without a word.
  test('every loaded file is in it, within 120 characters, with room for each to reach version 999', () => {
    const files = appSource.files()
    const build = v => {
      const ctx = loadApp()
      ctx.document.querySelectorAll = () => files.map((f, i) => ({ getAttribute: () => `${f}?v=${v(i)}` }))
      return vm.runInContext('_reportBuildId()', ctx)
    }
    const real = build(i => i + 1)
    assert.deepEqual(real.match(/\d+/g).map(Number), files.map((f, i) => i + 1), real)
    assert.match(real, /^core1 /)
    const full = build(() => 999)
    assert.equal(full.match(/999/g).length, files.length, full)
    assert.ok(full.length <= 120, `${full.length} characters`)
  })
})
