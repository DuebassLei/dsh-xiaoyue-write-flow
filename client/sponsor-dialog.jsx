// 赞赏卡片与轻弹窗：微信赞赏码离线打包为 data URL，无网络也能秒开。
import React from 'react'
import sponsorQr from './assets/wechat-sponsor.webp'
import officialQr from './assets/wechat-official.webp'
import { DialogIcon } from './model-dialog.jsx'
import { useDialogClose } from './motion.jsx'
import { copyText, setState } from './state.js'

const SPONSOR_NOTE = '每一份支持，都是我持续更新的动力。'
const AUTHOR_WECHAT = '小钥'
const REPO_URL = 'https://github.com/DuebassLei/dsh-xiaoyue-write-flow'

export function SponsorCard() {
  return (
    <div className="ws-st-sponsor-card">
      <div className="ws-sp-qr-mat ws-st-sponsor-qr">
        <img src={sponsorQr} width={132} height={132} alt="微信赞赏码：小钥" />
      </div>
      <div className="ws-st-sponsor-copy">
        <h5 className="ws-st-sponsor-title">请作者喝杯咖啡</h5>
        <p className="ws-st-sponsor-desc">
          小钥写作工作流基于 MIT 协议完全免费开源。如果它确实帮你省下了写稿、生图或排版的时间，欢迎微信扫码自愿赞赏，支持项目持续维护与打磨。
        </p>
        <p className="ws-st-sponsor-note">{SPONSOR_NOTE}</p>
      </div>
    </div>
  )
}

export function SponsorDialog() {
  const [copied, setCopied] = React.useState(false)
  const dialogRef = React.useRef(null)
  const timerRef = React.useRef(null)
  const { closing, requestClose: close } = useDialogClose(() => setState({ dialog: null }))

  React.useEffect(() => {
    const previous = document.activeElement
    dialogRef.current?.focus({ preventScroll: true })
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [])

  React.useEffect(() => {
    const onKeyDown = event => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [close])

  const copyWechat = async () => {
    const ok = await copyText(AUTHOR_WECHAT, `已复制微信号：${AUTHOR_WECHAT}`)
    if (!ok) return
    setCopied(true)
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setCopied(false), 1600)
  }

  return (
    <div
      className={`ws-scrim${closing ? ' is-closing' : ''}`}
      onMouseDown={event => { if (event.target === event.currentTarget) close() }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="ws-dialog ws-md-dialog ws-sp-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="请作者喝杯咖啡"
      >
        <header className="ws-md-head ws-sp-head">
          <div className="ws-md-head-row">
            <div className="ws-md-heading">
              <h2 className="ws-md-title">请作者喝杯咖啡</h2>
              <span className="ws-sp-kicker">支持开源 · 自愿赞赏</span>
            </div>
            <button type="button" className="ws-icon-btn ws-md-close" aria-label="关闭" onClick={close}>
              <DialogIcon name="close" size={15} />
            </button>
          </div>
        </header>

        <div className="ws-sp-body">
          <div className="ws-sp-qr-stage">
            <div className="ws-sp-qr-mat ws-sp-qr-large">
              <img src={sponsorQr} width={212} height={212} alt="微信赞赏码：小钥" />
            </div>
            <p className="ws-sp-qr-caption">微信扫一扫 · <strong>小钥</strong></p>
          </div>

          <p className="ws-sp-desc">
            小钥写作工作流基于 MIT 协议完全免费开源。如果这套工作台确实帮你省下了写稿、配图或排版的时间，欢迎自愿请作者喝杯咖啡，支持项目持续迭代。
          </p>

          <div className="ws-sp-official">
            <div className="ws-sp-qr-mat ws-sp-official-qr">
              <img src={officialQr} width={96} height={96} alt="公众号二维码：小钥AI" />
            </div>
            <div className="ws-sp-official-copy">
              <p className="ws-sp-official-title">作者公众号 · <strong>小钥AI</strong></p>
              <p className="ws-sp-official-desc">微信扫一扫关注，看更多 AI 工程实践与内容工具分享。</p>
            </div>
          </div>

          <div className="ws-st-contact-pills ws-sp-links">
            <button
              type="button"
              className={`ws-st-contact-pill${copied ? ' is-copied' : ''}`}
              title="点击复制微信号"
              onClick={copyWechat}
            >
              <DialogIcon name={copied ? 'check' : 'chat'} size={14} />
              <span>微信 {AUTHOR_WECHAT}</span>
            </button>
            <a
              className="ws-st-contact-pill"
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
            >
              <DialogIcon name="globe" size={14} />
              <span>GitHub 仓库</span>
              <DialogIcon name="arrowUpRight" size={12} />
            </a>
          </div>

          <p className="ws-sp-note">{SPONSOR_NOTE}</p>
        </div>
      </div>
    </div>
  )
}
