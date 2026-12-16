import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createArticle } from '../src/article.js'
import { createHandler } from '../src/host.js'
import { Store } from '../src/store.js'
import {
  createMpAccountDraft,
  isMpAccountReady,
  mpAccountCaption,
  mpAccountLabel,
  mpAccountsDraft,
  pickMpAccountId,
  resolveMpPicker,
  validateMpAccounts,
} from '../client/mp-account-model.js'
import { buildSettingsPatch, computeDirtyPages, computeReadinessSummary } from '../client/settings-dialog-model.js'
import { findMpAccount, MP_ACCOUNT_LIMIT, publicSettings, readSettings, settingsWithMpAccount, updateSettings } from '../src/settings.js'
import { keepLocalSecrets, stripSecrets } from '../src/backup.js'

const SECRET_A = 'a'.repeat(32)
const SECRET_B = 'b'.repeat(32)

const PUB = {
  mpAccounts: [
    { id: 'a1', name: '主号', author: '小钥', appId: 'wx-main', appSecretSet: true, headImg: '' },
    { id: 'b2', name: '', author: '', appId: 'wx-side', appSecretSet: false, headImg: '' },
  ],
  mpDefaultId: 'a1',
}

test('mp 账号：旧版单一 mp 自动迁移成一条账号，默认账号就是它', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mp-accounts-legacy-'))
  try {
    await writeFile(join(root, 'settings.json'), JSON.stringify({ mp: { name: '老号', appId: 'wx-old', appSecret: SECRET_A } }))
    const settings = await readSettings(root)
    assert.equal(settings.mpAccounts.length, 1)
    assert.equal(settings.mpAccounts[0].id, 'default')
    assert.equal(settings.mpAccounts[0].name, '老号')
    assert.equal(settings.mpDefaultId, 'default')
    // 兼容投影仍然是默认账号
    assert.equal(settings.mp.appId, 'wx-old')
    const pub = publicSettings(settings)
    assert.equal(pub.mpAccounts.length, 1)
    assert.equal(pub.mpAccounts[0].appSecretSet, true)
    assert.ok(!('appSecret' in pub.mpAccounts[0]))
    assert.equal(pub.mpDefaultId, 'default')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('mp 账号：可新增多个账号、切换默认账号，settings.mp 跟随默认账号', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mp-accounts-multi-'))
  try {
    const first = await updateSettings(root, { mp: { name: '主号', appId: 'wx-main', appSecret: SECRET_A } })
    assert.equal(first.mpAccounts.length, 1)
    const firstId = first.mpAccounts[0].id

    const second = await updateSettings(root, {
      mpAccounts: [
        { id: firstId, name: '主号', author: '小钥', appId: 'wx-main' },
        { id: 'side', name: '副号', author: '小钥', appId: 'wx-side', appSecret: SECRET_B },
      ],
      mpDefaultId: 'side',
    })
    assert.equal(second.mpAccounts.length, 2)
    assert.equal(second.mpDefaultId, 'side')
    // 未传 appSecret 的账号保留原密钥
    assert.equal(second.mpAccounts.find(a => a.id === firstId).appSecret, SECRET_A)
    assert.equal(second.mpAccounts.find(a => a.id === 'side').appSecret, SECRET_B)
    assert.equal(second.mp.name, '副号')
    assert.equal(second.mp.appId, 'wx-side')

    const saved = JSON.parse(await readFile(join(root, 'settings.json'), 'utf8'))
    assert.equal(saved.mpDefaultId, 'side')
    assert.equal(saved.mpAccounts.length, 2)

    // 按 id 与 AppID 都能定位账号；默认账号可用
    assert.equal(findMpAccount(second, 'side').name, '副号')
    assert.equal(findMpAccount(second, 'wx-main').id, firstId)
    assert.equal(findMpAccount(second).id, 'side')
    assert.equal(settingsWithMpAccount(second, firstId).mp.appId, 'wx-main')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('mp 账号：校验 AppSecret 格式、重复 AppID 与数量上限', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mp-accounts-validate-'))
  try {
    await assert.rejects(
      updateSettings(root, { mpAccounts: [{ id: 'x', name: '坏号', appId: 'wx1', appSecret: 'not-hex' }] }),
      /AppSecret/,
    )
    await assert.rejects(
      updateSettings(root, {
        mpAccounts: [
          { id: 'x', name: 'A', appId: 'wx-same', appSecret: SECRET_A },
          { id: 'y', name: 'B', appId: 'wx-same', appSecret: SECRET_B },
        ],
      }),
      /同一个 AppID/,
    )
    const tooMany = Array.from({ length: MP_ACCOUNT_LIMIT + 1 }, (_, i) => ({ id: `m${i}`, name: `号${i}`, appId: `wx${i}`, appSecret: SECRET_A }))
    await assert.rejects(updateSettings(root, { mpAccounts: tooMany }), /最多配置/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('mp 账号：删除账号后默认账号自动改指第一条，只剩空列表时 mp 清空', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mp-accounts-delete-'))
  try {
    await updateSettings(root, {
      mpAccounts: [
        { id: 'x', name: 'A', appId: 'wx-a', appSecret: SECRET_A },
        { id: 'y', name: 'B', appId: 'wx-b', appSecret: SECRET_B },
      ],
      mpDefaultId: 'y',
    })
    const afterDelete = await updateSettings(root, { mpAccounts: [{ id: 'x', name: 'A', appId: 'wx-a' }], mpDefaultId: 'y' })
    assert.equal(afterDelete.mpAccounts.length, 1)
    assert.equal(afterDelete.mpDefaultId, 'x')
    assert.equal(afterDelete.mp.appId, 'wx-a')

    const emptied = await updateSettings(root, { mpAccounts: [] })
    assert.deepEqual(emptied.mpAccounts, [])
    assert.equal(emptied.mpDefaultId, '')
    assert.equal(emptied.mp.appId, '')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('mp 账号：备份与云同步的密钥清单覆盖每个账号的 appSecret', () => {
  const settings = {
    mp: { name: 'A', appId: 'wx-a', appSecret: SECRET_A },
    mpAccounts: [
      { id: 'x', name: 'A', appId: 'wx-a', appSecret: SECRET_A },
      { id: 'y', name: 'B', appId: 'wx-b', appSecret: SECRET_B },
    ],
    mpDefaultId: 'x',
  }
  const stripped = stripSecrets(settings)
  assert.equal(stripped.mpAccounts[0].appSecret, undefined)
  assert.equal(stripped.mpAccounts[1].appSecret, undefined)
  // 账号本身与 AppID 仍要留在备份里，换机后还能对上号
  assert.equal(stripped.mpAccounts[1].appId, 'wx-b')
  assert.equal(stripped.mpAccounts.length, 2)

  // 恢复备份时保留本机密钥，但只写回同一下标下 AppID 相同的账号
  const incoming = stripSecrets(settings)
  const kept = keepLocalSecrets(incoming, settings)
  assert.equal(kept.mpAccounts[0].appSecret, SECRET_A)
  assert.equal(kept.mpAccounts[1].appSecret, SECRET_B)

  // 下标漂移（另一台设备换了顺序）时不能把密钥写到别的号上
  const reordered = {
    mpAccounts: [
      { id: 'y', name: 'B', appId: 'wx-b' },
      { id: 'x', name: 'A', appId: 'wx-a' },
    ],
    mpDefaultId: 'x',
  }
  const keptReordered = keepLocalSecrets(reordered, settings)
  assert.equal(keptReordered.mpAccounts[0].appSecret, undefined)
  assert.equal(keptReordered.mpAccounts[1].appSecret, undefined)
})

test('mp 账号视图：就绪判断、显示名与发布账号选择', () => {
  assert.equal(isMpAccountReady({ appId: 'wx', appSecretSet: true }), true)
  assert.equal(isMpAccountReady({ appId: '', appSecretSet: true }), false)
  assert.equal(isMpAccountReady({ appId: 'wx', appSecretSet: false }), false)

  assert.equal(mpAccountLabel({ name: '主号', appId: 'wx1' }), '主号')
  assert.equal(mpAccountLabel({ name: '', author: '小钥' }), '小钥')
  assert.equal(mpAccountLabel({ name: '', author: '', appId: 'wx123456789' }), 'AppID …456789')
  assert.equal(mpAccountLabel(null), '未命名公众号')
  assert.match(mpAccountCaption({ appId: 'wx1', appSecretSet: false }), /缺少 AppSecret/)

  // 优先上次选择；不可用时退回默认；再退回第一个可用账号
  assert.equal(pickMpAccountId(PUB.mpAccounts, { preferredId: 'b2', defaultId: 'a1' }), 'b2')
  assert.equal(pickMpAccountId(PUB.mpAccounts, { preferredId: '', defaultId: 'a1' }), 'a1')
  assert.equal(pickMpAccountId(PUB.mpAccounts, { preferredId: 'missing', defaultId: 'a1' }), 'a1')
  assert.equal(pickMpAccountId([], { defaultId: 'a1' }), '')
  // 只有未就绪账号时仍返回它，让用户看到「待完善」而不是空白
  assert.equal(pickMpAccountId([PUB.mpAccounts[1]], { defaultId: 'a1' }), 'b2')

  const picker = resolveMpPicker(PUB.mpAccounts, { preferredId: 'b2', defaultId: 'a1' })
  assert.equal(picker.id, 'b2')
  assert.equal(picker.account.appId, 'wx-side')
})

test('mp 账号设置页模型：草稿、脏检查与补丁', () => {
  const settings = {
    ...PUB,
    brand: { author: '小钥', slogan: 'x' },
    fixedLines: [],
    preflightWords: [],
    coverProvider: 'ark',
    arkKeySet: true,
    cloudinary: {},
    zhuqueEndpointDefault: true,
    zhuqueEndpoint: '',
    uiSkin: 'classic',
    uiPalette: 'pine',
  }
  const baseDraft = {
    brand: {}, coverProvider: null, coverModels: {}, coverKeys: {}, coverBaseUrls: {},
    portraitUrl: null, persona: {}, cloudinary: {}, key: '', endpoint: null, fixed: null,
    preflightWords: null, mpAccounts: mpAccountsDraft(settings), mpDefaultId: 'a1',
  }
  assert.deepEqual(computeDirtyPages(settings, baseDraft), [])

  const renamed = baseDraft.mpAccounts.map(a => (a.id === 'a1' ? { ...a, name: '新主号' } : a))
  assert.deepEqual(computeDirtyPages(settings, { ...baseDraft, mpAccounts: renamed }), ['mp'])
  const patch = buildSettingsPatch(settings, { ...baseDraft, mpAccounts: renamed })
  assert.equal(patch.mpAccounts.length, 2)
  assert.equal(patch.mpAccounts[0].name, '新主号')
  // 未填新密钥时不提交 appSecret，避免覆盖已保存值
  assert.equal(Object.hasOwn(patch.mpAccounts[0], 'appSecret'), false)
  assert.equal(patch.mpDefaultId, 'a1')

  const withSecret = baseDraft.mpAccounts.map(a => (a.id === 'b2' ? { ...a, appSecret: 'c'.repeat(32) } : a))
  assert.equal(buildSettingsPatch(settings, { ...baseDraft, mpAccounts: withSecret }).mpAccounts[1].appSecret, 'c'.repeat(32))

  // 默认账号变化也算脏
  assert.deepEqual(computeDirtyPages(settings, { ...baseDraft, mpDefaultId: 'b2' }), ['mp'])

  // 新增一条空账号算脏；空草稿不写补丁
  const added = [...baseDraft.mpAccounts, createMpAccountDraft({ author: '小钥' })]
  assert.deepEqual(computeDirtyPages(settings, { ...baseDraft, mpAccounts: added }), ['mp'])
  assert.equal(Object.hasOwn(buildSettingsPatch(settings, baseDraft), 'mpAccounts'), false)

  // 就绪度：任意一个账号配齐即算公众号凭证就绪
  assert.equal(computeReadinessSummary(settings).byPage.mp, true)
  assert.equal(computeReadinessSummary({ ...settings, mpAccounts: [PUB.mpAccounts[1]] }).byPage.mp, false)
})

test('mp 账号校验：客户端提示与服务端一致', () => {
  assert.equal(validateMpAccounts([{ id: 'a', name: 'A', appId: 'wx1' }], ''), '')
  assert.match(validateMpAccounts([{ id: 'a', name: 'A', appId: 'wx1', appSecret: 'bad' }], ''), /32 位十六进制/)
  assert.match(validateMpAccounts([
    { id: 'a', name: 'A', appId: 'wx1' },
    { id: 'b', name: 'B', appId: 'wx1' },
  ], ''), /同一个 AppID/)
  assert.match(validateMpAccounts([{ id: 'a', name: 'A', appId: 'wx1' }], 'missing'), /默认公众号账号/)
})

const ALLOW_CTX = { get: name => (name === 'connection' ? { requestRejection: () => undefined } : undefined) }

function mockReq(method, url, body) {
  const payload = body === undefined ? '' : JSON.stringify(body)
  const req = Readable.from(payload ? [Buffer.from(payload)] : [])
  req.method = method
  req.url = url
  req.headers = payload
    ? { host: '127.0.0.1:3000', 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(payload)) }
    : { host: '127.0.0.1:3000' }
  req.socket = { remoteAddress: '127.0.0.1' }
  return req
}

function mockRes() {
  let resolveDone
  const done = new Promise(resolve => { resolveDone = resolve })
  const res = {
    statusCode: 200,
    body: '',
    writableEnded: false,
    setHeader() {},
    getHeader() { return undefined },
    writeHead(status) { res.statusCode = status; return res },
    end(chunk) {
      if (chunk !== undefined && chunk !== null) res.body += String(chunk)
      res.writableEnded = true
      resolveDone()
      return res
    },
    on() { return res },
    off() { return res },
    async json() {
      await done
      return res.body ? JSON.parse(res.body) : null
    },
  }
  return res
}

test('host 接口：按 accountId 推送草稿箱时使用所选账号的 AppID / AppSecret / 作者', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mp-accounts-host-'))
  try {
    const store = new Store(root)
    const article = createArticle({ markdown: '# 多账号推送\n\n正文段落' })
    await store.update(state => {
      state.articles.push(article)
      state.currentId = article.id
    })
    const saved = await updateSettings(root, {
      mpAccounts: [
        { id: 'main', name: '主号', author: '主号作者', appId: 'wx-main', appSecret: SECRET_A },
        { id: 'side', name: '副号', author: '副号作者', appId: 'wx-side', appSecret: SECRET_B },
      ],
      mpDefaultId: 'main',
    })
    assert.equal(saved.mpDefaultId, 'main')

    const tokenQueries = []
    let draftBody = null
    const fetchImpl = async (url, init) => {
      const target = String(url)
      if (target.includes('/cgi-bin/token')) {
        tokenQueries.push(new URL(target).searchParams.get('appid'))
        return Response.json({ access_token: 'tok' })
      }
      if (target.includes('add_material')) return Response.json({ media_id: 'THUMB' })
      if (target.includes('draft/add')) {
        draftBody = JSON.parse(init.body)
        return Response.json({ media_id: 'DRAFT-SIDE' })
      }
      throw new Error(`unexpected ${target}`)
    }
    const handler = createHandler(ALLOW_CTX, { store, fetchImpl })

    // 显式指定副号
    const res = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/draft/start', {
      id: article.id,
      html: '<p>正文</p>',
      accountId: 'side',
    }), res)
    const started = await res.json()
    assert.equal(res.statusCode, 200)

    let snap = null
    for (let i = 0; i < 40; i++) {
      const stateRes = mockRes()
      await handler(mockReq('GET', '/dsh-xiaoyue-write-flow/state'), stateRes)
      snap = await stateRes.json()
      if (snap.current.draftJob?.status === 'succeeded') break
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    assert.equal(snap.current.draftJob.status, 'succeeded')
    assert.equal(snap.current.draftJob.accountId, 'side')
    assert.deepEqual(tokenQueries, ['wx-side'])
    assert.equal(draftBody.articles[0].author, '副号作者')

    // 不传 accountId 时用默认账号
    tokenQueries.length = 0
    const res2 = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/draft/start', { id: article.id, html: '<p>正文2</p>' }), res2)
    for (let i = 0; i < 40; i++) {
      const stateRes = mockRes()
      await handler(mockReq('GET', '/dsh-xiaoyue-write-flow/state'), stateRes)
      snap = await stateRes.json()
      if (snap.current.draftJob?.status === 'succeeded') break
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    assert.deepEqual(tokenQueries, ['wx-main'])
    assert.equal(draftBody.articles[0].author, '主号作者')

    // 未知账号直接报错，不会静默回落到默认账号
    const bad = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/draft/start', {
      id: article.id,
      html: '<p>正文3</p>',
      accountId: 'nope',
    }), bad)
    assert.equal(bad.statusCode, 400)
    assert.match((await bad.json()).error, /找不到所选的公众号账号/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('host 接口：state 与 wechat/verify 支持多账号', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mp-accounts-verify-'))
  try {
    const store = new Store(root)
    await updateSettings(root, {
      mpAccounts: [
        { id: 'main', name: '主号', appId: 'wx-main', appSecret: SECRET_A },
        { id: 'side', name: '副号', appId: 'wx-side', appSecret: SECRET_B },
      ],
      mpDefaultId: 'main',
    })
    const fetchImpl = async url => {
      const target = String(url)
      if (target.includes('/cgi-bin/token')) {
        const appid = new URL(target).searchParams.get('appid')
        return Response.json({ access_token: appid === 'wx-side' ? 'tok-side' : 'tok-main' })
      }
      if (target.includes('getaccountinfo')) {
        const isSide = target.includes('tok-side')
        return Response.json({ nick_name: isSide ? '副号' : '主号', head_img: `https://cdn.example.com/${isSide ? 'side' : 'main'}.png` })
      }
      throw new Error(`unexpected ${target}`)
    }
    const handler = createHandler(ALLOW_CTX, { store, fetchImpl })

    const verify = mockRes()
    await handler(mockReq('POST', '/dsh-xiaoyue-write-flow/wechat/verify', { accountId: 'side' }), verify)
    const verified = await verify.json()
    assert.equal(verify.statusCode, 200)
    assert.equal(verified.nickname, '副号')

    const stateRes = mockRes()
    await handler(mockReq('GET', '/dsh-xiaoyue-write-flow/state'), stateRes)
    const snap = await stateRes.json()
    assert.equal(snap.mpAccounts.length, 2)
    assert.equal(snap.mpAccounts.find(a => a.id === 'side').headImg, 'https://cdn.example.com/side.png')
    assert.equal(snap.mpAccounts.find(a => a.id === 'main').headImg, '')
    assert.equal(snap.mpDefaultId, 'main')
    assert.equal(snap.mpReady, true)
    // 验证副号不会改掉默认账号的投影
    assert.equal(snap.mp.name, '主号')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
