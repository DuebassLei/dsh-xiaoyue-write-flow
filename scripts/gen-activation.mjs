#!/usr/bin/env node
// 激活码生成工具：node scripts/gen-activation.mjs [batchId]
// 种子密钥从环境变量 DESKTOP_ACTIVATION_SEED 读取，不进仓库。
// 用法：
//   set DESKTOP_ACTIVATION_SEED=你的密钥
//   node scripts/gen-activation.mjs          # 默认批次 default
//   node scripts/gen-activation.mjs 2025q1   # 指定批次
import { generateCode, formatCode } from '../src/activation.js'

const seed = process.env.DESKTOP_ACTIVATION_SEED
if (!seed) {
  console.error('错误：请设置环境变量 DESKTOP_ACTIVATION_SEED')
  console.error('示例：set DESKTOP_ACTIVATION_SEED=你的种子密钥')
  process.exit(1)
}

const batchId = process.argv[2] || 'default'
const code = generateCode(seed, batchId)
console.log(`批次：${batchId}`)
console.log(`激活码：${formatCode(code)}`)
console.log(`（原始：${code}）`)