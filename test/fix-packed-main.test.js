import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolveAsarPath } from '../scripts/fix-packed-main.mjs'

function context(electronPlatformName, appOutDir, productFilename = '小钥写作工作流') {
  return { appOutDir, electronPlatformName, packager: { appInfo: { productFilename } } }
}

test('resolveAsarPath 在 macOS 取 .app bundle 里的 Resources/app.asar', () => {
  assert.equal(
    resolveAsarPath(context('darwin', 'release/mac')),
    join('release/mac', '小钥写作工作流.app', 'Contents', 'Resources', 'app.asar'),
  )
})

test('resolveAsarPath 在 Windows / Linux 取 appOutDir/resources/app.asar', () => {
  assert.equal(
    resolveAsarPath(context('win32', 'release/win-unpacked')),
    join('release/win-unpacked', 'resources', 'app.asar'),
  )
  assert.equal(
    resolveAsarPath(context('linux', 'release/linux-unpacked')),
    join('release/linux-unpacked', 'resources', 'app.asar'),
  )
})
