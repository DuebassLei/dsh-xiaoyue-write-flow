import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import {
  XHS_PERSONAL_TEMPLATE_LIMITS,
  bytes,
  isPersonalXhsTemplateId,
  normalizePersonalTemplateRecord,
  normalizePersonalTemplateSnapshot,
  normalizePersonalTemplateSpec,
  validBox,
} from '../src/xhs-template-shared.js'

const fixtureUrl = new URL('./fixtures/xhs-personal-template.json', import.meta.url)

async function loadFixture() {
  return JSON.parse(await readFile(fixtureUrl, 'utf8'))
}

test('xhs-template-shared.js 不含任何 node:* 导入以兼容浏览器与 Chrome VFS', async () => {
  const src = await readFile(new URL('../src/xhs-template-shared.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /from\s+['"]node:/)
  assert.equal(XHS_PERSONAL_TEMPLATE_LIMITS.maxSpecBytes, 65536)
  assert.equal(XHS_PERSONAL_TEMPLATE_LIMITS.maxSnapshotBytes, 16384)
})

test('UTF-8 字节预算与归一化矩形边界校验', () => {
  assert.equal(bytes('山'), 3)
  assert.equal(validBox([0.9, 0, 0.2, 1]), false)
  assert.equal(validBox([0, 0, 1, 1]), true)
  assert.equal(validBox([0, 0, 0, 1]), false)
  assert.equal(validBox([0, 0, 0.5, 0]), false)
  assert.equal(validBox([-0.01, 0, 0.5, 0.5]), false)
  assert.equal(validBox([0, 0.85, 0.5, 0.16]), false)
  assert.equal(validBox([Number.NaN, 0, 0.5, 0.5]), false)
  assert.equal(validBox([0, Number.POSITIVE_INFINITY, 0.5, 0.5]), false)
  assert.equal(isPersonalXhsTemplateId('xpt_8f43ab12'), true)
  assert.equal(isPersonalXhsTemplateId('XPT_8F43AB12'), false)
  assert.equal(isPersonalXhsTemplateId('shanshui'), false)
  assert.equal(isPersonalXhsTemplateId('../xpt_8f43ab12'), false)
})

test('定稿 §5.2 模板样例可按白名单重建，并拒绝瞬态状态、非法版本与未知字段注入', async () => {
  const fixture = await loadFixture()
  const clean = normalizePersonalTemplateRecord({
    ...fixture,
    injectedRoot: 'evil',
    spec: {
      ...fixture.spec,
      injectedSpec: '<script>alert(1)</script>',
      exemplars: [
        {
          ...fixture.spec.exemplars[0],
          pattern: 'river-steps',
          extraSecret: 'leak',
        },
      ],
    },
  })
  assert.equal(clean.id, 'xpt_8f43ab12')
  assert.equal(clean.schemaVersion, 1)
  assert.equal(clean.revision, 2)
  assert.equal(clean.nameCustomized, false)
  assert.equal(clean.extraction.status, 'ready')
  assert.equal('injectedRoot' in clean, false)
  assert.equal('injectedSpec' in clean.spec, false)
  assert.equal(clean.spec.exemplars[0].pattern, 'river-steps')
  assert.equal('extraSecret' in clean.spec.exemplars[0], false)
  assert.equal(clean.spec.tweaks.accent2, '#C84B36')
  assert.equal(clean.spec.tweaks.ink, '#10231F')

  for (const transientStatus of ['queued', 'running', 'unknown']) {
    assert.throws(
      () => normalizePersonalTemplateRecord({
        ...fixture,
        extraction: { ...fixture.extraction, status: transientStatus },
      }),
      /状态/,
    )
  }

  assert.throws(() => normalizePersonalTemplateRecord({ ...fixture, schemaVersion: 2 }), /schemaVersion/)
  assert.throws(() => normalizePersonalTemplateRecord({ ...fixture, id: 'alpine' }), /ID/)
  assert.throws(() => normalizePersonalTemplateRecord({ ...fixture, revision: 0 }), /revision/)
  assert.throws(
    () => normalizePersonalTemplateRecord({
      ...fixture,
      spec: {
        ...fixture.spec,
        layouts: [{
          role: 'interior',
          pattern: 'overflow-box',
          regions: [{ slot: 'title', box: [0.8, 0.1, 0.3, 0.2] }],
        }],
      },
    }),
    /区域|box/,
  )
})

test('字段条数与字符上限校验，超预算先稳定裁剪冗余候选，精确测试 65536 与 65537 字节边界', async () => {
  const fixture = await loadFixture()

  assert.throws(
    () => normalizePersonalTemplateSpec({
      ...fixture.spec,
      sharedCss: `.xhs-artboard .a { color: var(--xhs-ink); }${' '.repeat(2500)}.xhs-artboard .b { opacity: 1; }`,
    }),
    /sharedCss|共享样式/,
  )

  assert.throws(
    () => normalizePersonalTemplateSpec({
      ...fixture.spec,
      exemplars: [{
        ...fixture.spec.exemplars[0],
        skeletonHtml: `<div>${'<span>{{item}}</span>'.repeat(200)}</div>`,
      }],
    }),
    /skeletonHtml|样板/,
  )

  assert.throws(
    () => normalizePersonalTemplateSpec({
      ...fixture.spec,
      exemplars: [{
        ...fixture.spec.exemplars[0],
        pageCss: `.xhs-artboard .x { border-width: 1px; }${' '.repeat(1700)}.xhs-artboard .y { opacity: 1; }`,
      }],
    }),
    /pageCss|单页样式/,
  )

  // Redundant same-role exemplars/layouts get pruned deterministically to fit a tight byte budget
  const paddedExemplar = idx => ({
    role: 'interior',
    kind: 'steps',
    pattern: `pat-${idx}`,
    topology: `header+main+svg-${idx}`,
    pageCss: `.xhs-artboard .box-${idx} { padding: 12px; }`,
    skeletonHtml: `<main class="cd-main"><h1>{{heading}}</h1><p>${'{{item}} '.repeat(180)}</p></main>`,
  })
  const multiSpec = {
    ...fixture.spec,
    exemplars: [paddedExemplar(0), paddedExemplar(1), paddedExemplar(2)],
  }
  const fullBytes = bytes(normalizePersonalTemplateSpec(multiSpec))
  const singleBytes = bytes(normalizePersonalTemplateSpec({ ...fixture.spec, exemplars: [paddedExemplar(0)] }))
  assert.ok(fullBytes > singleBytes)

  const pruned = normalizePersonalTemplateSpec(multiSpec, { maxSpecBytes: singleBytes + 64 })
  assert.equal(pruned.exemplars.length, 1)
  assert.ok(bytes(pruned) <= singleBytes + 64)

  // Exact byte boundary: 65536 passes, 65537 rejects when irreducible
  const baseClean = normalizePersonalTemplateSpec({ ...fixture.spec, exemplars: [], layouts: fixture.spec.layouts.slice(0, 1) })
  const baseSize = bytes(baseClean)
  // Multi-byte CJK character '山' takes 3 UTF-8 bytes in JSON string
  const targetBudget = baseSize + 300
  const rhythmBase = baseClean.rhythm
  let exactSpec = null
  for (let n = 1; n <= 320; n++) {
    const candidate = normalizePersonalTemplateSpec(
      { ...baseClean, rhythm: rhythmBase + '山'.repeat(floorOrOne(n)) + 'a'.repeat(n % 3) },
      { maxSpecBytes: 65536 },
    )
    if (bytes(candidate) === targetBudget) {
      exactSpec = candidate
      break
    }
  }
  // Construct deterministic exact-byte spec via ASCII + multi-byte CJK padding on rhythm
  if (!exactSpec) {
    const probe = normalizePersonalTemplateSpec({ ...baseClean, rhythm: '山山山' })
    const delta = targetBudget - bytes(probe)
    exactSpec = normalizePersonalTemplateSpec({ ...baseClean, rhythm: '山山山' + 'x'.repeat(delta) })
  }
  assert.equal(bytes(exactSpec), targetBudget)
  assert.doesNotThrow(() => normalizePersonalTemplateSpec(exactSpec, { maxSpecBytes: targetBudget }))
  assert.throws(() => normalizePersonalTemplateSpec(exactSpec, { maxSpecBytes: targetBudget - 1 }), /预算|字节/)

  // Also test the real 65536 vs 65537 byte boundary on default maxSpecBytes (65536)
  const heavyRoleExemplar = role => ({
    role,
    kind: role === 'cover' ? 'cover' : role === 'end' ? 'end' : 'steps',
    pattern: `heavy-${role}`,
    topology: `header+main+svg-${role}`,
    pageCss: `.xhs-artboard .cls-${role} { content: "${'山'.repeat(1500)}"; border-width: 1px; }`,
    skeletonHtml: `<main class="cd-main" data-xhs-note="${'山'.repeat(3100)}"><h1>{{heading}}</h1></main>`,
  })
  const heavyMotifs = Array.from({ length: 8 }, (_, idx) => ({
    name: `母题${idx + 1}${'山'.repeat(40)}`,
    variation: '山水层叠'.repeat(150),
    evidence: [1, 2],
    confidence: 'high',
  }))
  const nearLimitBase = normalizePersonalTemplateSpec({
    ...fixture.spec,
    sharedCss: `.xhs-artboard .shared { --xhs-note: "${'山'.repeat(2200)}"; }`,
    exemplars: [heavyRoleExemplar('cover'), heavyRoleExemplar('interior'), heavyRoleExemplar('end')],
    motifs: heavyMotifs,
    rhythm: '山',
    designLanguage: '水',
  })
  const remaining = 65536 - bytes(nearLimitBase)
  assert.ok(remaining >= 0 && remaining <= 1800, `expected near-64KiB base, got remaining=${remaining}`)
  const cjkCount = Math.floor(remaining / 3)
  const asciiCount = remaining - cjkCount * 3
  const exact64k = normalizePersonalTemplateSpec({
    ...nearLimitBase,
    rhythm: '山' + '山'.repeat(cjkCount) + 'x'.repeat(asciiCount),
  })
  assert.equal(bytes(exact64k), 65536)
  assert.throws(
    () => normalizePersonalTemplateSpec({
      ...exact64k,
      designLanguage: '水x',
    }),
    /65536|预算/,
  )

  // Snapshot validation: strips/rejects source & preview fields and enforces 16384-byte budget
  const snap = normalizePersonalTemplateSnapshot({
    id: cleanSnapshotId(fixture.id),
    name: fixture.name,
    revision: fixture.revision,
    spec: baseClean,
  })
  assert.ok(bytes(snap) <= 16384)
  assert.throws(
    () => normalizePersonalTemplateSnapshot({
      id: fixture.id,
      name: fixture.name,
      revision: fixture.revision,
      spec: baseClean,
    }, { maxBytes: bytes(snap) - 1 }),
    /快照|预算/,
  )
})

function floorOrOne(n) {
  return Math.max(1, Math.floor(n / 3))
}

function cleanSnapshotId(id) {
  return id
}

test('requiresImage / capacity 严格契约与构图/样板完整签名去重', async () => {
  const fixture = await loadFixture()

  // 1. 必选 image 区域自动推断 requiresImage: true；可选 image 区域不强制推断为 true
  const inferred = normalizePersonalTemplateSpec({
    ...fixture.spec,
    layouts: [
      {
        role: 'interior',
        pattern: 'shot-steps',
        capacity: 120,
        regions: [
          { slot: 'title', box: [0.06, 0.08, 0.88, 0.16], capacity: 16 },
          { slot: 'image', box: [0.06, 0.28, 0.88, 0.42] },
        ],
      },
      {
        role: 'interior',
        pattern: 'optional-shot-steps',
        regions: [
          { slot: 'title', box: [0.06, 0.08, 0.88, 0.16] },
          { slot: 'image', optional: true, box: [0.06, 0.28, 0.88, 0.42] },
        ],
      },
    ],
    exemplars: [
      {
        ...fixture.spec.exemplars[0],
        requiresImage: true,
        capacity: 10,
      },
    ],
  })
  assert.equal(inferred.layouts[0].requiresImage, true)
  assert.equal(inferred.layouts[0].capacity, 120)
  assert.equal(inferred.layouts[0].regions[0].capacity, 16)
  assert.equal(Boolean(inferred.layouts[1].requiresImage), false)
  assert.equal(inferred.exemplars[0].requiresImage, true)
  assert.equal(inferred.exemplars[0].capacity, 10)

  // 2. 非布尔值（requiresImage / optional / darkVariant / nameCustomized）与非负整数外的 capacity（小数、负数、字符串、null）一律拒绝
  for (const badBool of ['true', 1, 0, null, {}]) {
    assert.throws(
      () => normalizePersonalTemplateSpec({
        ...fixture.spec,
        layouts: [{ ...fixture.spec.layouts[0], requiresImage: badBool }],
      }),
      /requiresImage|布尔/,
    )
    assert.throws(
      () => normalizePersonalTemplateSpec({
        ...fixture.spec,
        exemplars: [{ ...fixture.spec.exemplars[0], requiresImage: badBool }],
      }),
      /requiresImage|布尔/,
    )
    assert.throws(
      () => normalizePersonalTemplateSpec({
        ...fixture.spec,
        layouts: [{
          ...fixture.spec.layouts[0],
          regions: [{ slot: 'action', optional: badBool, box: [0.1, 0.1, 0.5, 0.2] }],
        }],
      }),
      /optional|布尔/,
    )
  }

  // capacity: null 表示容量未知（合法），capacity: 0 为有效非负整数（完整保留 0）
  const unknownAndZeroCap = normalizePersonalTemplateSpec({
    ...fixture.spec,
    layouts: [
      {
        role: 'interior',
        pattern: 'unknown-cap-layout',
        capacity: null,
        regions: [{ slot: 'title', capacity: null, box: [0.06, 0.08, 0.88, 0.16] }],
      },
      {
        role: 'quote',
        pattern: 'zero-cap-layout',
        capacity: 0,
        regions: [{ slot: 'art', capacity: 0, box: [0.06, 0.2, 0.88, 0.5] }],
      },
    ],
    exemplars: [
      { ...fixture.spec.exemplars[0], pattern: 'ex-unknown', capacity: null },
      { ...fixture.spec.exemplars[0], role: 'quote', pattern: 'ex-zero', capacity: 0 },
    ],
  })
  assert.equal(unknownAndZeroCap.layouts[0].capacity, undefined)
  assert.equal(unknownAndZeroCap.layouts[0].regions[0].capacity, undefined)
  assert.equal(unknownAndZeroCap.layouts[1].capacity, 0)
  assert.equal(unknownAndZeroCap.layouts[1].regions[0].capacity, 0)
  assert.equal(unknownAndZeroCap.exemplars[0].capacity, undefined)
  assert.equal(unknownAndZeroCap.exemplars[1].capacity, 0)

  for (const badCap of [1.5, -1, '10', Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => normalizePersonalTemplateSpec({
        ...fixture.spec,
        layouts: [{ ...fixture.spec.layouts[0], capacity: badCap }],
      }),
      /capacity|整数/,
    )
    assert.throws(
      () => normalizePersonalTemplateSpec({
        ...fixture.spec,
        exemplars: [{ ...fixture.spec.exemplars[0], capacity: badCap }],
      }),
      /capacity|整数/,
    )
    assert.throws(
      () => normalizePersonalTemplateSpec({
        ...fixture.spec,
        layouts: [{
          ...fixture.spec.layouts[0],
          regions: [{ slot: 'title', capacity: badCap, box: [0.1, 0.1, 0.5, 0.2] }],
        }],
      }),
      /capacity|整数/,
    )
  }

  // 3. 去重签名必须覆盖 layout 的 topology / requiresImage / capacity / darkVariant，以及 exemplar 的 kind / pageCss / requiresImage / capacity
  const baseLayout = {
    role: 'interior',
    pattern: 'two-col',
    regions: [{ slot: 'title', box: [0.06, 0.1, 0.88, 0.2] }],
  }
  const distinctLayoutsSpec = normalizePersonalTemplateSpec({
    ...fixture.spec,
    layouts: [
      { ...baseLayout, requiresImage: false, capacity: 60 },
      { ...baseLayout, requiresImage: true, capacity: 60 },
      { ...baseLayout, requiresImage: false, capacity: 140 },
      { ...baseLayout, requiresImage: false, capacity: 60, darkVariant: true },
      { ...baseLayout, requiresImage: false, capacity: 60, topology: 'header+table+footer' },
    ],
  })
  assert.equal(distinctLayoutsSpec.layouts.length, 5)

  const baseEx = fixture.spec.exemplars[0]
  const distinctExemplarsSpec = normalizePersonalTemplateSpec({
    ...fixture.spec,
    exemplars: [
      { ...baseEx, kind: 'steps', pageCss: '.xhs-artboard .river-step { border-left: 2px solid var(--xhs-accent); }' },
      { ...baseEx, kind: 'steps', pageCss: '.xhs-artboard .river-step { border-left: 4px dashed var(--xhs-accent-2); }' },
      { ...baseEx, kind: 'list', pageCss: '.xhs-artboard .river-step { border-left: 2px solid var(--xhs-accent); }' },
    ],
  })
  assert.equal(distinctExemplarsSpec.exemplars.length, 3)
})
