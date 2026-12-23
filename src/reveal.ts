// The typed-in reveal: a reply that arrives is written in word by word, quickly, the way a chat app streams text.
// Screen only. Nothing here is awaited, so requests, timers, counters, Stop and the result never wait for it.
//
// Plain JavaScript on purpose, with no type annotations: the phone page inlines this file as it is, and the
// desktop panel imports it. Types come from the default values.

// A steady pace for short replies. Longer ones go faster, so everything waiting is written within the cap.
export const revealPace = { perSecond: 600, capMs: 3200 }
export function revealRate(left = 0) {
  return Math.max(revealPace.perSecond, left / (revealPace.capMs / 1000))
}

// Whole words, each with the space or line break after it. Joined, they are the text again.
export function wordChunks(text = '') {
  return text.match(/\s*\S+\s*/g) ?? (text ? [text] : [])
}

// Which messages to write in when a list grows from `before` to `after` entries. Only growth of a list that is
// already on screen, in a meeting this page is watching. A first draw, a restore, a reload or a saved meeting
// shows everything whole.
export function arrivals(before = 0, after = 0, watching = false) {
  const fresh = [0].slice(1)
  if (!watching || before < 1) return fresh
  for (let i = before; i < after; i++) fresh.push(i)
  return fresh
}

// One pen writes every waiting reply in turn. `sizes` are the lengths of a reply's words and `show(count, done)`
// draws the first `count` of them. With reduced motion or a hidden page (`still`) a reply is shown whole at once.
export function typer(env = {
  now: () => performance.now(),
  frame: (step = () => {}) => { requestAnimationFrame(step) },
  still: () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden,
}) {
  const queue = [{ sizes: [0], shown: 0, show: (count = 0, done = false) => {} }].slice(1)
  let rate = 0, budget = 0, last = 0, waiting = false
  const left = () => queue.reduce((sum, item) => sum + item.sizes.slice(item.shown).reduce((a, b) => a + b, 0), 0)
  function finish() {
    for (const item of queue.splice(0)) item.show(item.sizes.length, true)
    rate = budget = 0
  }
  function step() {
    waiting = false
    if (!queue.length) return
    if (env.still()) { finish(); return }
    const now = env.now()
    budget += rate * (now - last) / 1000
    last = now
    while (queue.length) {
      const item = queue[0]
      const before = item.shown
      while (item.shown < item.sizes.length && budget >= item.sizes[item.shown]) budget -= item.sizes[item.shown++]
      const done = item.shown === item.sizes.length
      if (done) queue.shift()
      if (done || item.shown > before) item.show(item.shown, done)
      if (!done) break
    }
    if (queue.length) schedule()
    else rate = budget = 0
  }
  function schedule() {
    if (waiting) return
    waiting = true
    env.frame(step)
  }
  return {
    still: () => env.still(),
    busy: () => queue.length > 0,
    // Everything still being written appears at once.
    finish,
    add(sizes = [0], show = (count = 0, done = false) => {}) {
      if (env.still()) { show(sizes.length, true); return }
      show(0, false)
      if (!queue.length) { last = env.now(); rate = budget = 0 }
      queue.push({ sizes, shown: 0, show })
      // A reply that joins the line never slows down the one being written.
      rate = Math.max(rate, revealRate(left()))
      schedule()
    },
  }
}

// Write in the text of a message body that is already drawn, links, bold and code included, so markup is never
// seen as typed characters. Every word stays in the document from the start, only without size, so a screen
// reader, Copy and Find have the whole reply at once. The body is marked aria-live="off" while it changes, so
// the steps are not announced one by one. When it is done the body is exactly what it was before.
// A press on the message finishes everything. The view follows the text only for a reader who is at the bottom.
export function typeIn(body = document.body, pen = typer(), view = { scroller: document.body, slack: 80 }) {
  if (pen.still() || !body.getClientRects().length) return
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  const texts = [walker.currentNode].slice(1)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) texts.push(node)
  const spans = [document.createElement('span')].slice(1)
  const opens = [[body]].slice(1)
  const sizes = [0].slice(1)
  const claimed = new Set([body])
  let previous = '', wordStart = 0
  let block = body.closest('td,th,li')
  for (const node of texts) {
    const nextBlock = node.parentElement?.closest('td,th,li') ?? null
    if (nextBlock !== block) previous = ''
    block = nextBlock
    const words = wordChunks(node.nodeValue ?? '')
    const parts = document.createDocumentFragment()
    words.forEach((word, i) => {
      const span = document.createElement('span')
      span.className = 'ink unwritten'
      span.textContent = word
      parts.append(span)
      // Bold, code and links stay out of sight until their first word is written.
      const holders = [body].slice(1)
      for (let e = i ? null : node.parentElement; e && !claimed.has(e); e = e.parentElement) {
        claimed.add(e)
        e.classList.add('unwritten')
        holders.push(e)
      }
      spans.push(span)
      opens.push(holders)
      // Inline markup can divide a word or leave a comma in the next
      // text node. Charge it all to the first span so it appears together.
      if (previous && !/\s$/.test(previous) && !/^\s/.test(word)) {
        sizes[wordStart] += word.length
        sizes.push(0)
      } else {
        wordStart = sizes.length
        sizes.push(word.length)
      }
      previous = word
    })
    node.parentNode?.replaceChild(parts, node)
  }
  if (!spans.length) return
  const message = body.closest('article') ?? body
  const press = () => pen.finish()
  let drawn = 0
  body.classList.add('typing')
  body.setAttribute('aria-live', 'off')
  message.addEventListener('pointerdown', press, true)
  pen.add(sizes, (count = 0, done = false) => {
    const { scroller, slack } = view
    const follow = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < slack
    spans[drawn - 1]?.classList.remove('tip')
    for (; drawn < count; drawn++) {
      spans[drawn].classList.remove('unwritten')
      for (const holder of opens[drawn]) holder.classList.remove('unwritten')
    }
    if (done) {
      message.removeEventListener('pointerdown', press, true)
      for (const span of spans) span.replaceWith(span.textContent ?? '')
      body.normalize()
      body.classList.remove('typing')
      body.removeAttribute('aria-live')
    } else spans[drawn - 1]?.classList.add('tip')
    if (follow) scroller.scrollTop = scroller.scrollHeight
  })
}

// Any new input finishes the writing: a key, typing or pasting anywhere, or the page going out of view.
export function finishOnInput(pen = typer()) {
  const finish = () => { if (pen.busy()) pen.finish() }
  document.addEventListener('keydown', finish, true)
  document.addEventListener('input', finish, true)
  document.addEventListener('visibilitychange', finish)
}
