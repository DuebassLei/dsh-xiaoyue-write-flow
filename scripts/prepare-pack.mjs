// npm pack 会把 devDependencies 原样写进发布的 package.json。
// DSH 用 pnpm 装插件时会执行这些 devDependency 的安装脚本；electron 的
// postinstall 会下载二进制，其中的 default_app.asar 让 pnpm 链接失败。
// prepack 摘掉只服务于桌面构建的依赖并先构建产物，postpack 恢复工作区。
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, renameSync } from 'node:fs'

const pkgPath = 'package.json'
const backupPath = 'package.json.pack-backup'
const desktopOnly = ['electron', 'electron-builder']

if (process.argv.includes('--restore')) {
  try {
    renameSync(backupPath, pkgPath)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  process.exit(0)
}

const original = readFileSync(pkgPath, 'utf8')
const pkg = JSON.parse(original)
writeFileSync(backupPath, original)
for (const name of desktopOnly) delete pkg.devDependencies?.[name]
writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`)

const { status } = spawnSync('npm', ['run', 'build'], { stdio: 'inherit', shell: true })
if (status) {
  renameSync(backupPath, pkgPath)
  process.exit(status)
}
