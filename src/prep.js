// 备稿门面模块：职责已拆分至 prep-model / prep-assets / prep-promote / prep-ai，本文件仅转发原有导出。

export { PREP_EMPTY, PREP_LIMITS, addBag, addNote, batchNotes, deleteBag, deleteNotes, detectNoteKind, normalizeBrief, normalizeTargetDate, updateBag, updateNote } from './prep-model.js'
export { extractPrepAssetRefs, isPrepAssetReferenced, readPrepAsset, removeOrphanPrepAssets, savePrepAsset, transferPromotedArticleImages } from './prep-assets.js'
export { buildPromotionMaterial, deriveLinkedArticleStatus, formatBriefMarkdown, forgetDeletedBagLink, promoteBag, reconcilePrep, resetDeletedBagLink, resolveSponsoredBrief } from './prep-promote.js'
export { buildClusterFreeNotesPrompt, buildExtractBriefPrompt, clusterFreeNotes, extractBriefFromRaw, parseClusterFreeNotesResult, parseExtractBriefResult } from './prep-ai.js'
