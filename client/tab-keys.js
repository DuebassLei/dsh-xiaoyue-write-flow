// 方向键只移动焦点，Enter / 空格确认，避免浏览标签时触发写入或生成。
export function focusTabByKey(event) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const tabs = [...event.currentTarget.querySelectorAll(':scope > [role="tab"]:not(:disabled):not([aria-disabled="true"]):not([hidden])')]
  const index = tabs.indexOf(event.target)
  if (index < 0) return
  event.preventDefault()
  const next = { Home: 0, End: tabs.length - 1, ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length }
  tabs[next[event.key]].focus()
}
