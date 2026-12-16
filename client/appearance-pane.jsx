import React from 'react'
import { SlidingTabs } from './motion.jsx'
import { DEFAULT_UI_SKIN, RECOMMENDED_UI_PALETTES, UI_PALETTES, UI_SKINS } from '../src/ui-skin-shared.js'
import { mastheadArt } from './desk-art.jsx'
import { DialogIcon } from './model-dialog.jsx'

const skins = { editorial: '刊物', classic: '简约', landscape: '山水', orbit: '星轨', plain: '素笺' }
const palettes = { pine: '松烟', seal: '朱印', iris: '鸢尾', plum: '紫棠', xuan: '宣纸' }
const modules = ['备稿', '稿面', '图库', '排期', '复盘', '技能']

function Specimen({ skin, title, mini = false }) {
  const Art = mastheadArt[skin]
  return (
    <span className={mini ? 'ws-look-mini' : 'ws-look-stage'} data-look={skin} aria-hidden="true">
      <Art title={title} mini={mini} />
      {!mini && <strong>{title}</strong>}
    </span>
  )
}

function Options({ name, ids, names, value, onChange, defaultId, children }) {
  return (
    <div className="ws-look-options">
      {ids.map(id => (
        <label key={id}>
          <input className="ws-sr" type="radio" name={name} value={id} checked={value === id}
            onChange={() => onChange(id)} />
          <span className="ws-look-choice">
            {children(id)}
            <span className="ws-look-name">
              {names[id]}
              {id === defaultId && <small>默认</small>}
              <DialogIcon name="check" size={14} />
            </span>
          </span>
        </label>
      ))}
    </div>
  )
}

export function AppearancePane({ skin, palette, busy, onSkin, onPalette }) {
  const [title, setTitle] = React.useState('稿面')
  const recommended = RECOMMENDED_UI_PALETTES[skin]
  return (
    <fieldset className="ws-st-pane ws-look" disabled={busy} aria-label="工作台外观">
      <div className="ws-look-preview">
        <Specimen key={skin + title} skin={skin} title={title} />
        <SlidingTabs activeKey={title} className="ws-look-modules" role="group" aria-label="预览模块">
          {modules.map(item => (
            <button type="button" key={item} aria-pressed={title === item}
              onClick={() => setTitle(item)}>{item}</button>
          ))}
        </SlidingTabs>
      </div>
      <fieldset className="ws-look-field">
        <legend>界面风格</legend>
        <Options name="ui-skin" ids={UI_SKINS} names={skins} defaultId={DEFAULT_UI_SKIN} value={skin} onChange={onSkin}>
          {id => <Specimen skin={id} title={title} mini />}
        </Options>
      </fieldset>
      <fieldset className="ws-look-field">
        <legend>
          界面配色
          <button type="button" className="ws-look-link" disabled={busy || palette === recommended}
            onClick={() => onPalette(recommended)}>
            <DialogIcon name="spark" size={13} />
            {palette === recommended ? '已选推荐色' : '使用推荐色'} · {palettes[recommended]}
          </button>
        </legend>
        <Options name="ui-palette" ids={UI_PALETTES} names={palettes} value={palette} onChange={onPalette}>
          {id => <span className="ws-st-sample" data-ui-palette={id} aria-hidden="true"><i /><i /><i /></span>}
        </Options>
      </fieldset>
    </fieldset>
  )
}
