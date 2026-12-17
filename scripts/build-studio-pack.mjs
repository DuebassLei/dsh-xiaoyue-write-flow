#!/usr/bin/env node
// scripts/build-studio-pack.mjs
// 把 handraw-style 仓库的 references/ 与 images/ 打成可一键导入画室的资源包 zip（Release 附件）。
// 用法：node scripts/build-studio-pack.mjs --source D:/handraw-style --out dist/handraw-style-1.9.16.zip
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { createZip } from '../src/zip.js'

function arg(name, fallback = '') {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? process.argv[index + 1] ?? fallback : fallback
}

async function walk(dir) {
  const out = []
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...await walk(full))
    else if (entry.isFile()) out.push(full)
  }
  return out
}

async function main() {
  const source = resolve(arg('source', process.env.HANDRAW_STYLE_DIR || ''))
  if (!source) throw new Error('缺少 --source（handraw-style 仓库根目录，或 HANDRAW_STYLE_DIR）')
  const referencesDir = join(source, 'skills', 'handdraw-style-prompter', 'references')
  const imagesDir = join(source, 'images')
  let version = '0.0.0'
  try {
    version = JSON.parse(await readFile(join(referencesDir, 'version.json'), 'utf8')).version || version
  } catch { /* 版本缺失时用默认值 */ }
  const out = arg('out', join('dist', `handraw-style-${version}.zip`))

  const files = []
  for (const file of await walk(referencesDir)) {
    files.push({ name: `references/${relative(referencesDir, file).replace(/\\/g, '/')}`, data: await readFile(file) })
  }
  for (const file of await walk(imagesDir)) {
    if (!file.toLowerCase().endsWith('.webp')) continue
    files.push({ name: `images/${relative(imagesDir, file).replace(/\\/g, '/')}`, data: await readFile(file) })
  }
  await mkdir(dirname(out), { recursive: true })
  await writeFile(out, createZip(files, { mtime: new Date('2026-01-01T00:00:00Z') }))
  console.log(`handraw-style ${version}: ${files.length} files -> ${out}`)
}

main().catch((err) => { console.error(err?.message || err); process.exit(1) })
