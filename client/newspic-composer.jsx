import React from 'react'
import { apiUrl } from './runtime.js'
import { hasInput } from './newspic-home-model.js'
import { parsePromptSegments, trayRefs } from './newspic-materials.js'
import { NewspicMentionEditor } from './newspic-mention-editor.jsx'

const PLACEHOLDER = '输入一句想法、粘贴截图，或输入 @ 引用备稿与文章…'
// 快速插入的示例话术：覆盖教程拆解、清单盘点、对比评测、金句海报、复盘总结等常见内容型
const SAMPLE_PROMPTS = [
  { label: '教程拆解', text: '把「新手 3 步跑通 n8n 自动化」拆成 6 页公众号贴图，每页一个核心动作' },
  { label: '清单盘点', text: '整理「远程办公提效 10 个工具」为 8 页清单式贴图，每页一个工具加一句点评' },
  { label: '对比评测', text: '把「Notion 与飞书文档对比」做成 6 页对比贴图，按功能、协作、价格逐页展开' },
  { label: '金句海报', text: '把「慢慢来，比较快」这句感悟扩写成 5 页金句海报，每页一句话配场景注解' },
  { label: '复盘总结', text: '把「本季度运营复盘」拆成 6 页贴图：目标回顾、关键数据、三个亮点、两个不足、下季计划' },
]
const ROLE_LABELS = { content: '资料', original: '原图', style: '风格', fixed: '固定' }
const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,.md,.markdown,.txt,.pdf,.docx'
const PAGE_COUNT_OPTIONS = [
  { value: 'auto', label: '自动', title: '按内容自动决定 5–8 页' },
  { value: '6', label: '6 页', title: '固定生成 6 页' },
  { value: '8', label: '8 页', title: '固定生成 8 页' },
]

function refLabel(ref) {
  if (ref?.kind === 'article') return '稿面'
  const role = (ref?.roles ?? [])[0]
  return ROLE_LABELS[role] || '素材'
}

function isImageRef(ref) {
  return Boolean(ref?.hash && /^image\//i.test(ref?.mimeType || ''))
}

export function NewspicQuickbar({ prompt, refsCount = 0, onExpand }) {
  const preview = prompt.trim()
    ? prompt.trim().replace(/\s+/g, ' ').slice(0, 56)
    : refsCount > 0
      ? `已添加 ${refsCount} 份素材，点击展开继续创作`
      : '输入一句想法、粘贴截图或 @ 引用备稿与文章…'

  return (
    <button type="button" className="ws-newspic-quickbar" onClick={onExpand}>
      <span className="ws-newspic-quickbar-lead">
        <svg width="15" height="15" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path d="M9 3.5V14.5M3.5 9H14.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
        <span className="ws-newspic-quickbar-text">{preview}</span>
      </span>
      <span className="ws-newspic-quickbar-cta">回到创作台</span>
    </button>
  )
}

export function NewspicComposer({
  prompt,
  onPromptChange,
  refs = [],
  onAddFiles,
  onRemoveRef,
  uploading = false,
  dragging = false,
  pageCount,
  onPageCountChange,
  collapsed = false,
  onExpand,
  saveState,
  saveError,
  onRetrySave,
  editorRef,
  selectionRef,
  onCaretChange,
  composing = false,
  onFocusChange,
  onComposingChange,
  onEditorKeyDown,
  onChipOpen,
  onUndo,
  onRedo,
  showSample = false,
  brandSlot = null,
  actionsSlot = null,
  extraSlot = null,
}) {
  if (collapsed) {
    return <NewspicQuickbar prompt={prompt} refsCount={refs.length} onExpand={onExpand} />
  }
  // 正文里已有胶囊的稿面 / 备稿不在托盘重复；图片要缩略图、上传文件没有胶囊，照旧显示
  const tray = trayRefs(refs, parsePromptSegments(prompt, refs))

  return (
    <section
      className={`ws-newspic-composer${dragging ? ' is-dragging' : ''}`}
      aria-label="贴图创作台"
    >
      {dragging ? (
        <div className="ws-newspic-drop-veil" aria-hidden="true">
          <div className="ws-newspic-drop-veil-inner">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
              <path d="M12 16V4M12 4L7.5 8.5M12 4L16.5 8.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M4 15.5V18A2 2 0 0 0 6 20H18A2 2 0 0 0 20 18V15.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
            <span>松开添加截图或参考文档</span>
          </div>
        </div>
      ) : null}

      <div className="ws-newspic-editor-zone">
        <NewspicMentionEditor
          ref={editorRef}
          value={prompt}
          refs={refs}
          placeholder={PLACEHOLDER}
          composing={composing}
          onChange={onPromptChange}
          onSelectionChange={caret => {
            if (selectionRef) selectionRef.current = caret
            onCaretChange?.(caret)
          }}
          onKeyDown={onEditorKeyDown}
          onPaste={files => onAddFiles?.(files)}
          onFocusChange={onFocusChange}
          onComposingChange={onComposingChange}
          onChipOpen={onChipOpen}
          onUndo={onUndo}
          onRedo={onRedo}
        />

        {tray.length > 0 ? (
          <div className="ws-newspic-refs" aria-label="已添加素材">
            {tray.map(ref => {
              const thumbSrc = isImageRef(ref) ? apiUrl(`newspic/assets?hash=${encodeURIComponent(ref.hash)}`) : ''
              return (
                <span
                  key={ref.id}
                  className={`ws-newspic-ref${thumbSrc ? ' has-thumb' : ''}${ref.parseError ? ' is-warn' : ''}`}
                  title={ref.parseError || ref.originalName || ref.id}
                >
                  {thumbSrc ? (
                    <img className="ws-newspic-ref-thumb" src={thumbSrc} alt="" loading="lazy" />
                  ) : (
                    <span className="ws-newspic-ref-icon" aria-hidden="true">
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                        <path d="M4 2.5H9.5L12.5 5.5V13.5H4V2.5Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
                        <path d="M9.5 2.5V5.5H12.5" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
                      </svg>
                    </span>
                  )}
                  <span className="ws-newspic-ref-copy">
                    <span className="ws-newspic-ref-name">{ref.originalName || ref.id}</span>
                    <em>{refLabel(ref)}</em>
                  </span>
                  {onRemoveRef ? (
                    <button
                      type="button"
                      className="ws-newspic-ref-remove"
                      aria-label={`移除 ${ref.originalName || ref.id}`}
                      onClick={() => onRemoveRef(ref.id)}
                    >
                      <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                        <path d="M3 3L9 9M9 3L3 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                      </svg>
                    </button>
                  ) : null}
                </span>
              )
            })}
          </div>
        ) : null}

        {showSample && !prompt.trim() ? (
          <div className="ws-newspic-sample-row" aria-label="快速插入示例话术">
            <span className="ws-newspic-sample-lead">
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M8 2L9.4 6.1L13.5 7.5L9.4 8.9L8 13L6.6 8.9L2.5 7.5L6.6 6.1L8 2Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
              </svg>
              试试这些示例
            </span>
            {SAMPLE_PROMPTS.map(sample => (
              <button
                key={sample.label}
                type="button"
                className="ws-newspic-sample"
                title={sample.text}
                onClick={() => onPromptChange(sample.text)}
              >
                {sample.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {extraSlot}

      <div className="ws-newspic-controls">
        <div className="ws-newspic-meta">
          {onAddFiles ? (
            <label className={`ws-newspic-attach-btn${uploading ? ' is-busy' : ''}`}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M12.5 7.5L7.1 12.9A3.1 3.1 0 0 1 2.7 8.5L8.6 2.6A2.1 2.1 0 0 1 11.6 5.6L6 11.2A1.05 1.05 0 0 1 4.5 9.7L9.5 4.7" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>{uploading ? '上传中…' : '添加素材'}</span>
              <input
                type="file"
                multiple
                accept={ACCEPT}
                hidden
                disabled={uploading}
                onChange={event => {
                  const files = [...(event.target.files ?? [])]
                  event.target.value = ''
                  if (files.length) onAddFiles(files)
                }}
              />
            </label>
          ) : null}

          <div className="ws-newspic-seg" role="radiogroup" aria-label="生成页数">
            {PAGE_COUNT_OPTIONS.map(opt => {
              const checked = String(pageCount) === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  title={opt.title}
                  className={`ws-newspic-seg-btn${checked ? ' is-active' : ''}`}
                  onClick={() => onPageCountChange(opt.value)}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>

          {brandSlot}

          <span className="ws-newspic-ratio" title="公众号贴图标准画幅">3:4 · 1080×1440</span>

          {saveState === 'saving' ? (
            <span className="ws-newspic-save-status is-saving">
              <i aria-hidden="true" />保存中…
            </span>
          ) : null}
          {saveState === 'saved' ? (
            <span className="ws-newspic-save-status is-saved">
              <i aria-hidden="true" />已存草稿
            </span>
          ) : null}
          {saveState === 'error' ? (
            <span className="ws-newspic-save-status is-error">
              <span>{saveError}</span>
              <button type="button" className="ws-newspic-templates-reset" onClick={onRetrySave}>重试</button>
            </span>
          ) : null}
        </div>

        <div className="ws-newspic-actions">
          {actionsSlot ?? (
            <span className="ws-muted ws-small">
              {hasInput({ text: prompt, refs }) ? '草稿已就绪' : '输入一句话或添加素材即可开始'}
            </span>
          )}
        </div>
      </div>
    </section>
  )
}
