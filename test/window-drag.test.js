import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = rel => readFile(new URL(`../${rel}`, import.meta.url), 'utf8')

test('每个模块页眉、左侧栏与非文章页顶部拖拽条都标记 data-window-drag', async () => {
  const [app, prep, sched, insights, skills, chrome, canvas] = await Promise.all([
    read('client/app.jsx'),
    read('client/prep-page.jsx'),
    read('client/schedule.jsx'),
    read('client/insights.jsx'),
    read('client/skills-page.jsx'),
    read('client/editorial-chrome.jsx'),
    read('client/image-canvas.jsx'),
  ])

  // 稿面文章页（稿面 / 排版预览 / 一稿多发）原有顶栏
  assert.match(app, /<header className="ws-top" data-window-drag="">/)
  // 非文章页共用的顶部固定拖拽条（覆盖 备稿 / 稿面首页 / 排期 / 复盘 / 技能 / 空状态 / 加载态）
  assert.match(app, /<div className="ws-drag-strip" data-window-drag="" aria-hidden="true" \/>/)
  // 左侧模块栏顶部空白可拖拽
  assert.match(app, /<nav\b[^>]*className=\{`ws-rail\b[^>]*data-window-drag=""/)
  // 五个模块页眉本身在未滚动时也支持空白区拖拽
  assert.match(app, /<EditorialMasthead title="稿面"[^>]*\bdrag\b/)
  assert.match(chrome, /<header className="ws-ed-masthead" data-window-drag=\{drag \? '' : undefined\}>/)
  assert.match(prep, /<EditorialMasthead[\s\S]*?title="备稿"[\s\S]*?\bdrag\b/)
  assert.match(sched, /<EditorialMasthead[\s\S]*?title="排期"[\s\S]*?\bdrag\b/)
  assert.match(insights, /<EditorialMasthead[\s\S]*?title="复盘"[\s\S]*?\bdrag\b/)
  assert.match(skills, /<EditorialMasthead[\s\S]*?title="技能"[\s\S]*?\bdrag\b/)
  // 全屏暗房画布顶栏支持空白区拖拽
  assert.match(canvas, /<header className="ws-canvas-top" data-window-drag="">/)
})

test('顶部拖拽条保持原有留白视觉并保护交互控件与抽屉不被拖拽吞掉', async () => {
  const css = await read('client/styles.css')

  assert.match(css, /\.ws-drag-strip\s*\{[^}]*flex:\s*none[^}]*width:\s*100%[^}]*--dsh-frame-leading-clearance/)
  assert.match(css, /\.ws-drag-strip \+ :is\(\.ws-draft-home, \.ws-page, \.ws-sched, \.ws-review, \.ws-lib\)\s*\{\s*padding-top:\s*0;\s*\}/)
  assert.match(css, /\.ws-root \[data-window-drag\] :is\([^)]*button[^)]*input[^)]*label[^)]*\)\s*\{\s*-webkit-app-region:\s*no-drag;\s*\}/)
  assert.match(css, /\.ws-prep-drawer-scrim\s*\{[^}]*-webkit-app-region:\s*no-drag;/)
  assert.match(css, /\.ws-prep-drawer\s*\{[^}]*-webkit-app-region:\s*no-drag;/)
  assert.match(css, /\.ws-lib-lightbox\s*\{[^}]*--dsh-frame-leading-clearance[^}]*-webkit-app-region:\s*no-drag;/)
  assert.match(css, /\.ws-lib-lb-inner\s*\{[^}]*--dsh-frame-leading-clearance[^}]*-webkit-app-region:\s*no-drag;/)
  assert.match(css, /\.ws-ch-lightbox\s*\{[^}]*--dsh-frame-leading-clearance[^}]*-webkit-app-region:\s*no-drag;/)
})
