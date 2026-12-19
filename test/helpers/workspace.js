// 测试用临时工作区工厂：统一 mkdtemp 临时目录的创建与回收。
// 每个测试文件进程首次创建工作区时注册一个顶层 after 钩子，
// 文件内全部测试结束后统一 rm，杜绝临时目录泄漏。
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after } from 'node:test'
import { updateSettings } from '../../src/settings.js'
import { Store } from '../../src/store.js'

const roots = new Set()
let cleanupRegistered = false

function registerCleanup(root) {
  roots.add(root)
  if (cleanupRegistered) return
  cleanupRegistered = true
  after(() => {
    for (const dir of roots) {
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch {
        // 个别目录可能被子进程占用，忽略失败不影响测试结果。
      }
    }
    roots.clear()
  })
}

/** 建一个测试用临时根目录，文件测试结束后自动删除。 */
export function createTestRoot() {
  const root = mkdtempSync(join(tmpdir(), 'ws-test-'))
  registerCleanup(root)
  return root
}

/** 显式删除工厂创建的根目录（自动清理之外提前回收用）。 */
export function disposeTestRoot(root) {
  roots.delete(root)
  rmSync(root, { recursive: true, force: true })
}

/**
 * 建一个带 Store 的工作区。选项：
 * - articles: 预置稿件数组（逐个 push 进 store.articles）
 * - setCurrentId: true 置为 articles[0].id，或传显式稿件 id；默认不动 currentId
 * - settings: 传给 updateSettings 的默认设置覆盖
 * 返回 { root, store }。
 */
export async function createTestWorkspace({ articles = [], setCurrentId = false, settings = null } = {}) {
  const root = createTestRoot()
  const store = new Store(root)
  if (articles.length) {
    await store.update(state => {
      state.articles.push(...articles)
      if (setCurrentId === true) state.currentId = articles[0].id
      else if (setCurrentId) state.currentId = setCurrentId
    })
  }
  if (settings) await updateSettings(root, settings)
  return { root, store }
}
