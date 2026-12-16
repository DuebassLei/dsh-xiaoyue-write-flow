// 轻量 Web Audio 拟物声效：木质印章落印声与纸张轻翻声。零外部音频依赖，尊重静音与减少动态偏好。

const SOUND_KEY = 'dsh-xiaoyue-write-flow:craft-sound:v1'
let audioCtx = null
let unlockBound = false

function prefersReducedMotion() {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function isCraftSoundEnabled() {
  if (prefersReducedMotion()) return false
  try {
    const raw = localStorage.getItem(SOUND_KEY)
    return raw === null ? true : raw === '1'
  } catch {
    return true
  }
}

/** 用户明确打开过拟物声（不算默认开启）。新加的声音只认这个。 */
export function isCraftSoundOptedIn() {
  if (prefersReducedMotion()) return false
  try {
    return localStorage.getItem(SOUND_KEY) === '1'
  } catch {
    return false
  }
}

export function setCraftSoundEnabled(enabled) {
  try {
    localStorage.setItem(SOUND_KEY, enabled ? '1' : '0')
  } catch {
    // 隐私模式或存储受限时忽略持久化失败
  }
}

function getContext() {
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext || window.webkitAudioContext
  if (!Ctor) return null
  if (!audioCtx) audioCtx = new Ctor()
  return audioCtx
}

/** 在用户同步点击手势里预热并解锁 AudioContext，避免异步请求后再落印时被静音策略吞掉。 */
export function primeCraftAudio() {
  if (!isCraftSoundEnabled()) return
  const ctx = getContext()
  if (!ctx) return
  try {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {})
    }
    // 播放 1 帧静音缓冲以兼容 WebKit/Safari 音频解锁
    const silent = ctx.createBuffer(1, 1, ctx.sampleRate)
    const src = ctx.createBufferSource()
    src.buffer = silent
    src.connect(ctx.destination)
    src.start(0)
  } catch {
    // 忽略受限环境错误
  }
}

function bindFirstGestureUnlock() {
  if (unlockBound || typeof window === 'undefined') return
  unlockBound = true
  const onGesture = () => {
    primeCraftAudio()
    if (audioCtx && audioCtx.state === 'running') {
      window.removeEventListener('pointerdown', onGesture, true)
      window.removeEventListener('keydown', onGesture, true)
    }
  }
  window.addEventListener('pointerdown', onGesture, { capture: true, passive: true })
  window.addEventListener('keydown', onGesture, { capture: true, passive: true })
}

bindFirstGestureUnlock()

function withRunningContext(render) {
  const ctx = getContext()
  if (!ctx) return
  const run = () => {
    try {
      render(ctx)
    } catch {
      // 音频上下文受策略限制时静默降级
    }
  }
  if (ctx.state === 'suspended') {
    void ctx.resume().then(run).catch(() => {})
  } else {
    run()
  }
}

/** 木质印章按在纸面上的厚实闷响：底座低频沉击 + 硬木共鸣 + 印石压纸瞬态，适配笔记本外放与耳机。 */
export function playStampThud() {
  if (!isCraftSoundEnabled()) return
  withRunningContext(ctx => {
    const now = ctx.currentTime + 0.005

    // 软压限总控：既保证正常音量下清晰饱满，又避免三层瞬态叠加破音
    const master = ctx.createGain()
    master.gain.setValueAtTime(0.95, now)
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.setValueAtTime(-10, now)
    comp.knee.setValueAtTime(12, now)
    comp.ratio.setValueAtTime(6, now)
    comp.attack.setValueAtTime(0.002, now)
    comp.release.setValueAtTime(0.08, now)
    master.connect(comp)
    comp.connect(ctx.destination)

    // 1. 低中频沉击体（210Hz -> 72Hz，兼顾重量感与笔记本扬声器可听频段）
    const bodyOsc = ctx.createOscillator()
    const bodyGain = ctx.createGain()
    bodyOsc.type = 'sine'
    bodyOsc.frequency.setValueAtTime(210, now)
    bodyOsc.frequency.exponentialRampToValueAtTime(72, now + 0.14)
    bodyGain.gain.setValueAtTime(0.0001, now)
    bodyGain.gain.linearRampToValueAtTime(0.68, now + 0.005)
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19)
    bodyOsc.connect(bodyGain)
    bodyGain.connect(master)
    bodyOsc.start(now)
    bodyOsc.stop(now + 0.2)

    // 2. 硬木印身敲击共鸣（420Hz -> 175Hz 三角波过低通，带出“笃”的木质感）
    const woodOsc = ctx.createOscillator()
    const woodFilter = ctx.createBiquadFilter()
    const woodGain = ctx.createGain()
    woodOsc.type = 'triangle'
    woodOsc.frequency.setValueAtTime(420, now)
    woodOsc.frequency.exponentialRampToValueAtTime(175, now + 0.075)
    woodFilter.type = 'lowpass'
    woodFilter.frequency.setValueAtTime(680, now)
    woodFilter.Q.setValueAtTime(1.2, now)
    woodGain.gain.setValueAtTime(0.0001, now)
    woodGain.gain.linearRampToValueAtTime(0.48, now + 0.003)
    woodGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11)
    woodOsc.connect(woodFilter)
    woodFilter.connect(woodGain)
    woodGain.connect(master)
    woodOsc.start(now)
    woodOsc.stop(now + 0.12)

    // 3. 印石压在宣纸上的干脆接触声
    const len = Math.floor(ctx.sampleRate * 0.06)
    const buf = ctx.createBuffer(1, len, ctx.sampleRate)
    const ch = buf.getChannelData(0)
    for (let i = 0; i < len; i += 1) {
      ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.25))
    }
    const noise = ctx.createBufferSource()
    noise.buffer = buf
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(1250, now)
    filter.Q.setValueAtTime(0.9, now)
    const nGain = ctx.createGain()
    nGain.gain.setValueAtTime(0.45, now)
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06)
    noise.connect(filter)
    filter.connect(nGain)
    nGain.connect(master)
    noise.start(now)
  })
}

/** 翻一张牛皮纸条时的轻柔干脆摩挲声。 */
export function playPaperFlip() {
  if (!isCraftSoundEnabled()) return
  withRunningContext(ctx => {
    const now = ctx.currentTime + 0.004
    const len = Math.floor(ctx.sampleRate * 0.09)
    const buf = ctx.createBuffer(1, len, ctx.sampleRate)
    const ch = buf.getChannelData(0)
    for (let i = 0; i < len; i += 1) {
      const t = i / len
      const env = Math.sin(t * Math.PI) * Math.exp(-t * 2.0)
      ch[i] = (Math.random() * 2 - 1) * env
    }
    const noise = ctx.createBufferSource()
    noise.buffer = buf
    const hp = ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.setValueAtTime(1200, now)
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.setValueAtTime(2200, now)
    bp.Q.setValueAtTime(0.75, now)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.22, now)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09)
    noise.connect(hp)
    hp.connect(bp)
    bp.connect(gain)
    gain.connect(ctx.destination)
    noise.start(now)
  })
}
