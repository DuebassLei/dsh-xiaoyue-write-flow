import assert from 'node:assert/strict'
import { test } from 'node:test'
import { highlightCode, languageFamily } from '../client/knowledge-highlight.js'

const ALLOWED = new Set(['plain', 'comment', 'string', 'number', 'keyword', 'literal', 'function', 'property', 'tag', 'attr', 'meta', 'builtin', 'operator', 'punctuation'])

const samples = [
  ['js', 'const total = "hi" + 42 // note\nfunction add(a, b) { return a + b }'],
  ['ts', 'interface User { name: string }\nconst u: User = { name: "x" }'],
  ['jsx', 'export function App() { return <div className="box">hi</div> }'],
  ['json', '{"name": "x", "count": 2, "ok": true}'],
  ['html', '<div class="box">hello &amp; <script>const x = 1</script></div>'],
  ['vue', '<template><p>{{ title }}</p></template><style>.a { color: red; }</style>'],
  ['css', '.box { color: #fff; padding: 4px; }'],
  ['scss', '$gap: 8px; .box { margin: $gap; }'],
  ['python', 'def greet(name: str):\n    """doc"""\n    return f"hi {name}"  # done'],
  ['bash', 'if [ -f file ]; then echo "ok"; fi'],
  ['sql', 'SELECT id, name FROM users WHERE active = true -- all'],
  ['java', 'public class A { private int x = 1; }'],
  ['go', 'func main() { fmt.Println("hi") }'],
  ['rust', 'fn main() { let mut x = 1; println!("{}", x); }'],
  ['c', '#include <stdio.h>\nint main() { return 0; }'],
  ['php', '<?php $x = "a"; echo $x; ?>'],
  ['yaml', 'name: demo\nenabled: true\nitems:\n  - one'],
  ['unknownlang', '// note\nconst x = 1'],
  ['', 'const x = 1'],
  ['markdown', '# title\n- item'],
]

test('languageFamily 归一化语言名并识别未知语言', () => {
  assert.equal(languageFamily(''), 'plain')
  assert.equal(languageFamily('   '), 'plain')
  assert.equal(languageFamily('JS'), 'js')
  assert.equal(languageFamily('ts'), 'js')
  assert.equal(languageFamily('html'), 'markup')
  assert.equal(languageFamily('python'), 'python')
  assert.equal(languageFamily('not-a-lang'), 'generic')
})

test('高亮结果拼回原文逐字符一致，token 类型合法且非空', () => {
  assert.deepEqual(highlightCode('', 'js'), [])
  for (const [lang, code] of samples) {
    const tokens = highlightCode(code, lang)
    assert.equal(tokens.map(token => token.value).join(''), code, `${lang} 拼回后应与原文一致`)
    for (const token of tokens) {
      assert.ok(ALLOWED.has(token.type), `${lang} 出现未知 token 类型 ${token.type}`)
      assert.ok(token.value.length > 0, `${lang} 不应产生空 token`)
    }
  }
})

test('JavaScript 能区分关键字、字符串、数字与注释', () => {
  const tokens = highlightCode(samples[0][1], 'js')
  const pick = type => tokens.filter(token => token.type === type).map(token => token.value)
  assert.ok(pick('keyword').some(value => value === 'const'))
  assert.ok(pick('keyword').some(value => value === 'function'))
  assert.ok(pick('string').some(value => value.includes('"hi"')))
  assert.ok(pick('number').some(value => value === '42'))
  assert.ok(pick('comment').some(value => value.includes('// note')))
})

test('Python 支持三引号字符串与井号注释', () => {
  const tokens = highlightCode(samples[8][1], 'python')
  const pick = type => tokens.filter(token => token.type === type).map(token => token.value)
  assert.ok(pick('keyword').some(value => value === 'def'))
  assert.ok(pick('string').some(value => value.includes('"""doc"""')))
  assert.ok(pick('comment').some(value => value.includes('# done')))
})

test('HTML 内嵌 script 与 style 仍正确着色', () => {
  const tokens = highlightCode('<div class="box">hi<script>const x = 1</script></div>', 'html')
  const types = new Set(tokens.map(token => token.type))
  assert.ok(types.has('tag'))
  assert.ok(types.has('attr'))
  assert.ok(types.has('keyword'))
})

test('未知语言兜底按通用规则着色，空语言按纯文本返回', () => {
  const generic = highlightCode('// note\nconst x = 1', 'unknownlang')
  assert.ok(generic.some(token => token.type === 'comment'))
  const plain = highlightCode('const x = 1', '')
  assert.deepEqual(plain, [{ type: 'plain', value: 'const x = 1' }])
})
