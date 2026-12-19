import { readFile } from 'node:fs/promises'
import { sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export async function readRootPackage() {
  const relative = new URL('../package.json', import.meta.url)
  try {
    return JSON.parse(await readFile(relative, 'utf8'))
  } catch {
    const unpacked = fileURLToPath(relative)
    const asarPath = unpacked.replace(`app.asar.unpacked${sep}`, `app.asar${sep}`)
    return JSON.parse(await readFile(asarPath, 'utf8'))
  }
}

export const { version: VERSION } = await readRootPackage()
export const name = 'dsh-xiaoyue-write-flow'

