import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export function createSelectionController({ isolateSelection = false, selectionFile = null } = {}) {
  if (!isolateSelection) return null
  let selectedId = null
  if (selectionFile) {
    try {
      const saved = JSON.parse(readFileSync(selectionFile, 'utf8'))
      if (typeof saved?.currentId === 'string' && saved.currentId.trim()) selectedId = saved.currentId.trim()
    } catch {}
  }
  const persist = () => {
    if (!selectionFile) return
    try {
      mkdirSync(dirname(selectionFile), { recursive: true })
      writeFileSync(selectionFile, JSON.stringify({ currentId: selectedId }), 'utf8')
    } catch {}
  }
  return {
    get(state) {
      if (selectedId && state.articles.some(a => a.id === selectedId && !a.archivedAt)) return selectedId
      return state.currentId ?? null
    },
    set(id) {
      selectedId = typeof id === 'string' && id.trim() ? id.trim() : null
      persist()
    },
    clearIf(id) {
      if (selectedId === id) {
        selectedId = null
        persist()
      }
    },
  }
}
