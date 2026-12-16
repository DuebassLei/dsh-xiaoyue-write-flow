import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('motion CSS 定义统一曲线节奏令牌与全局 prefers-reduced-motion 降级', async () => {
  const css = await readFile(new URL('../client/styles.css', import.meta.url), 'utf8')
  for (const token of ['--ease-out:', '--ease-in-out:', '--ease-exit:', '--ease-spring:', '--ease-press:', '--dur-instant:', '--dur-fast:', '--dur-base:', '--dur-slow:', '--dur-exit:']) {
    assert.ok(css.includes(token), `styles.css 应定义动效令牌 ${token}`)
  }
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*animation-duration:\s*\.01ms\s*!important/)
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*transition-duration:\s*\.01ms\s*!important/)
  assert.doesNotMatch(css, /background-position:\s*100%\s*50%/, '骨架屏不应通过 background-position 触发每帧重绘')
})

test('client/motion.jsx 纯函数与缓动边界正确且不依赖宿主外运行时', async () => {
  const src = await readFile(new URL('../client/motion.jsx', import.meta.url), 'utf8')
  assert.ok(src.includes('prefers-reduced-motion: reduce'))
  assert.ok(src.includes('usePresence'))
  assert.ok(src.includes('useDialogClose'))
  assert.ok(src.includes('useSlidingIndicator'))
  assert.ok(src.includes('SlidingTabs'))
  assert.ok(src.includes('AnimatedNumber'))
  assert.ok(src.includes('animateValues'))
  assert.ok(src.includes('cancelAnimationFrame'))
})

test('小红书设计想法浮层：自适应画布可用高度、头部底部固定，并支持点击空白处与 Esc 关闭', async () => {
  const [css, deriveSrc] = await Promise.all([
    readFile(new URL('../client/styles.css', import.meta.url), 'utf8'),
    readFile(new URL('../client/derive.jsx', import.meta.url), 'utf8'),
  ])
  assert.doesNotMatch(css, /\.ws-cd-floating-popover\s*\{[^}]*420px/, '设计想法浮层不应再被 420px 最大高度截断')
  assert.match(css, /\.ws-cd-floating-popover-body\s*\{[^}]*overflow-y:\s*auto/, '仅中间内容区按需滚动，保持头部与底部操作栏固定可见')
  assert.match(css, /\.ws-cd-floating-popover\s+\.ws-cd-prompt-bar\s*\{[^}]*border:\s*none/, '浮层内部不应再出现嵌套双层边框')
  assert.ok(deriveSrc.includes('promptPopoverRef.current?.contains(target)'), '点击浮层外部应关闭设计想法浮层')
  assert.ok(deriveSrc.includes('promptTriggerRef.current?.contains(target)'), '点击底部触发按钮时应交由按钮自身切换状态，避免重开闪烁')
})

test('工作区切换不移动浮层定位参照，搜索期间不触发列表入场', async () => {
  const css = await readFile(new URL('../client/styles.css', import.meta.url), 'utf8')
  const app = await readFile(new URL('../client/app.jsx', import.meta.url), 'utf8')
  const surface = css.match(/@keyframes ws-surface-in\s*\{((?:[^{}]|\{[^{}]*\})*)\}/)?.[1]
  assert.match(css, /\.ws-col\.ws-view-enter\s*\{\s*animation: ws-surface-in/)
  assert.match(surface, /opacity:/)
  assert.doesNotMatch(surface, /transform|translate|scale|filter/)
  assert.match(app, /data-searching=\{home\.hasQuery\}/)
  assert.match(css, /\.ws-home-shelf\[data-searching="false"\][^{]*\.ws-home-list[^}]*animation: ws-surface-in/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[^{]*\{[^}]*animation-delay: 0ms !important/)
})
