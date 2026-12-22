import React from 'react'

export function NewspicBrandSelector({
  profiles = [],
  selectedBrandId = null,
  useBrand = true,
  onSelectBrand,
  onToggleUseBrand,
  onManageBrands,
}) {
  if (!profiles.length) return null
  return (
    <div className="ws-newspic-brand-picker">
      <label className="ws-newspic-inline-select" title="视觉品牌设定">
        <span className="ws-newspic-inline-select-label">品牌</span>
        <select
          aria-label="选择品牌"
          value={useBrand ? (selectedBrandId || '') : '__none__'}
          onChange={e => {
            if (e.target.value === '__none__') {
              onToggleUseBrand?.(false)
            } else {
              onToggleUseBrand?.(true)
              onSelectBrand?.(e.target.value || null)
            }
          }}
        >
          <option value="__none__">不用品牌</option>
          {profiles.map(p => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
        <svg className="ws-newspic-inline-caret" width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M3 4.5L6 7.5L9 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </label>
      {onManageBrands ? (
        <button type="button" className="ws-newspic-templates-reset" onClick={onManageBrands}>管理</button>
      ) : null}
    </div>
  )
}
