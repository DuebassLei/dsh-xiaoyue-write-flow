// 打包后修正入口：本仓库的 package.json 是 DSH 插件清单，main 指向 src/host.js（宿主入口）。
// Electron 需要的是 desktop/main.cjs，否则它会去加载宿主模块，进程驻留但无窗口。
//
// 不用「解包→重建」：重建的 asar 不认 electron-builder 的 asarUnpack，运行时文件
// 会被打回 asar 内部，ESM 又加载失败。所以直接在 asar 上原位改 package.json 的 main：
// 新值比旧值长，把数据区整体后移，头部 JSON 里所有 offset 同步 +delta。
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ENTRY = 'desktop/main.cjs'

// asar 磁盘格式（两层 Chrome Pickle 嵌套）：
//   u32(=4)          外层 pickle payloadSize
//   u32(innerTotal)  内层 pickle 总长
//   u32(payloadSize) 内层 payloadSize = 4 + jsonLen + padding
//   u32(jsonLen)     JSON 字符串字节长
//   json + padding   payload 按 4 字节对齐；数据区起点 = 8 + innerTotal。
function locateHeader(raw) {
  const jsonLen = raw.readUInt32LE(12)
  const header = JSON.parse(raw.subarray(16, 16 + jsonLen).toString('utf8'))
  return { header, dataStart: 8 + raw.readUInt32LE(4) }
}

function walkFiles(node, visit) {
  if (node.files) {
    for (const child of Object.values(node.files)) walkFiles(child, visit)
    return
  }
  visit(node)
}

// electron-builder 的 appOutDir 布局因平台而异：
//   Windows / Linux → <appOutDir>/resources/app.asar
//   macOS           → <appOutDir>/<ProductName>.app/Contents/Resources/app.asar
export function resolveAsarPath(context) {
  if (context.electronPlatformName === 'darwin') {
    const appName = context.packager.appInfo.productFilename
    return join(context.appOutDir, `${appName}.app`, 'Contents', 'Resources', 'app.asar')
  }
  return join(context.appOutDir, 'resources', 'app.asar')
}

export async function afterPack(context) {
  const archive = resolveAsarPath(context)
  const raw = readFileSync(archive)
  const { header, dataStart } = locateHeader(raw)

  const pkgEntry = header.files['package.json']
  if (!pkgEntry || pkgEntry.unpacked) throw new Error('asar 内 package.json 缺失或被解包，结构异常')
  const pkgStart = dataStart + Number(pkgEntry.offset)
  const pkgText = raw.subarray(pkgStart, pkgStart + pkgEntry.size).toString('utf8')
  const pkg = JSON.parse(pkgText)
  if (pkg.main === ENTRY) {
    console.log('[afterPack] main 已是', ENTRY)
    return
  }

  // 数据区里定位 main 的值（带引号的字符串字面量）。
  const mainKeyIdx = pkgText.indexOf('"main"')
  if (mainKeyIdx === -1) throw new Error('package.json 里没有 main 字段')
  const colonIdx = pkgText.indexOf(':', mainKeyIdx)
  const valueStartInText = pkgText.indexOf('"', colonIdx)
  const valueEndInText = pkgText.indexOf('"', valueStartInText + 1)
  const oldValue = JSON.parse(pkgText.slice(valueStartInText, valueEndInText + 1))
  const delta = Buffer.byteLength(ENTRY, 'utf8') - Buffer.byteLength(oldValue, 'utf8')
  if (delta <= 0) throw new Error(`新 main 值不比旧值长（${oldValue} -> ${ENTRY}），需要改用重建方案`)

  // 构造新的 package.json 文本（main 值替换），再整体重建文件。
  const { createHash } = await import('node:crypto')
  const newPkgText =
    pkgText.slice(0, valueStartInText) + JSON.stringify(ENTRY) + pkgText.slice(valueEndInText + 1)
  const newPkgBuf = Buffer.from(newPkgText, 'utf8')

  // 数据区整体后移 delta（从尾部往前拷，避免覆盖），package.json 区域写入新内容。
  const out = Buffer.alloc(raw.length + delta)
  raw.copy(out, 0, 0, dataStart)
  for (let i = raw.length - 1; i >= dataStart; i -= 1) out[i + delta] = raw[i]
  newPkgBuf.copy(out, pkgStart)

  // 头部：所有非解包文件的 offset +delta；package.json size 与 integrity 同步更新。
  pkgEntry.size = newPkgBuf.length
  const hash = createHash('sha256').update(newPkgBuf).digest('hex')
  pkgEntry.integrity = {
    algorithm: 'SHA256',
    hash,
    blockSize: pkgEntry.integrity?.blockSize ?? 4194304,
    blocks: [hash],
  }
  walkFiles(header, node => {
    // package.json 自己仍在数据区起点（offset 0），只有它之后的文件才后移。
    if (node === pkgEntry) return
    if (!node.unpacked && node.offset !== undefined) node.offset = String(Number(node.offset) + delta)
  })

  // 重新序列化头部并重建文件。asar 头部是两层 Chrome Pickle 嵌套：
  //   u32(=4)                      外层 pickle payloadSize（固定 4）
  //   u32(innerTotal)              内层 pickle 总长 = 4 + payloadSize
  //   u32(payloadSize)             内层 payloadSize = 4 + jsonLen + padding
  //   u32(jsonLen)                 JSON 字符串字节长
  //   json 字节 + padding          payload 按 4 字节对齐
  // 数据区起点 = 8 + innerTotal。
  const headerJson = JSON.stringify(header)
  const headerBuf = Buffer.from(headerJson, 'utf8')
  const padding = (4 - (headerBuf.length % 4)) % 4
  const jsonLen = headerBuf.length
  const payloadSize = 4 + jsonLen + padding
  const innerTotal = 4 + payloadSize
  const headerPickle = Buffer.alloc(8 + innerTotal)
  headerPickle.writeUInt32LE(4, 0)
  headerPickle.writeUInt32LE(innerTotal, 4)
  headerPickle.writeUInt32LE(payloadSize, 8)
  headerPickle.writeUInt32LE(jsonLen, 12)
  headerBuf.copy(headerPickle, 16)
  const result = Buffer.alloc(headerPickle.length + (raw.length - dataStart) + delta)
  headerPickle.copy(result, 0)
  out.copy(result, headerPickle.length, dataStart, out.length)
  writeFileSync(archive, result)
  console.log(`[afterPack] asar main: "${oldValue}" -> "${ENTRY}"，数据区后移 ${delta} 字节`)
}