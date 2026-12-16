// Share the exact browser measurement and fitting code with standalone exports.
// These modules run in an offline document without a module loader.
import { readFileSync } from 'node:fs'

export const BALANCE_SCRIPT_SRC = ['./xhs-visual-match', '../client/xhs-free-layout', '../client/xhs-card-balance']
  .map(name => readFileSync(new URL(`${name}.js`, import.meta.url), 'utf8'))
  .join('\n')
  .replace(/^import .* from '(?:\.\/xhs-free-layout|\.\.\/src\/xhs-visual-match)\.js'$/gm, '')
  .replace(/^export function /gm, 'function ')
  .replace(/<\/script>/gi, '<\\/script>')
