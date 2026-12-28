// The app's own code, for tests and checks that read it as text.
//
// Ask for the code by what it does, not by file name: a test that reads "js/app-runner.js" and looks for something that must NOT be there keeps passing
// when the code it guards moves to another file. (Written 2026-12-28, when the three biggest files were split.)
//
//   files()            every module index.html loads, in that order
//   read(file)         one of them, without a BOM and with plain line endings
//   all()              all of them, joined in that order
//   fileOf(name)       the one file that declares this function (or const / let) at the top level; throws if there is not exactly one
//   sourceOf(...names) the files that declare these, joined in page order
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..', '..')
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')

function files () {
  const found = [...read('index.html').matchAll(/<script\s+src="(js\/[A-Za-z0-9._-]+\.js)\?v=\d+"/g)].map(m => m[1])
  if (!found.length) throw new Error('app-source: index.html loads no js/ files')
  return found
}

const all = () => files().map(read).join('\n')

function fileOf (name) {
  const declares = new RegExp(`^(?:(?:async )?function\\*? |(?:const|let|var) )${name.replace(/\$/g, '\\$')}\\b`, 'm')
  const found = files().filter(f => declares.test(read(f)))
  if (found.length !== 1) throw new Error(`app-source: ${name} is declared in ${found.length ? found.join(' and ') : 'no file'}`)
  return found[0]
}

function sourceOf (...names) {
  const wanted = new Set(names.map(fileOf))
  return files().filter(f => wanted.has(f)).map(read).join('\n')
}

module.exports = { ROOT, files, read, all, fileOf, sourceOf }
