// 测试用的符号链接助手：Windows 未开启开发者模式、也没有 SeCreateSymbolicLinkPrivilege 时，
// fs.symlink 建文件和目录链接都会返回 EPERM，但目录联接（junction）仍然可用。
// 生产代码用 lstat().isSymbolicLink() 拦截越界路径，联接同样会被识别为符号链接，
// 所以目录逃逸用例在 Windows 上用 junction 跑，文件链接用例则显式跳过。
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const LINK_UNSUPPORTED = new Set(['EPERM', 'EACCES', 'ENOTSUP', 'EINVAL', 'ENOSYS'])

let fileProbe = null

/** 当前环境能否创建文件符号链接（结果缓存，探测失败不抛错）。 */
export function supportsFileSymlink() {
  fileProbe ??= (async () => {
    const dir = await mkdtemp(join(tmpdir(), 'symlink-probe-'))
    try {
      await writeFile(join(dir, 'target'), 'x')
      await symlink(join(dir, 'target'), join(dir, 'link'))
      return true
    } catch (err) {
      return !LINK_UNSUPPORTED.has(err?.code)
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  })()
  return fileProbe
}

/** 建目录链接：优先真符号链接，Windows 上退回 junction（绝对路径）。 */
export async function linkDir(target, linkPath) {
  try {
    await symlink(target, linkPath, 'dir')
  } catch (err) {
    if (process.platform !== 'win32' || !LINK_UNSUPPORTED.has(err?.code)) throw err
    await symlink(target, linkPath, 'junction')
  }
}
