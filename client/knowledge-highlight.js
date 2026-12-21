// 知识库预览用的轻量代码高亮：零依赖的词法着色，只产出 token 列表交给 React 渲染成 span。
// 不追求完整语法，只覆盖常见语言的关键字、字符串、注释、数字、函数名与标签。
const words = text => new Set(text.trim().split(/\s+/).filter(Boolean))

const JS_KEYWORDS = words(`
  async await break case catch class const continue debugger default delete do else export extends finally for from function
  get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield
  interface type enum implements declare namespace abstract readonly public private protected as satisfies keyof infer is
`)
const JS_LITERALS = words('true false null undefined NaN Infinity void')

const JAVA_KEYWORDS = words(`
  abstract assert break case catch class const continue default do else enum extends final finally for goto if implements
  import instanceof interface native new package private protected public return static strictfp super switch synchronized
  this throw throws transient try volatile while record sealed permits var
`)
const CSHARP_KEYWORDS = words(`
  using namespace class struct interface enum public private protected internal static readonly const volatile async await
  return if else for foreach while do switch case default break continue new typeof is as in out ref params this base
  virtual override abstract sealed partial record get set init var string int long double float bool decimal void object
`)
const C_KEYWORDS = words(`
  auto break case char const continue default do double else enum extern float for goto if inline int long register
  restrict return short signed sizeof static struct switch typedef union unsigned void volatile while bool
`)
const GO_KEYWORDS = words(`
  break case chan const continue default defer else fallthrough for func go goto if import interface map package range
  return select struct switch type var
`)
const RUST_KEYWORDS = words(`
  as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub
  ref return self Self static struct super trait true type unsafe use where while
`)
const PHP_KEYWORDS = words(`
  abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty
  enddeclare endfor endforeach endif endswitch endwhile eval exit extends final finally fn for foreach function global goto
  if implements include include_once instanceof insteadof interface isset list match namespace new or print private
  protected public readonly require require_once return static switch throw trait try unset use var while xor yield
`)
const KOTLIN_KEYWORDS = words(`
  as break class continue do else false for fun if in interface is null object package return super this throw true try
  typealias typeof val var when while by catch constructor delegate dynamic field file finally get import init param
  property receiver set setparam where actual abstract annotation companion const crossinline data enum expect external
  final infix inline inner internal lateinit noinline open operator out override private protected public reified sealed
  suspend tailrec vararg
`)
const SWIFT_KEYWORDS = words(`
  associatedtype class deinit enum extension fileprivate func import init inout internal let open operator private
  precedencegroup protocol public rethrows static struct subscript typealias var break case continue default defer do
  else fallthrough for guard if in repeat return throw switch where while as Any catch false is nil super self Self
  throw throws true try
`)
const PY_KEYWORDS = words(`
  and as assert async await break class continue def del elif else except finally for from global if import in is
  lambda nonlocal not or pass raise return try while with yield match case
`)
const PY_LITERALS = words('True False None NotImplemented Ellipsis')
const PY_BUILTINS = words(`
  print len range str int float list dict set tuple bool bytes open input type isinstance issubclass enumerate zip map
  filter sum min max sorted reversed abs any all round id super object repr format hasattr getattr setattr
  self cls
`)
const SQL_KEYWORDS = words(`
  select from where group by order having limit offset join inner left right full outer on as and or not in is null
  like between union all distinct insert into values update set delete create drop alter table index view primary key
  foreign references default check unique constraint case when then else end exists count sum avg min max asc desc
`)
const BASH_KEYWORDS = words(`
  if then else elif fi for while until do done case esac function in select time coproc return exit export local
  readonly declare typeset unset shift source alias echo printf cd read set eval exec trap test true false
`)

const FAMILIES = new Map([
  ['javascript', 'js'], ['js', 'js'], ['jsx', 'js'], ['mjs', 'js'], ['cjs', 'js'], ['node', 'js'],
  ['typescript', 'js'], ['ts', 'js'], ['tsx', 'js'], ['mts', 'js'], ['cts', 'js'],
  ['json', 'json'], ['jsonc', 'json'], ['json5', 'json'],
  ['html', 'markup'], ['htm', 'markup'], ['xml', 'markup'], ['svg', 'markup'], ['vue', 'markup'],
  ['css', 'css'], ['scss', 'css'], ['less', 'css'],
  ['python', 'python'], ['py', 'python'],
  ['bash', 'bash'], ['sh', 'bash'], ['shell', 'bash'], ['zsh', 'bash'], ['console', 'bash'], ['powershell', 'bash'], ['ps1', 'bash'],
  ['sql', 'sql'], ['mysql', 'sql'], ['postgresql', 'sql'], ['sqlite', 'sql'],
  ['java', 'java'], ['kotlin', 'kotlin'], ['kt', 'kotlin'], ['csharp', 'csharp'], ['cs', 'csharp'],
  ['c', 'c'], ['h', 'c'], ['cpp', 'c'], ['c++', 'c'], ['cc', 'c'], ['hpp', 'c'],
  ['go', 'go'], ['golang', 'go'], ['rust', 'rust'], ['rs', 'rust'], ['php', 'php'], ['swift', 'swift'],
  ['yaml', 'yaml'], ['yml', 'yaml'],
])

export function languageFamily(lang) {
  const key = String(lang ?? '').trim().toLowerCase()
  if (!key) return 'plain'
  return FAMILIES.get(key) ?? 'generic'
}

function normalizeType(type) {
  return type || 'plain'
}

function makePush(tokens) {
  return (type, value) => {
    if (!value) return
    const next = normalizeType(type)
    const last = tokens[tokens.length - 1]
    if (last && last.type === next) last.value += value
    else tokens.push({ type: next, value })
  }
}

function isSpace(ch) {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n'
}

function isIdentStart(ch) {
  return Boolean(ch) && /[A-Za-z_$\u00C0-\uFFFF]/.test(ch)
}

function isIdentPart(ch) {
  return Boolean(ch) && /[\w$\u00C0-\uFFFF]/.test(ch)
}

function isDigit(ch) {
  return Boolean(ch) && ch >= '0' && ch <= '9'
}

function readQuoted(text, start, quote, { doubleQuoteEscape = false } = {}) {
  let i = start + quote.length
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2
      continue
    }
    if (doubleQuoteEscape && text[i] === quote[0] && text[i + 1] === quote[0]) {
      i += 2
      continue
    }
    if (text.startsWith(quote, i)) return i + quote.length
    if (quote.length === 1 && text[i] === '\n') return i
    i += 1
  }
  return text.length
}

function lexGeneric(text, options) {
  const tokens = []
  const push = makePush(tokens)
  const {
    keywords = new Set(),
    literals = new Set(),
    builtins = new Set(),
    lineComments = [],
    hashComment = false,
    tripleQuotes = [],
    quotes = ["'", '"'],
    templateQuote = '',
    preprocessor = false,
    decorator = false,
    sqlStrings = false,
    propertyColon = false,
    cssLike = false,
    caseInsensitive = false,
  } = options
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\n') {
      push('plain', ch)
      i += 1
      continue
    }
    if (isSpace(ch)) {
      let j = i + 1
      while (j < text.length && isSpace(text[j]) && text[j] !== '\n') j += 1
      push('plain', text.slice(i, j))
      i = j
      continue
    }
    const lineComment = lineComments.find(marker => text.startsWith(marker, i))
    if (lineComment) {
      let j = text.indexOf('\n', i)
      if (j === -1) j = text.length
      push('comment', text.slice(i, j))
      i = j
      continue
    }
    if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2)
      const stop = end === -1 ? text.length : end + 2
      push('comment', text.slice(i, stop))
      i = stop
      continue
    }
    if (hashComment && ch === '#') {
      // CSS 的 #fff 颜色不是注释；只在没有 cssLike 时把 # 当行注释。
      if (!cssLike) {
        let j = text.indexOf('\n', i)
        if (j === -1) j = text.length
        push('comment', text.slice(i, j))
        i = j
        continue
      }
    }
    if (preprocessor && ch === '#') {
      let j = text.indexOf('\n', i)
      if (j === -1) j = text.length
      push('meta', text.slice(i, j))
      i = j
      continue
    }
    const triple = tripleQuotes.find(marker => text.startsWith(marker, i))
    if (triple) {
      const end = text.indexOf(triple, i + triple.length)
      const stop = end === -1 ? text.length : end + triple.length
      push('string', text.slice(i, stop))
      i = stop
      continue
    }
    if (decorator && ch === '@' && isIdentStart(text[i + 1])) {
      let j = i + 1
      while (j < text.length && isIdentPart(text[j])) j += 1
      push('meta', text.slice(i, j))
      i = j
      continue
    }
    if (templateQuote && ch === templateQuote) {
      let j = i + 1
      while (j < text.length) {
        if (text[j] === '\\') { j += 2; continue }
        if (text[j] === templateQuote) { j += 1; break }
        j += 1
      }
      push('string', text.slice(i, j))
      i = j
      continue
    }
    if (quotes.includes(ch)) {
      const stop = readQuoted(text, i, ch, { doubleQuoteEscape: sqlStrings && ch === "'" })
      push('string', text.slice(i, stop))
      i = stop
      continue
    }
    if (cssLike && ch === '@' && /[A-Za-z-]/.test(text[i + 1] ?? '')) {
      let j = i + 1
      while (j < text.length && /[\w-]/.test(text[j])) j += 1
      push('meta', text.slice(i, j))
      i = j
      continue
    }
    if (cssLike && ch === '#' && /[0-9A-Fa-f]/.test(text[i + 1] ?? '')) {
      let j = i + 1
      while (j < text.length && /[0-9A-Fa-f]/.test(text[j])) j += 1
      const value = text.slice(i, j)
      if ([4, 5, 7, 9].includes(value.length)) {
        push('number', value)
        i = j
        continue
      }
    }
    if (cssLike && ch === '!' && /[A-Za-z]/.test(text[i + 1] ?? '')) {
      let j = i + 1
      while (j < text.length && /[\w-]/.test(text[j])) j += 1
      push('literal', text.slice(i, j))
      i = j
      continue
    }
    if (isDigit(ch) || (ch === '.' && isDigit(text[i + 1]) && !isIdentPart(text[i - 1]))) {
      const match = /^(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)[a-zA-Z%]*/.exec(text.slice(i))
      if (match) {
        push('number', match[0])
        i += match[0].length
        continue
      }
    }
    if (isIdentStart(ch)) {
      let j = i + 1
      while (j < text.length && isIdentPart(text[j])) j += 1
      const word = text.slice(i, j)
      const key = caseInsensitive ? word.toLowerCase() : word
      let type = 'plain'
      let k = j
      while (k < text.length && (text[k] === ' ' || text[k] === '\t')) k += 1
      const prev = i > 0 ? text[i - 1] : ''
      const next = text[k]
      if (keywords.has(key)) type = 'keyword'
      else if (literals.has(key)) type = 'literal'
      else if (builtins.has(key)) type = 'builtin'
      else if (cssLike && prev === '.' && next === '(') type = 'function'
      else if (next === '(' && !(prev === '.' && cssLike)) type = 'function'
      else if (prev === '.') type = 'property'
      else if (propertyColon && next === ':' && text[k + 1] !== ':' && text[k + 1] !== '=') type = 'property'
      else if (cssLike && next === ':' && text[k + 1] !== ':') type = 'property'
      push(type, word)
      i = j
      continue
    }
    if ('{}()[].,;:'.includes(ch)) {
      push('punctuation', ch)
      i += 1
      continue
    }
    if ('+-*/%=<>!&|^~?'.includes(ch)) {
      let j = i + 1
      while (j < text.length && '+-*/%=<>!&|^~?'.includes(text[j])) j += 1
      push('operator', text.slice(i, j))
      i = j
      continue
    }
    push('plain', ch)
    i += 1
  }
  return tokens
}

function lexMarkup(text) {
  const tokens = []
  const push = makePush(tokens)
  let i = 0
  const lower = text.toLowerCase()
  let inTag = false
  let tagName = ''
  while (i < text.length) {
    if (!inTag) {
      if (text.startsWith('<!--', i)) {
        const end = text.indexOf('-->', i + 4)
        const stop = end === -1 ? text.length : end + 3
        push('comment', text.slice(i, stop))
        i = stop
        continue
      }
      if (lower.startsWith('<!doctype', i) || text.startsWith('<?', i)) {
        const end = text.indexOf('>', i)
        const stop = end === -1 ? text.length : end + 1
        push('meta', text.slice(i, stop))
        i = stop
        continue
      }
      if (text[i] === '&') {
        const entity = /^&(?:#\d+|#x[\da-fA-F]+|[A-Za-z][A-Za-z\d]+);/.exec(text.slice(i))
        if (entity) {
          push('literal', entity[0])
          i += entity[0].length
          continue
        }
      }
      if (text[i] === '<' && /[A-Za-z/!?]/.test(text[i + 1] ?? '')) {
        push('punctuation', '<')
        i += 1
        if (text[i] === '/') {
          push('punctuation', '/')
          i += 1
        }
        const name = /^[A-Za-z][\w:.-]*/.exec(text.slice(i))
        if (name) {
          tagName = name[0].toLowerCase()
          push('tag', name[0])
          i += name[0].length
        }
        inTag = true
        continue
      }
      let j = i
      while (j < text.length && text[j] !== '<' && text[j] !== '&') j += 1
      if (j === i) j += 1
      push('plain', text.slice(i, j))
      i = j
      continue
    }
    if (text[i] === '>') {
      push('punctuation', '>')
      i += 1
      inTag = false
      if (tagName === 'script' || tagName === 'style') {
        const close = lower.indexOf(`</${tagName}`, i)
        const stop = close === -1 ? text.length : close
        const inner = text.slice(i, stop)
        if (inner) {
          const nested = tagName === 'script'
            ? lexGeneric(inner, { keywords: JS_KEYWORDS, literals: JS_LITERALS, lineComments: ['//'], templateQuote: '`', decorator: true })
            : lexGeneric(inner, { hashComment: true, cssLike: true, propertyColon: true })
          for (const token of nested) push(token.type, token.value)
        }
        i = stop
        tagName = ''
      }
      continue
    }
    if (isSpace(text[i])) {
      let j = i + 1
      while (j < text.length && isSpace(text[j])) j += 1
      push('plain', text.slice(i, j))
      i = j
      continue
    }
    if (text[i] === '"' || text[i] === "'") {
      const stop = readQuoted(text, i, text[i])
      push('string', text.slice(i, stop))
      i = stop
      continue
    }
    if (text[i] === '=') {
      push('operator', '=')
      i += 1
      continue
    }
    if (text[i] === '/' && text[i + 1] === '>') {
      push('punctuation', '/>')
      i += 2
      inTag = false
      continue
    }
    if (text[i] === '/') {
      push('punctuation', '/')
      i += 1
      continue
    }
    const attr = /^[^\s=/>]+/.exec(text.slice(i))
    if (attr) {
      push('attr', attr[0])
      i += attr[0].length
      continue
    }
    push('plain', text[i])
    i += 1
  }
  return tokens
}

export function highlightCode(code, lang) {
  const text = String(code ?? '')
  if (!text) return []
  const family = languageFamily(lang)
  if (family === 'plain') return [{ type: 'plain', value: text }]
  switch (family) {
    case 'js':
      return lexGeneric(text, {
        keywords: JS_KEYWORDS, literals: JS_LITERALS, builtins: words('console window document Math JSON Object Array String Number Boolean Promise Map Set Date RegExp Error'),
        lineComments: ['//'], templateQuote: '`', decorator: true, propertyColon: true,
      })
    case 'json':
      return lexGeneric(text, { literals: JS_LITERALS, propertyColon: true })
    case 'markup':
      return lexMarkup(text)
    case 'css':
      return lexGeneric(text, { hashComment: true, cssLike: true, propertyColon: true, literals: words('important inherit initial unset none auto') })
    case 'python':
      return lexGeneric(text, {
        keywords: PY_KEYWORDS, literals: PY_LITERALS, builtins: PY_BUILTINS,
        hashComment: true, tripleQuotes: ['"""', "\'\'\'"], decorator: true,
      })
    case 'bash':
      return lexGeneric(text, { keywords: BASH_KEYWORDS, literals: words('true false'), lineComments: ['#'], preprocessor: false, propertyColon: false })
    case 'sql':
      return lexGeneric(text, {
        keywords: SQL_KEYWORDS, literals: words('true false null'),
        lineComments: ['--'], caseInsensitive: true, sqlStrings: true,
      })
    case 'java':
      return lexGeneric(text, { keywords: JAVA_KEYWORDS, literals: words('true false null'), lineComments: ['//'], decorator: true, propertyColon: true })
    case 'csharp':
      return lexGeneric(text, { keywords: CSHARP_KEYWORDS, literals: words('true false null'), lineComments: ['//'], preprocessor: true, propertyColon: true })
    case 'c':
      return lexGeneric(text, { keywords: C_KEYWORDS, literals: words('true false NULL'), lineComments: ['//'], preprocessor: true })
    case 'go':
      return lexGeneric(text, { keywords: GO_KEYWORDS, literals: words('true false nil iota'), lineComments: ['//'], templateQuote: '`' })
    case 'rust':
      return lexGeneric(text, { keywords: RUST_KEYWORDS, literals: words('true false None Some Ok Err'), lineComments: ['//'], propertyColon: true })
    case 'kotlin':
      return lexGeneric(text, { keywords: KOTLIN_KEYWORDS, literals: words('true false null'), lineComments: ['//'], propertyColon: true })
    case 'swift':
      return lexGeneric(text, { keywords: SWIFT_KEYWORDS, literals: words('true false nil'), lineComments: ['//'], propertyColon: true })
    case 'php':
      return lexGeneric(text, { keywords: PHP_KEYWORDS, literals: words('true false null'), lineComments: ['//', '#'], propertyColon: true })
    case 'yaml':
      return lexGeneric(text, { literals: words('true false null yes no on off ~'), hashComment: true, propertyColon: true })
    default:
      return lexGeneric(text, { lineComments: ['//', '#'], propertyColon: true })
  }
}
