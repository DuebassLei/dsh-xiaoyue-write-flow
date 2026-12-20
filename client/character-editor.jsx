import React from 'react'
import { confirmAction, postJson } from './state.js'

const referenceTypes = { front: '正面', side: '侧面', back: '背面', expression: '表情', pose: '姿势', outfit: '服装', turnaround: '三视图', standard: '标准' }
const lockNames = { appearance: '外貌', outfit: '服装', palette: '配色', personality: '性格' }
const generationNames = { card: 'AI 角色卡', turnaround: '三视图', expression: '表情图' }
const maxReferences = 6

function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error(`无法读取图片：${file.name}`))
    reader.readAsDataURL(file)
  })
}

function UploadButton({ children, multiple = false, disabled, onUpload }) {
  const input = React.useRef(null)
  return <>
    <button type="button" className="ws-btn ws-btn-line" disabled={disabled} onClick={() => input.current.click()}>{children}</button>
    <input type="file" hidden ref={input} accept="image/png,image/jpeg,image/webp" multiple={multiple} onChange={event => {
      const files = Array.from(event.target.files)
      event.target.value = ''
      if (files.length) onUpload(files, multiple)
    }} />
  </>
}

export function CharacterEditor({ initial, library = [], recipe, onSave, onClose, brief = '' }) {
  const [draft, setDraft] = React.useState(initial)
  const [tags, setTags] = React.useState(() => initial.tags.join('、'))
  const [prompt, setPrompt] = React.useState(brief || '')
  const [versionIndex, setVersionIndex] = React.useState('')
  const [busy, setBusy] = React.useState('')
  const [error, setError] = React.useState('')
  const { references, relations, versions, refDataUrl } = draft
  const compared = versions[versionIndex]
  const targets = library.filter(item => item.id && item.id !== draft.id)
  const full = references.length >= maxReferences
  const character = { ...draft, key: initial.key, tags: [...new Set(tags.split(/[、,，]/).map(tag => tag.trim()).filter(Boolean))].slice(0, 12) }
  delete character.versions

  function patch(changes) {
    setDraft(prev => ({ ...prev, ...changes }))
    setError('')
  }

  function updateItem(key, index, changes) {
    patch({ [key]: draft[key].map((item, i) => i === index ? { ...item, ...changes } : item) })
  }

  async function run(status, action) {
    if (busy) return
    setBusy(status)
    setError('')
    try { await action() }
    catch (err) { setError(err?.message || '操作失败，请重试') }
    finally { setBusy('') }
  }

  function upload(files, multiple) {
    if (multiple && files.length + references.length > maxReferences) return setError(`还可添加 ${maxReferences - references.length} 张参考图，请重新选择`)
    if (files.some(file => !/^image\/(png|jpeg|webp)$/i.test(file.type) || file.size > 24 * 1024 * 1024)) return setError('图片仅支持 24MB 以内的 PNG、JPEG 或 WebP')
    run('正在读取图片…', async () => {
      const images = await Promise.all(files.map(readImage))
      if (!multiple) return patch({ refDataUrl: images[0] })
      patch({ references: [...references, ...images.map((url, i) => ({ type: 'front', label: files[i].name.slice(0, 80), refDataUrl: url }))] })
    })
  }

  function generate(kind) {
    const title = generationNames[kind]
    const card = kind === 'card'
    run(`正在生成${title}…`, async () => {
      const impact = card ? '会改写当前角色卡的文字设定' : '会新增 1 张参考图'
      if (!await confirmAction(`生成${title}将调用${card ? '文本' : '绘图'}模型${refDataUrl ? '并发送当前标准图' : ''}，可能产生费用。结果${impact}，确认保存前仅保留在草稿中。`, { title: `生成${title}`, confirmText: '确认生成' })) return
      const { name, identity, description, personality, outfit, palette, notes, role, category, tags } = character
      const result = await postJson('studio/character/generate', {
        kind, brief: prompt, recipe: { provider: recipe?.provider, model: recipe?.model, resolution: recipe?.resolution, style: recipe?.style },
        character: { name, identity, description, personality, outfit, palette, notes, role, category, tags, refDataUrl },
      })
      if (card) {
        if (!result?.character) throw new Error('未返回角色卡，请重试')
        const changes = {}
        for (const key of ['name', 'identity', 'description', 'personality', 'outfit', 'palette', 'notes', 'role', 'category']) {
          if (result.character[key]) changes[key] = result.character[key]
        }
        if (result.character.tags?.length) setTags(result.character.tags.join('、'))
        patch(changes)
      } else {
        if (!result?.refDataUrl) throw new Error('未返回图片，请重试')
        patch({ references: [...references, { type: kind, label: title, refDataUrl: result.refDataUrl }] })
      }
    })
  }

  function save(event) {
    event.preventDefault()
    if (!draft.name.trim() || !draft.description.trim()) return setError('请填写角色名称和稳定特征')
    if (relations.some(item => !item.targetId || !item.label.trim())) return setError('请补全角色关系或删除空行')
    run('正在保存…', () => onSave(character))
  }

  function field(key, title, maxLength, placeholder, rows) {
    const Input = rows ? 'textarea' : 'input'
    return <label><span>{title}</span><Input className="ws-studio-input" required={key === 'name' || key === 'description'} rows={rows} maxLength={maxLength} placeholder={placeholder} value={draft[key] || ''} onChange={event => patch({ [key]: event.target.value })} /></label>
  }

  return (
    <div className="ws-studio-modal-mask ws-character-mask" role="presentation" onClick={event => { if (!busy && event.target === event.currentTarget) onClose() }}>
      <form className="ws-studio-modal ws-character-editor" role="dialog" aria-modal="true" aria-label={draft.id ? '编辑角色' : '新建角色'} onSubmit={save} onKeyDown={event => { if (!busy && event.key === 'Escape') onClose() }}>
        <header className="ws-studio-modal-head">
          <h3>{draft.id ? '编辑角色' : '新建角色'}</h3>
          <button type="button" className="ws-btn ws-btn-line" disabled={!!busy} onClick={onClose}>关闭</button>
        </header>
        <div className={`ws-character-scroll${busy ? ' is-busy' : ''}`} aria-busy={!!busy}>
          <div className="ws-character-tools">
            <input autoFocus className="ws-studio-input" aria-label="角色创意" value={prompt} placeholder="描述角色或故事背景，辅助 AI 生成" onChange={event => setPrompt(event.target.value)} />
            {Object.entries(generationNames).map(([kind, title]) => <button type="button" key={kind} className="ws-btn ws-btn-line" disabled={kind !== 'card' && full} onClick={() => generate(kind)}>生成{title}</button>)}
          </div>
          <div className="ws-character-columns">
            <section className="ws-character-art">
              <div className="ws-character-row">
                <strong>标准图</strong>
                {versions.length > 0 && <select aria-label="对比历史标准图" className="ws-studio-input" value={versionIndex} onChange={event => setVersionIndex(event.target.value)}>
                  <option value="">对比历史版本</option>
                  {versions.map((version, i) => <option key={i} value={i}>版本 {i + 1} · {new Date(version.at).toLocaleString()}</option>)}
                </select>}
              </div>
              <div className="ws-character-comparison">
                <div>{refDataUrl ? <img src={refDataUrl} alt="当前标准图" /> : <span>{draft.name.slice(0, 1) || '暂无标准图'}</span>}{compared && '当前草稿'}</div>
                {compared && <div><img src={compared.refDataUrl} alt="历史标准图" />历史版本 {Number(versionIndex) + 1}</div>}
              </div>
              <div className="ws-character-tools">
                <UploadButton onUpload={upload}>{refDataUrl ? '替换标准图' : '上传标准图'}</UploadButton>
                {refDataUrl && <button type="button" className="ws-btn ws-btn-line" onClick={() => patch({ refDataUrl: '' })}>移除标准图</button>}
                {compared && <button type="button" className="ws-btn ws-btn-line" disabled={refDataUrl === compared.refDataUrl} onClick={() => patch({ refDataUrl: compared.refDataUrl })}>恢复此版本</button>}
              </div>
              <div className="ws-character-row">
                <strong>参考图 · {references.length}/{maxReferences}</strong>
                <UploadButton multiple disabled={full} onUpload={upload}>上传参考图</UploadButton>
              </div>
              {full && <small>参考图已满，删除后可继续上传或生成。</small>}
              <div className="ws-character-gallery">
                {references.map((item, i) => <div key={i}>
                  <img src={item.refDataUrl} alt={item.label || referenceTypes[item.type]} />
                  <select className="ws-studio-input" aria-label={`参考图 ${i + 1} 类型`} value={item.type} onChange={event => updateItem('references', i, { type: event.target.value })}>
                    {Object.entries(referenceTypes).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
                  </select>
                  <input className="ws-studio-input" aria-label={`参考图 ${i + 1} 说明`} placeholder="图片说明" maxLength={80} value={item.label} onChange={event => updateItem('references', i, { label: event.target.value })} />
                  <div className="ws-character-tools">
                    <button type="button" className="ws-btn ws-btn-line" disabled={refDataUrl === item.refDataUrl} onClick={() => patch({ refDataUrl: item.refDataUrl })}>{refDataUrl === item.refDataUrl ? '当前标准' : '设为标准'}</button>
                    <button type="button" className="ws-btn ws-btn-line" onClick={() => patch({ references: references.filter((_, index) => index !== i) })}>删除</button>
                  </div>
                </div>)}
              </div>
            </section>
            <section className="ws-studio-character-edit-fields">
              <div className="ws-studio-character-edit-grid">
                {field('name', '角色名称', 60, '必填')}
                {field('identity', '身份定位', 120, '如：咖啡店老板')}
                <label><span>角色定位</span><select className="ws-studio-input" value={draft.role} onChange={event => patch({ role: event.target.value })}><option value="protagonist">主角</option><option value="supporting">配角</option><option value="background">背景角色</option></select></label>
                {field('category', '角色分类', 40, '如：儿童故事 / 品牌 IP')}
              </div>
              <label><span>角色标签</span><input className="ws-studio-input" maxLength={240} placeholder="用顿号或逗号分隔，最多 12 个" value={tags} onChange={event => setTags(event.target.value)} /></label>
              {field('description', '稳定特征', 400, '必填，描述脸型、发型、年龄感等', 3)}
              {field('personality', '性格', 300, '如：慢热、好奇，习惯先观察再行动')}
              <div className="ws-studio-character-edit-grid">
                {field('outfit', '固定服装', 300, '如：黄色雨衣、红色围巾')}
                {field('palette', '固定配色', 120, '如：暖黄 + 森林绿')}
              </div>
              <div className="ws-studio-character-locks">
                <span>生成时锁定</span>
                {Object.entries(lockNames).map(([key, label]) => <label key={key}><input type="checkbox" checked={draft.locks[key]} onChange={event => patch({ locks: { ...draft.locks, [key]: event.target.checked } })} />{label}</label>)}
              </div>
              {field('notes', '创作备注', 300, '动作、表情或使用时的注意事项', 2)}
              <div className="ws-character-row">
                <strong>角色关系</strong>
                {targets.length ? <button type="button" className="ws-btn ws-btn-line" disabled={relations.length >= 20} onClick={() => patch({ relations: [...relations, { targetId: '', label: '' }] })}>添加关系</button> : <small>暂无其他角色可关联</small>}
              </div>
              {relations.map((item, i) => <div className="ws-character-relation" key={i}>
                <select required className="ws-studio-input" aria-label={`关联角色 ${i + 1}`} value={item.targetId} onChange={event => updateItem('relations', i, { targetId: event.target.value })}>
                  <option value="">选择角色</option>
                  {item.targetId && !targets.some(target => target.id === item.targetId) && <option value={item.targetId}>失效角色</option>}
                  {targets.map(target => <option key={target.id} value={target.id}>{target.name}</option>)}
                </select>
                <input required className="ws-studio-input" aria-label={`关系 ${i + 1}`} maxLength={80} placeholder="如：同学" value={item.label} onChange={event => updateItem('relations', i, { label: event.target.value })} />
                <button type="button" className="ws-btn ws-btn-line" onClick={() => patch({ relations: relations.filter((_, index) => index !== i) })}>删除</button>
              </div>)}
            </section>
          </div>
        </div>
        <footer className="ws-studio-modal-foot">
          {error ? <span role="alert">{error}</span> : <span className="ws-muted ws-small" role="status">{busy || '生成和恢复仅更新草稿，保存角色后生效。'}</span>}
          <div>
            <button type="button" className="ws-btn ws-btn-line" disabled={!!busy} onClick={onClose}>取消</button>
            <button type="submit" className="ws-btn is-primary" disabled={!!busy}>保存角色</button>
          </div>
        </footer>
      </form>
    </div>
  )
}
