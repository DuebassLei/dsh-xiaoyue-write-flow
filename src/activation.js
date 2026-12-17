// 桌面版激活码校验（仅 desktop/ 引用，不影响 DSH 插件与 CLI）。
//
// 算法：激活码 = Base32(HMAC-SHA256(SEED, batchId)) 前 8 位，排除易混淆字符。
// 种子密钥通过环境变量 DESKTOP_ACTIVATION_SEED 注入（构建时），不进仓库。
// 未设置环境变量时所有码都无效（开发模式可设 DSH_DESKTOP_ACTIVATION_BYPASS=1 绕过）。
import { createHmac } from 'node:crypto'
import { hostname, cpus } from 'node:os'

const BASE32_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // 排除 0/O/1/I
const CODE_LENGTH = 8

/** 从种子和批次号生成激活码。 */
export function generateCode(seed, batchId) {
  const hmac = createHmac('sha256', seed).update(batchId).digest()
  let code = ''
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += BASE32_ALPHABET[hmac[i] % BASE32_ALPHABET.length]
  }
  return code
}

/** 校验激活码格式（8 位 Base32，可带或不带连字符）。 */
export function isValidFormat(code) {
  const cleaned = code.replace(/[-\s]/g, '').toUpperCase()
  return cleaned.length === CODE_LENGTH && [...cleaned].every(c => BASE32_ALPHABET.includes(c))
}

/** 校验激活码是否与种子匹配。 */
export function verifyCode(code, seed, batchId = 'default') {
  if (!isValidFormat(code)) return false
  const cleaned = code.replace(/[-\s]/g, '').toUpperCase()
  const expected = generateCode(seed, batchId)
  return cleaned === expected
}

/** 格式化显示：XXXX-XXXX。 */
export function formatCode(code) {
  const cleaned = code.replace(/[-\s]/g, '').toUpperCase()
  if (cleaned.length !== CODE_LENGTH) return code
  return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`
}

/** 机器指纹：主机名 + 平台 + 架构 + CPU 核数，取 SHA256 前 16 位。 */
export function machineId() {
  const raw = [hostname(), process.platform, process.arch, String(cpus().length)].join('|')
  return createHmac('sha256', 'dsh-machine').update(raw).digest('hex').slice(0, 16)
}

/** 激活记录签名：防手改 settings 文件。 */
export function signActivation(record, seed) {
  const payload = JSON.stringify({ code: record.code, machineId: record.machineId, activatedAt: record.activatedAt })
  return createHmac('sha256', seed).update(payload).digest('hex').slice(0, 32)
}

/** 校验激活记录是否有效（签名 + 机器匹配）。 */
export function verifyActivation(record, seed) {
  if (!record || !record.code || !record.machineId || !record.activatedAt || !record.signature) return false
  if (record.machineId !== machineId()) return false
  const expected = signActivation(record, seed)
  return record.signature === expected
}

/** 读取种子密钥。未设置时用占位种子：所有真实码都无效，仅 bypass 模式可过。 */
export function getSeed() {
  return process.env.DESKTOP_ACTIVATION_SEED || '__unset__'
}

/** 检查是否应绕过激活（开发模式）。 */
export function shouldBypass() {
  return process.env.DSH_DESKTOP_ACTIVATION_BYPASS === '1'
}