// 发布账号选择器：排版推送草稿箱与贴图推送共用同一份选择。
// 只有一个账号时只显示账号名；没有配置账号时给出去设置页的入口。
import React from 'react'
import { isMpAccountReady, mpAccountLabel, mpAccountCaption, pickMpAccountId } from './mp-account-model.js'
import { selectMpAccount, setState, toast, useStudio } from './state.js'

export function useMpAccounts() {
  const settings = useStudio(s => s.settings)
  const data = useStudio(s => s.data)
  const preferredId = useStudio(s => s.mpAccountId)
  const accounts = settings?.mpAccounts ?? data?.mpAccounts ?? []
  const defaultId = settings?.mpDefaultId ?? data?.mpDefaultId ?? ''
  const id = pickMpAccountId(accounts, { preferredId, defaultId })
  const account = accounts.find(item => item.id === id) ?? null
  return {
    id,
    accounts,
    account,
    ready: isMpAccountReady(account),
    hasAccounts: accounts.length > 0,
  }
}

/**
 * 发布账号一行：多账号时是下拉选择，单账号时是静态文案。
 * @param {{ label?: string, disabled?: boolean, compact?: boolean, className?: string }} props
 */
export function MpAccountPicker({ label = '发布到', disabled = false, compact = false, className = '' }) {
  const { id, accounts, account } = useMpAccounts()
  const openSettings = () => setState({ dialog: 'settings', settingsPage: 'mp' })
  if (!accounts.length) {
    return (
      <div className={`ws-mp-pick is-empty${className ? ` ${className}` : ''}`}>
        <span className="ws-mp-pick-label">{label}</span>
        <button type="button" className="ws-mp-pick-link" onClick={openSettings}>未配置公众号账号，去设置</button>
      </div>
    )
  }
  if (accounts.length === 1) {
    return (
      <div className={`ws-mp-pick${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}>
        <span className="ws-mp-pick-label">{label}</span>
        <span className="ws-mp-pick-name" title={mpAccountCaption(account)}>{mpAccountLabel(account)}</span>
      </div>
    )
  }
  return (
    <div className={`ws-mp-pick${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}>
      <label className="ws-mp-pick-label" htmlFor={`ws-mp-pick-${label}`}>{label}</label>
      <select
        id={`ws-mp-pick-${label}`}
        className="ws-mp-pick-select"
        value={id}
        disabled={disabled}
        onChange={event => {
          const next = event.target.value
          const target = accounts.find(item => item.id === next)
          selectMpAccount(next)
          if (target && !isMpAccountReady(target)) toast('这个账号还没配齐 AppID 与 AppSecret，推送前请先在设置里补上')
        }}
      >
        {accounts.map(item => (
          <option key={item.id} value={item.id}>
            {mpAccountLabel(item)}{isMpAccountReady(item) ? '' : '（待完善）'}
          </option>
        ))}
      </select>
    </div>
  )
}
