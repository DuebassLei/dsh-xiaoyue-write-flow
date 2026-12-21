// 把扁平的大纲条目组装成可折叠的层级树，编辑态大纲和预览目录共用。
export function buildOutlineTree(entries, keyOf = entry => entry.index ?? entry.id) {
  const roots = []
  const stack = []
  for (const entry of entries) {
    const node = { ...entry, key: keyOf(entry), children: [] }
    while (stack.length && stack[stack.length - 1].level >= node.level) stack.pop()
    if (stack.length) stack[stack.length - 1].children.push(node)
    else roots.push(node)
    stack.push(node)
  }
  return roots
}

export function visibleOutlineRows(tree, collapsed) {
  const rows = []
  const walk = (nodes, depth) => {
    for (const node of nodes) {
      const hasChildren = node.children.length > 0
      const open = !collapsed.has(node.key)
      rows.push({ node, depth, hasChildren, open })
      if (hasChildren && open) walk(node.children, depth + 1)
    }
  }
  walk(tree, 0)
  return rows
}
