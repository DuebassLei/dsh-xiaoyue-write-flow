import React from 'react'
import { loadBrowserImage } from './image-input.js'
import { promptApi, resolvePrompt, variableNames } from './prompt-api.js'

const types = { full: '完整提示词', template: '风格模板', fragment: '补充片段' }
const sources = { generated: '试生成', upload: '本地上传', history: '图室历史' }
const line = 'ws-btn ws-btn-line'
const primary = 'ws-btn ws-btn-dark'

function activeVariables(item) {
  const known = new Map((item.variables || []).map(v => [v.name, v]))
  return variableNames(item.content).map(name => {
    const v = known.get(name)
    return { name, exampleValue: v?.exampleValue || '', defaultValue: v?.defaultValue || '', required: v?.required ?? true }
  })
}

function recipe(item) {
  return {
    content: (item.content || '').trim(), variables: activeVariables(item).map(v => ({
      ...v, defaultValue: v.defaultValue.trim(), exampleValue: v.exampleValue.trim(),
    })),
    model: item.model || '', ratio: item.ratio || '16:9', quality: item.quality || '2K',
  }
}

export function exampleStale(item) {
  return !!((item?.thumbDataUrl || item?.exampleDataUrl) && item.snapshot && item.snapshot !== JSON.stringify(recipe(item)))
}

function draft(item = {}) {
  const result = {
    name: '', type: 'full', notes: '', favorite: false, ...item, category: item.category || '未分类',
    ...recipe(item), tags: (item.tags || []).join('，'),
  }
  if (result.exampleDataUrl && !result.snapshot) result.snapshot = JSON.stringify(recipe(result))
  return result
}

async function thumbnail(src) {
  const img = await loadBrowserImage(src)
  const scale = Math.min(1, 300 / Math.max(img.width, img.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(img.width * scale))
  canvas.height = Math.max(1, Math.round(img.height * scale))
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.8)
}

function Modal({ title, close, children, small = false }) {
  const ref = React.useRef(null)
  React.useEffect(() => {
    const node = ref.current
    node.showModal()
    return () => node.close()
  }, [])
  return <dialog ref={ref} className={`ws-pe-dialog${small ? ' ws-pe-small' : ''}`} aria-label={title}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); close() }} onKeyDown={e => e.stopPropagation()}
    onClick={e => { e.stopPropagation(); if (e.target === ref.current) close() }}>
    <div className="ws-pe-frame">
      <div className="ws-pe-bar"><strong>{title}</strong><button type="button" className={line} onClick={close}>关闭</button></div>
      {children}
    </div>
  </dialog>
}

function InferPrompt({ item, apply, close }) {
  const [mode, setMode] = React.useState('full')
  const [loading, setLoading] = React.useState(false)
  const [result, setResult] = React.useState('')
  const [error, setError] = React.useState('')
  const [confirming, setConfirming] = React.useState(false)

  async function analyze() {
    setLoading(true)
    setError('')
    setResult('')
    try {
      const { prompt } = await promptApi('infer', { imageDataUrl: item.exampleDataUrl, mode })
      const text = (prompt || '').trim().replace(/^[ \t]*(?:`{3,}|~{3,})[^\r\n]*$/gm, '').trim()
      if (!text) throw new Error('未得到提示词，请重新分析。')
      setResult(text)
    } catch (err) {
      setError(/[\u4e00-\u9fff]/.test(err.message) ? err.message : '图片分析失败，请检查模型配置后重试。')
    } finally { setLoading(false) }
  }
  function fill(append) {
    const content = append && item.content ? `${item.content}\n\n${result}` : result
    if (content.length > 100000) return setError('正文不能超过 100000 字，请缩短后重试。')
    if (!append && !confirming) {
      setError('')
      return setConfirming(true)
    }
    apply(content)
  }

  return <div className="ws-pe-confirm ws-pe-infer">
    <div className="ws-pe-inline">
      <select aria-label="反推模式" disabled={loading || confirming} value={mode} onChange={e => { setMode(e.target.value); setResult(''); setError('') }}>
        <option value="full">完整提示词</option><option value="style">仅画风</option>
        <option value="composition">仅构图</option><option value="subject">主体场景</option>
      </select>
      <button type="button" className={primary} disabled={loading || confirming} onClick={analyze}>{loading ? '分析中…' : result ? '重新分析' : '开始分析'}</button>
    </div>
    {result ? <label>反推结果 · {result.length} 字<textarea readOnly rows={8} value={result} /></label>
      : <span role="status">{loading ? '正在分析示例图…' : '将把当前示例图发送给视觉模型分析，可能产生调用费用。'}</span>}
    {error && <span className="ws-pe-error" role="alert">{error}</span>}
    {confirming && <span className="ws-pe-warning" role="alert">确定用反推结果覆盖当前正文？此操作不会自动保存。</span>}
    <div className="ws-pe-inline ws-pe-infer-actions">
      <button type="button" className={line} onClick={confirming ? () => setConfirming(false) : close}>取消</button>
      {result && !confirming && <button type="button" className={line} onClick={() => fill(true)}>追加到正文</button>}
      {result && <button type="button" className={primary} onClick={() => fill(false)}>{confirming ? '确认替换' : '替换当前正文'}</button>}
    </div>
  </div>
}

function Options({ list, value }) {
  const items = list.map(x => typeof x === 'string' ? { id: x } : x)
  if (value && !items.some(x => x.id === value)) items.unshift({ id: value })
  return items.map(x => <option key={x.id} value={x.id}>{x.label || x.id}</option>)
}

export function PromptEditor({ initial, categories = [], onClose, onSaved, onCategories }) {
  const [base, setBase] = React.useState(() => draft(initial))
  const [item, setItem] = React.useState(base)
  const [options, setOptions] = React.useState({})
  const [tests, setTests] = React.useState([])
  const [popup, setPopup] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [error, setError] = React.useState('')
  const [saved, setSaved] = React.useState(false)
  const [side, setSide] = React.useState('edit')
  const editor = React.useRef(null)
  const upload = React.useRef(null)
  React.useEffect(() => {
    promptApi('state').then(data => setOptions(data.options || {})).catch(() => setOptions({}))
  }, [])

  const current = recipe(item)
  const values = Object.fromEntries(current.variables.map(v => [v.name, v.exampleValue || v.defaultValue]))
  const missing = current.variables.filter(v => v.required && !values[v.name]).map(v => v.name)
  const preview = resolvePrompt(current.content, values)
  const dirty = Object.keys(item).some(key => key === 'variables'
    ? JSON.stringify(item.variables) !== JSON.stringify(base.variables) : item[key] !== base[key])
  const models = [...(options.models || [])]
  const compat = options.configuredModels?.['openai-compat']
  if (compat && !models.some(m => m.provider === 'openai-compat' && m.id === compat)) models.push({ provider: 'openai-compat', id: compat })
  const modelChoices = models.map(m => ({ id: `${m.provider}:${m.id}`, label: `${options.providers?.find(p => p.id === m.provider)?.name || m.provider} · ${m.name || m.id}` }))

  function patch(change) {
    setItem(prev => ({ ...prev, ...change }))
    setError('')
    setSaved(false)
  }
  function field(key) {
    return { value: item[key], onChange: e => patch({ [key]: e.target.value }) }
  }
  function contentChange(content, added) {
    const variables = activeVariables({ content, variables: added ? [...item.variables, added] : item.variables })
    patch({ content, variables, ...(variables.length && item.type === 'full' ? { type: 'template' } : {}) })
  }
  function changeVariable(name, change) {
    patch({ variables: item.variables.map(v => v.name === name ? { ...v, ...change } : v) })
  }
  function openVariable() {
    const { selectionStart: start, selectionEnd: end } = editor.current
    setPopup({ title: start === end ? '插入变量' : '将选中文字转为变量', kind: 'variable', start, end, text: '', example: item.content.slice(start, end) })
  }
  function insertVariable(name) {
    const { start, end, example } = popup
    const token = `{{${name}}}`
    const content = item.content.slice(0, start) + token + item.content.slice(end)
    contentChange(content, item.variables.some(v => v.name === name) ? null : { name, exampleValue: example })
    setPopup(null)
    requestAnimationFrame(() => {
      editor.current?.focus()
      editor.current?.setSelectionRange(start + token.length, start + token.length)
    })
  }
  function close() {
    if (busy && busy !== 'generate') return
    if (dirty || tests.length || busy) setPopup({ kind: 'discard', title: '关闭编辑器？', message: [dirty && '未保存的修改会丢失。', tests.length > 0 && '临时试图记录将清空。', busy && '试生成仍在进行，关闭不会取消费用。'].filter(Boolean).join('') })
    else onClose()
  }
  async function run(action, task) {
    if (busy) return
    setError('')
    setBusy(action)
    try { await task() } catch (err) {
      const hint = action === 'generate' ? '试生成失败，请检查模型配置后重试。原示例图已保留。' : '操作失败，请检查输入和服务状态后重试。'
      setError((err.status === 400 || action === 'upload') && /[\u4e00-\u9fff]/.test(err.message) ? err.message : hint)
    }
    finally { setBusy('') }
  }
  function save(closeAfter, copyName) {
    if (!item.name.trim() && !copyName) return setError('请填写提示词名称')
    if (!current.content) return setError('请填写提示词正文')
    if (item.name.trim().length > 120 && !copyName) return setError('提示词名称请控制在 120 字以内')
    const tags = [...new Set(item.tags.split(/[,，、\n]/).map(t => t.trim()).filter(Boolean))]
    if (tags.length > 30 || tags.some(tag => tag.length > 40)) return setError('最多 30 个标签，每个标签不超过 40 字')
    if (current.variables.length > 100 || current.variables.some(v => v.name.length > 100 || v.exampleValue.length > 1000 || v.defaultValue.length > 1000)) {
      return setError('最多支持 100 个变量，名称限 100 字，默认值和示例值限 1000 字')
    }
    run('save', async () => {
      const payload = { ...item, ...current, name: copyName || item.name.trim(), tags }
      if (copyName) {
        for (const key of ['id', 'createdAt', 'updatedAt', 'usageCount']) delete payload[key]
      }
      if (payload.exampleDataUrl && !payload.thumbDataUrl) payload.thumbDataUrl = await thumbnail(payload.exampleDataUrl)
      const { item: result } = await promptApi('save', payload)
      const next = draft({ ...payload, ...result, exampleDataUrl: result.exampleDataUrl || payload.exampleDataUrl })
      setItem(next)
      setBase(next)
      setSaved(true)
      onSaved(result, closeAfter)
    })
  }
  function choose(dataUrl, source, snapshot = current) {
    patch({ exampleDataUrl: dataUrl, thumbDataUrl: '', exampleSource: source, snapshot: JSON.stringify(snapshot) })
  }
  function uploadImage(file) {
    if (!file) return
    run('upload', async () => {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('请选择 JPG、PNG 或 WebP 图片')
      if (file.size > 12 * 1024 * 1024) throw new Error('请选择 12 MB 以内的图片')
      const url = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result)
        reader.onerror = () => reject(new Error('图片读取失败'))
        reader.readAsDataURL(file)
      })
      await loadBrowserImage(url)
      choose(url, 'upload')
    })
  }
  function generate() {
    run('generate', async () => {
      const { model, ratio, quality } = current
      const { dataUrl } = await promptApi('generate', { prompt: preview, model, ratio, quality })
      setTests(prev => [{ dataUrl, snapshot: current, type: item.type, prompt: preview }, ...prev])
      if (!item.exampleDataUrl) choose(dataUrl, 'generated', current)
    })
  }
  function enlarge(url) { setPopup({ kind: 'image', title: '查看大图', url }) }
  function confirmPopup() {
    const { kind, text } = popup
    const name = text?.trim()
    if (kind === 'variable') return insertVariable(name)
    setPopup(null)
    if (kind === 'discard') onClose()
    if (kind === 'copy') save(false, name)
    if (kind === 'generate') generate()
    if (kind === 'category') run('category', async () => {
      await promptApi('categories', { action: 'add', name })
      patch({ category: name })
      onCategories()
    })
    if (kind === 'delete') run('delete', async () => {
      await promptApi('delete', { id: item.id })
      onSaved(null, true)
    })
  }

  return <Modal title={item.id ? '编辑提示词' : '新建提示词'} close={close}>
    <div className="ws-pe-tabs">
      <button className="ws-prep-small-btn" aria-pressed={side === 'edit'} onClick={() => setSide('edit')}>提示词编辑</button>
      <button className="ws-prep-small-btn" aria-pressed={side === 'test'} onClick={() => setSide('test')}>示例图测试</button>
    </div>
    <div className="ws-pe-body" data-side={side} inert={busy && busy !== 'generate' ? '' : undefined}>
      <div className="ws-pe-side">
        <div className="ws-pe-pair">
          <label>名称<input maxLength={120} {...field('name')} placeholder="给提示词起个名字" /></label>
          <label>类型<select {...field('type')}>{Object.entries(types).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        </div>
        <div className="ws-pe-pair">
          <label>分类<span className="ws-pe-inline"><select {...field('category')}><Options list={[...new Set(['未分类', ...categories.filter(Boolean)])]} value={item.category} /></select>
            <button type="button" className={line} disabled={!!busy} onClick={() => setPopup({ kind: 'category', title: '新建分类', text: '' })}>新建</button></span></label>
          <label>标签<input {...field('tags')} placeholder="用逗号分隔" /></label>
        </div>
        <div>
          <div className="ws-pe-row"><strong>提示词正文 · {item.content.length} 字</strong><button type="button" className={line} onClick={openVariable}>插入变量 / 选中转变量</button></div>
          <textarea maxLength={100000} ref={editor} aria-label="提示词正文" rows={8} value={item.content} onChange={e => contentChange(e.target.value)} placeholder="输入提示词，用 {{主体}} 标记可替换的内容。" />
        </div>
        {!!item.variables.length && <div className="ws-pe-variables">
          <strong>变量配置 · {item.variables.length}</strong>
          {item.variables.map(v => <div className="ws-pe-variable" key={v.name}>
            <span title={v.name}>{v.name}</span>
            <input placeholder="默认值" aria-label={`${v.name}默认值`} value={v.defaultValue} onChange={e => changeVariable(v.name, { defaultValue: e.target.value })} />
            <input placeholder="示例值" aria-label={`${v.name}示例值`} value={v.exampleValue} onChange={e => changeVariable(v.name, { exampleValue: e.target.value })} />
            <label className="ws-pe-inline"><input type="checkbox" checked={v.required} onChange={e => changeVariable(v.name, { required: e.target.checked })} />必填</label>
          </div>)}
        </div>}
        <details open={item.variables.length > 0} className="ws-pe-preview"><summary>实际提示词预览 · 示例值优先</summary><div>{preview || '暂无内容'}</div></details>
        <label>备注<textarea maxLength={5000} rows={2} {...field('notes')} placeholder="适用场景、使用技巧等" /></label>
      </div>
      <div className="ws-pe-side ws-pe-studio">
        <div className="ws-pe-row"><strong>示例图{item.exampleDataUrl && sources[item.exampleSource] ? ` · ${sources[item.exampleSource]}` : ''}</strong>
          <div className="ws-pe-inline">
            <input hidden ref={upload} type="file" accept="image/png,image/jpeg,image/webp" onChange={e => { uploadImage(e.target.files[0]); e.target.value = '' }} />
            <button type="button" className={line} disabled={!!busy} onClick={() => upload.current.click()}>上传图片</button>
            <button type="button" className={line} disabled={!!busy} onClick={() => run('history', async () => {
              const { items } = await promptApi('history')
              setPopup({ kind: 'history', title: '从图室历史选择示例图', items })
            })}>{busy === 'history' ? '读取中…' : '从历史选图'}</button>
            <button type="button" className={line} disabled={!!busy} title={item.exampleDataUrl ? '分析当前示例图' : '请先上传示例图'}
              onClick={() => item.exampleDataUrl ? setPopup({ kind: 'infer', title: '图片反推提示词' }) : setError('请先上传示例图，或从历史选图。')}>图片反推提示词</button>
          </div>
        </div>
        <button type="button" className="ws-pe-image" disabled={!item.exampleDataUrl && !!busy} onClick={() => item.exampleDataUrl ? enlarge(item.exampleDataUrl) : upload.current.click()}>
          {item.exampleDataUrl ? <img src={item.exampleDataUrl} alt="示例图，点击查看大图" /> : <span>点击上传示例图<br />也可以试生成一张图片</span>}
        </button>
        {item.exampleDataUrl && <div className="ws-pe-row"><span className={exampleStale(item) ? 'ws-pe-warning' : ''}>{exampleStale(item) ? '提示词或参数已变更，示例图可能已过期' : '点击图片查看大图'}</span>
          <button type="button" className={line} disabled={!!busy} onClick={() => patch({ exampleDataUrl: '', thumbDataUrl: '', snapshot: '' })}>移除示例图</button>
          {item.exampleDataUrl !== base.exampleDataUrl && <button type="button" className={line} onClick={() => patch({ exampleDataUrl: base.exampleDataUrl, thumbDataUrl: base.thumbDataUrl, snapshot: base.snapshot, exampleSource: base.exampleSource })}>撤销换图</button>}</div>}
        <div className="ws-pe-settings">
          <label>模型<select {...field('model')}><option value="">图室默认模型</option><Options list={modelChoices} value={item.model} /></select></label>
          <label>比例<select {...field('ratio')}><Options list={options.ratios || ['1:1', '3:4', '4:3', '16:9', '9:16']} value={item.ratio} /></select></label>
          <label>清晰度<select {...field('quality')}><Options list={options.resolutions || ['1K', '1.5K', '2K']} value={item.quality} /></select></label>
        </div>
        {!!missing.length && <span className="ws-pe-warning">试生成前请补充示例值或默认值：{missing.join('、')}</span>}
        <button type="button" className={primary} disabled={!!busy || !preview.trim() || !!missing.length} onClick={() => setPopup({ kind: 'generate', title: '试生成一张图片？', message: `将按当前预览内容生成 ${item.ratio} · ${item.quality} 图片，可能产生调用费用。` })}>{busy === 'generate' ? '正在试生成…' : '试生成一张'}</button>
        <div className="ws-pe-row"><strong>试生成记录 · {tests.length}</strong><span>仅本次编辑保留</span></div>
        {tests.map((test, index) => <div className="ws-pe-test" key={tests.length - index}>
          <button type="button" className="ws-pe-image" onClick={() => enlarge(test.dataUrl)}><img src={test.dataUrl} alt={`试生成 ${tests.length - index}，查看大图`} /></button>
          <div><span title={test.prompt}>{test.prompt}</span><div className="ws-pe-inline">
            <button type="button" className={line} onClick={() => patch({ ...test.snapshot, type: test.type })}>恢复参数和正文</button>
            <button type="button" className={line} onClick={() => setTests(prev => prev.filter(entry => entry !== test))}>移除记录</button>
            <button type="button" className={line} disabled={item.exampleDataUrl === test.dataUrl && item.snapshot === JSON.stringify(test.snapshot)} onClick={() => choose(test.dataUrl, 'generated', test.snapshot)}>{item.exampleDataUrl === test.dataUrl && item.snapshot === JSON.stringify(test.snapshot) ? '已选用' : '设为示例'}</button>
          </div></div>
        </div>)}
      </div>
    </div>
    {error && <div className="ws-pe-error" role="alert">{error}</div>}
    <div className="ws-pe-footer">
      {item.id && <button type="button" className={`${line} ws-pe-danger`} disabled={!!busy} onClick={() => setPopup({ kind: 'delete', title: '删除提示词？', message: `将永久删除「${base.name}」及其示例图。此操作不可撤销。` })}>删除</button>}
      <span role="status">{dirty ? '未保存' : saved ? '已保存' : ''}</span>
      {item.id && <button type="button" className={line} disabled={!!busy} onClick={() => setPopup({ kind: 'copy', title: '另存为新提示词', text: `${item.name} 副本` })}>另存为</button>}
      <button type="button" className={line} disabled={!!busy} onClick={() => save(false)}>保存并继续编辑</button>
      <button type="button" className={primary} disabled={!!busy} onClick={() => save(true)}>{busy === 'save' ? '保存中…' : '保存并关闭'}</button>
    </div>
    {popup && <Modal title={popup.title} close={() => setPopup(null)} small={!['history', 'image'].includes(popup.kind)}>
      {popup.kind === 'infer' ? <InferPrompt item={item} close={() => setPopup(null)} apply={content => {
        patch({ content })
        setPopup(null)
        setSide('edit')
        requestAnimationFrame(() => editor.current?.focus())
      }} /> : popup.kind === 'image' ? <img className="ws-pe-large" src={popup.url} alt="大图预览" /> : popup.kind === 'history' ? <div className="ws-pe-history">
        {!popup.items.length && <span>图室还没有可用的历史图片</span>}
        {popup.items.map((entry, index) => <button type="button" key={index} title={entry.prompt} onClick={() => { choose(entry.dataUrl, 'history'); setPopup(null) }}>
          <img loading="lazy" src={entry.dataUrl} alt="" />{entry.name || `历史图片 ${index + 1}`}
        </button>)}
      </div> : <form className="ws-pe-confirm" onSubmit={e => { e.preventDefault(); confirmPopup() }}>
        {popup.message}
        {popup.text !== undefined && <input required maxLength={popup.kind === 'category' ? 80 : popup.kind === 'variable' ? 100 : 120} aria-label={popup.title} placeholder={popup.kind === 'variable' ? '变量名，不含花括号' : '请输入名称'} value={popup.text} onChange={e => setPopup({ ...popup, text: e.target.value })} />}
        {popup.example && <span>选中文字将作为新变量的示例值：{popup.example}</span>}
        <div className="ws-pe-inline"><button type="button" className={line} onClick={() => setPopup(null)}>取消</button>
          <button type="submit" className={primary} disabled={popup.text !== undefined && (!popup.text.trim() || (popup.kind === 'variable' && /[{}]/.test(popup.text)))}>{{ discard: '放弃并关闭', delete: '确认删除', generate: '确认生成' }[popup.kind] || '确定'}</button></div>
      </form>}
    </Modal>}
  </Modal>
}
