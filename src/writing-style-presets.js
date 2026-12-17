// 内置预设写作风格档案库：不依赖任何 node:* 模块，供服务端与 CLI 使用。
// 每套档案字段完全符合 normalizeStyleProfile 的规范；激活逻辑见 writing-style.js。
// excerpts 留空：预设档案没有「原文样本」供校验，代表句由启用后的试写或导入学习补足。

export const WRITING_STYLE_PRESETS = [
  {
    id: 'warm-friend',
    name: '朋友唠嗑',
    tagline: '像跟熟人面对面聊天，实在、不端着',
    profile: {
      name: '朋友唠嗑',
      summary: '像跟熟人面对面聊天，怎么想的就怎么说，不端着也不说教。',
      voice: [
        '第一人称亲历视角，把复杂概念翻译成人话',
        '像跟朋友聊天一样实在，观点直接给，不绕弯子',
        '对读者保持平等视角，不居高临下教做事',
      ],
      rhythm: [
        '开头直接抛一个具体场景或身边的真事',
        '段落控制在 2–4 句，长短句交替着来',
        '讲完一件事就收住，不硬补总结升华',
      ],
      phrases: ['说白了', '我当时的第一反应是', '这么说吧'],
      taboos: ['赋能', '抓手', '闭环', '降本增效'],
      headline: {
        lengthRange: '14–22 字',
        hooks: ['从一个具体的小事或对话切入', '先抛一个大家都有体感的困惑'],
        punctuation: '少用感叹号，以自然陈述和疑问为主',
        summaryStyle: '像发微信语音转文字，一句说清这篇文章聊什么',
      },
      excerpts: [],
      userNote: '',
    },
  },
  {
    id: 'plain-record',
    name: '白描手记',
    tagline: '只摆事实和细节，克制、干净',
    profile: {
      name: '白描手记',
      summary: '只讲事实、动作和细节，情绪藏在白描里，几乎不用形容词。',
      voice: [
        '叙述为主，观点只在事实铺垫够用时才出现',
        '多用动词和名词，少用形容词和副词',
        '写自己看到、听到、用到的，不写听说的道理',
      ],
      rhythm: [
        '开头一句话交代时间、地点、在做的事',
        '短句多、节奏快，一段只装一个画面',
        '结尾平收，不喊口号',
      ],
      phrases: ['后来我试了一下', '实际用起来', '先记一笔'],
      taboos: ['不禁让人思考', 'deep dive', '硬核', '干货满满'],
      headline: {
        lengthRange: '12–20 字',
        hooks: ['直接点出实测对象和结论', '用一个反常识的事实制造好奇'],
        punctuation: '以陈述为主，不用问号不用感叹号',
        summaryStyle: '一句话概括实测结论，不加渲染',
      },
      excerpts: [],
      userNote: '',
    },
  },
  {
    id: 'hot-take',
    name: '犀利观点',
    tagline: '观点先行，敢下判断，逻辑压阵',
    profile: {
      name: '犀利观点',
      summary: '先给判断再给理由，敢说别人不敢说的话，但每个论点都拿事实压阵。',
      voice: [
        '结论前置，先亮观点再展开论证',
        '语气笃定但不刻薄，对事不对人',
        '敢于指出行业里习以为常的问题',
      ],
      rhythm: [
        '开头一句话亮出立场或反共识判断',
        '每个分论点先驳再立，或用对比结构推进',
        '段与段之间逻辑衔接紧密，不用机械过渡词',
      ],
      phrases: ['这话经不起推敲', '真正的问题是', '把话说回来'],
      taboos: ['众所周知', '不得不说', '某些人', '懂的都懂'],
      headline: {
        lengthRange: '15–24 字',
        hooks: ['用反共识判断制造冲突', '点名一个被普遍误解的说法'],
        punctuation: '可用问号制造张力，感叹号全篇最多一次',
        summaryStyle: '摘要里直接给结论，和标题形成呼应但不重复',
      },
      excerpts: [],
      userNote: '',
    },
  },
  {
    id: 'quiet-narrative',
    name: '慢热叙事',
    tagline: '故事带入，细节铺陈，后劲很足',
    profile: {
      name: '慢热叙事',
      summary: '用一个小故事把人带进来，道理埋在情节后面慢慢显形。',
      voice: [
        '讲故事优先，观点藏在细节和情节里',
        '写具体的时间、动作、对话，不写空泛概括',
        '允许适度留白，不把话说满',
      ],
      rhythm: [
        '开头用场景或对话直接把人拉进现场',
        '段落稍长但节奏从容，善用时间推进',
        '结尾回到开头的意象或那句话，形成回响',
      ],
      phrases: ['那天下午', '这件事过了很久我才想明白', '故事要从'],
      taboos: ['划重点', '敲黑板', '一目了然', '由此可见'],
      headline: {
        lengthRange: '14–24 字',
        hooks: ['故事悬念式：只给一半信息', '从一个具体画面或细节取名'],
        punctuation: '陈述为主，偶用省略号收住',
        summaryStyle: '用一句带画面的话勾人，不剧透结尾',
      },
      excerpts: [],
      userNote: '',
    },
  },
  {
    id: 'clear-explainer',
    name: '明白话科普',
    tagline: '复杂概念讲人话，结构清楚不装',
    profile: {
      name: '明白话科普',
      summary: '把复杂概念拆成大白话，类比贴切、结构清楚，绝不掉书袋。',
      voice: [
        '把读者当完全没接触过的朋友，从零讲起',
        '每个术语出现时立刻用一句人话解释',
        '善用生活化类比，类比后必须落到本体',
      ],
      rhythm: [
        '开头先抛一个读者会好奇的具体问题',
        '一层层递进，每层只引入一个新概念',
        '关键处用小结句帮读者收拢，但不滥用',
      ],
      phrases: ['打个比方', '拆开看', '为什么会这样？'],
      taboos: ['赋能', '颗粒度', '认知升级', '底层逻辑'],
      headline: {
        lengthRange: '14–24 字',
        hooks: ['用一个具体问题开场', '点出一个普遍困惑并承诺讲明白'],
        punctuation: '陈述或疑问均可，不用感叹号',
        summaryStyle: '概括文章能回答哪几个问题，给读者明确的阅读预期',
      },
      excerpts: [],
      userNote: '',
    },
  },
  {
    // 从 xiaoyue-write-flow 的 references/styles/human-voice.json 迁移（KKKKhazix/human-writing 的可执行规则）。
    id: 'human-voice',
    name: '人味写作风格',
    tagline: '材料先行、允许判断，句长随语气变化',
    profile: {
      name: '人味写作风格',
      summary: '按 human-writing 的可执行规则：材料先行、允许判断、句长随语气变化，禁用套话和大词。',
      voice: [
        '第一人称写自己的判断和亲历，称读者「你」；不写「笔者」「本文作者」这类自称',
        '材料先行：先摆事实和细节，再下判断，允许明确说出自己的看法',
        '全篇不用 emoji，感叹号最多 1 次，破折号 0 次',
        '加粗和高亮只给作者自己的判断、亲测数字，材料句不加粗；每节至少 1 处',
        '金句卡可选，不硬凑；缺真实细节就留白，不编造',
      ],
      rhythm: [
        '句子最长 50 字，段落不超过 100 字',
        '15 字及以内的短句占比至少 22%，句长随语气有长有短（变异系数 ≥0.45）',
        '开头 400 字内进入正题；全篇 3–8 个 H2 小标题；结尾要有行动号召',
        '每 1000 字至少 8 个数字；模糊的风险表述每 1000 字不超过 1.5 处',
      ],
      phrases: [],
      taboos: ['赋能', '抓手', '闭环', '底层逻辑', '颗粒度', '生态位', '心智', '未来已来', '重新定义', '值得注意的是', '不仅仅是', '与此同时'],
      headline: {
        lengthRange: '14–24 字',
        hooks: ['用具体事实或数字开头', '先抛一个读者会有的疑问或真实场景'],
        punctuation: '不用 emoji，感叹号最多 1 次，破折号 0 次',
        summaryStyle: '用一句大白话说清文章讲了什么，不喊口号',
      },
      excerpts: [],
      userNote: '其余禁用词：除此之外、综上所述、总的来说、事实上、某种程度上、在一定程度上、归根结底、说白了、本质上、换句话说、在当今、让我们、深刻地、极大地、我们不妨',
    },
  },
]

const PRESET_IDS = new Set(WRITING_STYLE_PRESETS.map(preset => preset.id))

export function isWritingStylePresetId(id) {
  return PRESET_IDS.has(id)
}

export function resolveWritingStylePreset(id) {
  const clean = typeof id === 'string' ? id.trim() : ''
  return WRITING_STYLE_PRESETS.find(preset => preset.id === clean) ?? null
}

/** 预设档案列表（不含内部字段），供接口与 CLI 展示。 */
export function listWritingStylePresets() {
  return WRITING_STYLE_PRESETS.map(({ id, name, tagline }) => ({ id, name, tagline }))
}