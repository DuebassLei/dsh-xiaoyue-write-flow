// 派生共享门面：全部符号按领域拆分至各 derive-* 模块，此处统一 re-export，保持对外 API 不变。
export {
  XHS_CARD_KINDS,
  XHS_DECK_STYLES,
  XHS_STYLE_PRESETS,
  DERIVE_LIMITS,
  htmlMarkupLength,
  sanitizeCardImageUrl,
  decodeCssEscapes,
  sanitizeInlineStyle,
  splitTopLevelCommas,
  sanitizeXhsCss,
  sanitizeXhsCardHtml,
  normalizeXhsTweaks,
  charCount,
} from './xhs-sanitize.js'
export {
  DERIVE_PLATFORMS,
  THREAD_VARIANTS,
  ARTICLE_TARGETS,
  MARKDOWN_TARGETS,
  sanitizeReferenceImages,
  escapeHtml,
  stripHtmlToText,
  xhsFactText,
  weightedLength,
  numberTokens,
  unsupportedFacts,
  sourceOverlap,
  normalizeThread,
  normalizeArticleDerive,
  threadClipboardText,
  xhsClipboardText,
} from './derive-normalize.js'
export {
  repairLooseJson,
  extractBalancedJsonSlice,
  parseSingleXhsCardMarkup,
  parseXhsDeckMarkup,
} from './derive-parse.js'
export {
  findHardcodedBrandColors,
  computeDomTopologySignature,
  cardContentVersion,
} from './derive-visual.js'
export {
  parseDataImageUri,
  missingXhsSvgCopy,
  normalizeXhsReferencePlan,
  selectXhsReferenceImages,
  normalizeCardImageFraming,
  sanitizeXhsPrompt,
  validateXhsPrompt,
  normalizeXhsArtDirection,
  measureXhsPromptPaste,
  enforceXhsDarkSurfaceContrast,
  normalizeXhs,
  exemptTemplateRepeat,
  decideTemplateRepeatRepair,
  isIntentionalTemplateRepeat,
} from './derive-xhs.js'
export {
  normalizeWechatNewspicTags,
  xhsNewspicContent,
  computeNewspicCardKey,
} from './derive-wechat.js'
