// 红笔手账备课本（Notebook / Cornell Lesson Plan）独立样式包：
// 所有画布级覆写严格限定在 :where(.xhs-artboard:has(.nb-paper)) 作用域内，
// 确保对其他 8 套风格 100% 零污染，同时解决手账风“盒套盒拘谨、下半截空横线、柠檬黄刺眼与印章复读”问题。

export const notebookCss = `
.xhs-artboard:has(.nb-paper) {
  padding: 24px 28px 28px;
  background: color-mix(in srgb, var(--xhs-bg, #FAF5EA) 68%, #E5DCC8);
  color: #242730;
}
.nb-paper {
  position: relative;
  flex: 1;
  width: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: calc(22px * var(--xhs-density, 1));
  background-color: color-mix(in srgb, var(--xhs-card, #FFFDF8) 76%, #FAF5E8);
  background-image:
    linear-gradient(to bottom, transparent 43px, rgba(190, 178, 154, 0.28) 44px),
    linear-gradient(to right, transparent 58px, color-mix(in srgb, var(--xhs-accent, #C83E31) 30%, transparent) 58px, color-mix(in srgb, var(--xhs-accent, #C83E31) 30%, transparent) 60px, transparent 60px);
  background-size: 100% 44px, 100% 100%;
  background-position: 0 20px, 0 0;
  padding: 40px 48px 36px 80px;
  border-radius: 10px;
  border: 1.5px solid #D6CCB8;
  box-shadow: 3px 4px 0 #EDE5D4, 6px 8px 0 #DFD5BF, 0 14px 28px rgba(55, 42, 22, 0.07);
}
.nb-paper::before {
  content: "";
  position: absolute;
  left: 21px;
  top: 64px;
  bottom: 64px;
  width: 18px;
  background-image: radial-gradient(circle at 9px 9px, #E3DAC6 6.5px, #C6BCA6 7.5px, transparent 8.5px);
  background-size: 18px 186px;
  background-repeat: repeat-y;
  pointer-events: none;
}
.nb-paper > .cd-main {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: calc(22px * var(--xhs-density, 1));
}
.nb-head-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 16px;
  padding-bottom: 12px;
  border-bottom: 2.5px solid #242730;
  box-shadow: 0 4px 0 -2.5px rgba(36, 39, 48, 0.32);
  font-family: var(--xhs-mono);
  font-size: 19px;
  font-weight: 800;
  color: #5C564C;
  letter-spacing: 0.06em;
}
.nb-washi {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  width: fit-content;
  padding: 7px 20px;
  background: color-mix(in srgb, var(--xhs-accent, #C83E31) 14%, #F6E8DC);
  color: var(--xhs-accent, #C83E31);
  border-left: 3px dashed color-mix(in srgb, var(--xhs-accent, #C83E31) 45%, transparent);
  border-right: 3px dashed color-mix(in srgb, var(--xhs-accent, #C83E31) 45%, transparent);
  font-size: 21px;
  font-weight: 800;
  line-height: 1.25;
  transform: rotate(-0.8deg);
}
.nb-margin-tag {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 19px;
  font-weight: 800;
  color: var(--xhs-accent, #C83E31);
}
.nb-stamp {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 5px 18px;
  border: 2.5px solid var(--xhs-accent, #C83E31);
  border-radius: 8px;
  color: var(--xhs-accent, #C83E31);
  font-size: calc(20px * var(--xhs-scale, 1));
  font-weight: 900;
  letter-spacing: 0.06em;
  box-shadow: inset 0 0 0 2px #FAF5E8, inset 0 0 0 3.5px color-mix(in srgb, var(--xhs-accent, #C83E31) 45%, transparent);
  transform: rotate(-3deg);
}
.nb-red-note {
  color: var(--xhs-accent, #C83E31);
  font-size: calc(25px * var(--xhs-scale, 1));
  font-weight: 800;
  letter-spacing: 0.01em;
}
.nb-red-circle {
  display: inline-block;
  padding: 2px 14px;
  border: 3px solid var(--xhs-accent, #C83E31);
  border-radius: 50% 45% 52% 48% / 45% 52% 48% 50%;
  color: #242730;
}
.nb-photo {
  position: relative;
  background: #FFFFFF;
  padding: 14px 14px 18px;
  border: 1.5px solid #D8CEBA;
  border-radius: 4px;
  box-shadow: 0 8px 22px rgba(45, 35, 18, 0.08);
  transform: rotate(-0.5deg);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.nb-photo::before {
  content: "";
  position: absolute;
  top: -11px;
  left: 50%;
  width: 124px;
  height: 24px;
  transform: translateX(-50%) rotate(-1.8deg);
  background: rgba(235, 212, 152, 0.72);
  border-left: 2px dashed rgba(175, 145, 76, 0.45);
  border-right: 2px dashed rgba(175, 145, 76, 0.45);
  pointer-events: none;
}
.nb-photo img {
  width: 100%;
  max-height: 390px;
  object-fit: contain;
  display: block;
  background: #FAF8F3;
}
.nb-photo-cap {
  font-size: 19px;
  color: #5C564C;
  font-weight: 600;
  text-align: center;
  line-height: 1.35;
}
.nb-cornell {
  display: grid;
  grid-template-columns: 0.36fr 0.64fr;
  gap: 24px;
  padding: 20px 0;
  border-top: 1.5px solid #D5CBB6;
  border-bottom: 1.5px solid #D5CBB6;
  align-items: start;
}
.nb-cornell > :nth-child(2) {
  border-left: 2px solid color-mix(in srgb, var(--xhs-accent, #C83E31) 38%, #D5CBB6);
  padding-left: 24px;
}
.nb-summary-box,
.nb-grid-box {
  background-color: #F5EFE0;
  background-image:
    linear-gradient(to right, rgba(175, 162, 136, 0.22) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(175, 162, 136, 0.22) 1px, transparent 1px);
  background-size: 22px 22px;
  border: 1.5px solid #D4C8AE;
  border-top: 4px solid var(--xhs-accent, #C83E31);
  border-radius: 8px;
  padding: 22px 26px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.nb-dark-cmd {
  background: #282623;
  color: #FFFFFF;
  padding: 18px 24px;
  border-radius: 10px;
  font-size: calc(23px * var(--xhs-scale, 1));
  font-weight: 800;
  line-height: 1.45;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.09);
}
.nb-dark-cmd * {
  color: #FFFFFF;
}
.nb-sticky,
.nb-tape-note {
  background: #FDF4CE;
  color: #24201A;
  padding: 20px 24px;
  border-radius: 6px;
  border: 1px solid #E5CD78;
  border-left: 5px solid var(--xhs-accent, #C83E31);
  box-shadow: 0 6px 16px rgba(70, 56, 20, 0.08);
  transform: rotate(-0.8deg);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.nb-sticky.is-blush {
  background: #FBEAE5;
  border-color: #EABFB4;
  transform: rotate(0.6deg);
}
.nb-sticky.is-sage {
  background: #ECF3EA;
  border-color: #BDD1B8;
  border-left-color: #2F6F5E;
  transform: rotate(-0.5deg);
}
.nb-index-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
}
.nb-index-card {
  background: #FFFFFF;
  border: 1.5px solid #D8CEBA;
  border-top: 5px solid var(--xhs-accent, #C83E31);
  border-radius: 8px;
  padding: 22px 24px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-shadow: 0 4px 12px rgba(50, 38, 18, 0.05);
}
.nb-index-card:nth-child(2) {
  border-top-color: #D97706;
}
.nb-index-card:nth-child(3) {
  border-top-color: #2F6F5E;
}
.nb-index-card:nth-child(4) {
  border-top-color: #3B5998;
}
.nb-highlight {
  background: linear-gradient(180deg, transparent 54%, #FDE68A 54%, #FDE68A 94%, transparent 94%);
  padding: 0 5px;
}
.nb-check-item {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  padding: 16px 0;
  border-bottom: 1.5px dashed #D5CBB6;
}
.nb-tear-cta {
  margin-top: auto;
  padding: 22px 26px;
  background: #F5EEDD;
  border: 1.5px solid #D6CCB6;
  border-top: 2.5px dashed var(--xhs-accent, #C83E31);
  border-radius: 0 0 8px 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.nb-fill-blank {
  display: flex;
  align-items: baseline;
  gap: 16px;
  padding-top: 12px;
  font-size: calc(34px * var(--xhs-scale, 1));
  font-weight: 900;
}
.nb-blank-line {
  flex: 1;
  border-bottom: 3px solid #242730;
  color: var(--xhs-accent, #C83E31);
  font-size: calc(44px * var(--xhs-scale, 1));
  font-weight: 900;
  text-align: center;
  padding-bottom: 4px;
}
`
