// Exercise the production orchestration with scripted replies and synthetic rooms.
import assert from 'node:assert/strict'
import { discuss, restore, makePrompt, chairDiscussion, capacity, transcript, addressed, retryTargets } from '../src/meeting.ts'
import { chairRoom, ids, maxPrompt, promptLimit, freeDeepSeek, apiIds, textAdvisor, needsFull } from '../src/protocol.ts'
import { mentionOptions } from '../src/mentions.ts'
import { handoff, brief } from '../src/brief.ts'
import { decisionReference } from '../src/archives.ts'
import { mobileView } from '../src/mobile.ts'

async function capacityAndContext() {
  const problems = new Map(), bad = (k, s) => { let row = problems.get(k) || { count: 0, first: s }; row.count++; problems.set(k, row); }
  let cases = 0
  for (const width of [2, 3, 6, 14])
    for (const remaining of [0, 1, 2, 3, 5, 11, 30])
      for (const mode of ['talk', 'quiet', 'error', 'match', 'resolve'])
        for (const target of ['all', 'direct', 'mixed', 'debate', 'continue']) {
          const people = ids.slice(0, width), chair = { agent: 'codex', name: 'Atlas', id: 'a' }
          const messages = Array.from({ length: capacity - remaining - 1 }, () => ({ by: 'you', text: 'earlier' }))
          messages.push({ by: 'you', text: (target === 'direct' ? '@Atlas ' : target === 'mixed' ? '@Codex @Atlas @Claude ' : '') + 'Question', newTopic: true })
          const room = restore({ people, chairId: 'a', autoChair: true, messages }, people)
          const calls = []
          const key = JSON.stringify({ width, remaining, mode, target })
          const c = new AbortController()
          await discuss(room, { people, chair, debate: target === 'debate', continuing: target === 'continue', full: true, summary: false }, c.signal, async (t) => {
            calls.push(t.agent)
            if (t.prompt.includes('earlier'))
              bad('prior topic leaked', key)
            return mode === 'error' ? { error: 'unavailable' } : { text: mode === 'quiet' ? '[[pass]]' : mode === 'match' ? 'Same' : mode === 'resolve' ? '[[resolved]] ' + t.agent : 'idea ' + calls.length }
          }, s => { if (s.used > s.limit)
            bad('over phase limit', key); }, async (req) => { calls.push('chair'); return { name: 'Atlas', text: '[[settled]] Decision' }; })
          if (calls.length > remaining || room.messages.length > capacity)
            bad('capacity', key)
          if (target === 'mixed' && remaining >= 3 && calls.join(',') !== 'codex,claude,chair')
            bad('missing addressee', key)
          if (target === 'mixed' && remaining < 3 && calls.length)
            bad('partial direct request', key)
          if (target === 'direct' && remaining > 0 && calls.join(',') !== 'chair')
            bad('direct failure', key)
          if (target === 'debate' && remaining < width * 2 + 1 && calls.length)
            bad('partial debate', key)
          if (room.messages.some((m, i) => m.replyTo >= i))
            bad('bad link', key)
          cases++
        }
  assert.deepEqual(Object.fromEntries(problems), {})
  const orchestration = cases
  cases = 0
  for (const unit of ['text', '"', '\\', '😃', '\r\n', '\u0001'])
    for (const n of [50, 1400, 2000])
      for (const m of [1, 6, 27, 55]) {
        const body = unit.repeat(Math.floor(n / unit.length))
        const messages = [{ by: 'you', text: 'OPEN ' + body }, ...Array.from({ length: m }, (_, i) => ({ by: 'claude', text: 'peer ' + i + body })), { by: 'you', text: 'LATEST ' + body, replyTo: 1 }, { by: 'codex', text: 'LAST ' + body }]
        const s = chairDiscussion(messages)
        const key = JSON.stringify({ unit, n, m })
        try {
          s.split('\n').forEach(l => JSON.parse(l))
        }
        catch {
          bad('malformed chair input', key)
        }
        if (!s.includes('LATEST'))
          bad('lost latest human', key)
        if (!s.includes('LAST'))
          bad('lost latest reply', key)
        if (s.length > chairRoom)
          bad('large chair input', key)
        const prompt = makePrompt('claude', messages, false, false, [...ids], 'web', { url: 'https://example.org', text: body.repeat(12) }, false, {}, undefined, undefined, 'all', body)
        if (prompt.length > maxPrompt)
          bad('oversized', key)
        if (!prompt.includes('LATEST') || !prompt.includes('LAST') || !prompt.includes('OPEN'))
          bad('missing context', key)
        cases++
      }
  assert.deepEqual(Object.fromEntries(problems), {})
  return orchestration + cases
}

async function interleavedDebate() {
  let count = 0
  for (const width of [2, 5, 14])
    for (const debounce of [0, 1, 2, 3])
      for (const fail of [0, 1, 2, 3])
        for (const cancel of [0, 1, 2]) {
          const people = ids.slice(0, width), chair = { id: 'a', name: 'Atlas', agent: 'codex' }
          const room = restore({ people, chairId: 'a', autoChair: true, messages: [{ by: 'you', text: 'OPENING ' + String.fromCharCode(1).repeat(1900) }] }, people)
          const ac = new AbortController()
          // Check fixtures outside the callbacks. The engine catches provider
          // exceptions and cancelled requests can discard their results.
          const prompts = [], seats = [], reviews = []
          let requests = 0
          await discuss(room, { summary: false, full: true, people, chair, debate: true, project: '"'.repeat(1800), page: { url: 'https://example.org/', text: '\\'.repeat(4500) } }, ac.signal, async (turn) => {
            const index = people.indexOf(turn.agent)
            const challenge = prompts.push(turn.prompt) > width
            seats.push(turn.agent)
            await new Promise(r => setTimeout(r, (index * (debounce + 1) + debounce) % 6))
            if (++requests === (cancel === 1 ? 1 : cancel === 2 ? width + 1 : -1))
              ac.abort()
            if (fail === 1 && index % 3 === 0)
              return { error: 'offline' }
            if (fail === 2 && index % 3 === 1)
              return { text: '[[pass]]' }
            if (fail === 3 && challenge && index % 2 === 0)
              return { error: 'offline' }
            return { text: 'TEST_REPLY ' + turn.agent + ' ' + ('😃"\\').repeat(960) }
          }, () => { }, async (req) => {
            reviews.push({discussion:req.discussion, expected:room.messages.filter(x=>!x.error).length})
            return { name: 'Atlas', text: '[[settled]] Chosen' }
          })
          for(const [index,prompt] of prompts.entries()){
            assert.ok(prompt.includes('OPENING') && prompt.length <= promptLimit(seats[index]))
            assert.equal(prompt.includes('TEST_REPLY'),index>=width)
          }
          for(const {discussion,expected} of reviews){
            assert.ok(discussion.length<=chairRoom)
            const lines=discussion.split('\n').map(x=>JSON.parse(x))
            assert.equal(lines.length,expected)
            assert.ok(lines.slice(1).every(x=>x.message.includes('TEST_REPLY')))
          }
          // One opening has nobody to review it. The chair still answers from it.
          const openings=people.filter((_,i)=>!(fail===1 && i%3===0 || fail===2 && i%3===1)).length
          const challenges=cancel!==1 && openings>1 ? openings : 0
          assert.equal(prompts.length,width+challenges)
          assert.equal(ac.signal.aborted,cancel===1 || (cancel===2 && challenges>0))
          if (ac.signal.aborted) {
            assert.equal(reviews.length, 0)
            assert.ok(!room.messages.some(m => m.phase === 'challenge'))
            if (cancel === 1)
              assert.equal(room.messages.length, 1)
          }
          else
            assert.equal(reviews.length, openings ? 1 : 0)
          assert.equal(room.messages.filter(m => m.alone).length, openings===1 && cancel!==1 ? 1 : 0)
          assert.ok(!room.messages.some((m, i) => m.replyTo >= i))
          assert.ok(!room.messages.some(m => m.error && m.text !== 'offline'))
          count++
        }
  return count
}

async function mentionPairs() {
  let count = 0
  for (const enabled of [[], ['deepseek'], ['opencode'], ['opencodego'], ['deepseek', 'opencode'], ['deepseek', 'opencodego'], ['opencode', 'opencodego'], ['deepseek', 'opencode', 'opencodego']])
    for (const opencode of ['deepseek/other', '', freeDeepSeek])
      for (const opencodego of ['', 'glm-5.3']) {
        const people = ids.filter(id => !['opencode', 'opencodego', 'deepseek'].includes(id) || enabled.includes(id))
        const models = { opencode, opencodego }
        for (const a of mentionOptions('@', 1, 1, people, models, 2000)) {
          assert.deepEqual(addressed(a.insert, people, models), [a.id], a.insert)
          for (const b of mentionOptions('@', 1, 1, people, models, 2000)) {
            const request = a.insert.trim() + ',' + b.insert
            const expected = people.filter(id => id === a.id || id === b.id)
            assert.deepEqual(addressed(request, people, models), expected, request)
            count++
          }
        }
      }
  return count
}

async function historyAndExports() {
  let count = 0
  for (const boundary of ['@Claude @Codex /topic Next', 'Switching topics now', 'New topic: Next', 'Start again'])
    for (const state of [undefined, 'archived', 'ready'])
      for (const pins of [[], [0, 1, 2], [0, 3, 4]])
        for (const outcome of ['decided', 'waiting', 'research']) {
          const room = restore({ people: ['claude', 'codex'], notes: 'PRIVATE_NOTES', state, pins, projectId: 'PRIVATE_ID', messages: [{ by: 'you', text: 'OLD_TOPIC' }, { by: 'claude', text: 'OLD_PEER' }, { by: 'chair', text: 'OLD_DECISION', chairName: 'Atlas', outcome: 'decided' }, { by: 'you', text: boundary, newTopic: boundary === 'Start again' }, { by: 'claude', text: 'NEW_PEER' }, { by: 'chair', chairName: 'Atlas', text: 'NEW_DECISION', outcome }] }, ['claude', 'codex'])
          const copy = restore(JSON.parse(JSON.stringify(room)), ['claude', 'codex'])
          for (const text of [handoff(copy), brief(copy), decisionReference(copy), makePrompt('codex', copy.messages, false), chairDiscussion(copy.messages), JSON.stringify(mobileView(copy).decision)]) {
            assert.doesNotMatch(text, /PRIVATE_|OLD_/)
            assert.match(text, /NEW_DECISION/)
          }
          assert.doesNotMatch(transcript(copy.messages), /PRIVATE_/)
          assert.match(transcript(copy.messages), /OLD_TOPIC/)
          count++
        }
  return count
}

async function providerRoutes() {
  let count = 0
  for (const agent of ids) {
    const routes = apiIds.includes(agent) ? ['direct', 'linked'] : agent === 'opencode' ? ['direct', 'free'] : ['direct']
    for (const route of routes)
      for (const selection of ['chat', 'web', 'full', 'full with Chat only']) {
        const access = selection === 'full with Chat only' ? 'chat' : selection
        const people = [agent, agent === 'codex' ? 'claude' : 'codex']
        const models = route === 'free' ? { opencode: freeDeepSeek } : {}
        const linked = route === 'linked'
        const blocked = access !== 'full' && (needsFull(agent, models[agent]) || linked)
        const visual = access !== 'chat' && !linked && !textAdvisor(agent)
        const handle = mentionOptions('@', 1, 1, people, models, 2000).find(row => row.id === agent).insert
        const text = handle + 'Review this proposal'
        const room = restore({ people, models, web: access !== 'chat', messages: [{ by: 'you', text }], notes: 'PRIVATE_NOTES' }, people)
        const page = { url: 'https://example.org/', text: 'PUBLIC_EXCERPT', capture: 'sample-images' }
        const job = { people, summary: false, full: selection.startsWith('full'), viaOpenCode: linked ? [agent] : [], page }
        const calls = []
        async function run(options, answer) {
          await discuss(room, options, new AbortController().signal, async (turn) => { calls.push(turn); return answer; }, () => { })
        }
        const label = [agent, route, selection].join(' ')
        await run(job, { error: 'offline' })
        assert.equal(calls.length, blocked ? 0 : 1, label)
        if (!blocked) {
          assert.deepEqual(retryTargets(room).map(row => row.agent), [agent], label)
          await run({ ...job, retry: agent }, { text: '[[resolved]] Book the library.' })
          assert.equal(calls.length, 2, label)
          assert.equal(room.messages.at(-1).by, agent, label)
          assert.equal(room.messages.at(-1).text, 'Book the library.', label)
          assert.equal(retryTargets(room).length, 0, label)
          for (const turn of calls) {
            assert.equal(turn.agent, agent, label)
            assert.equal(turn.access, access, label)
            assert.equal(!!turn.viaOpenCode, linked, label)
            assert.equal(turn.capture, visual ? page.capture : undefined, label)
            assert.equal(turn.prompt.includes('PUBLIC_EXCERPT'), access !== 'chat', label)
            assert.equal(turn.prompt.includes('Public web search is enabled'), visual, label)
            assert.match(turn.prompt, /Focus Mode/, label)
            assert.doesNotMatch(turn.prompt, /PRIVATE_NOTES/, label)
          }
        }
        count++
      }
  }
  return count
}
let total = 0
for (const check of [capacityAndContext, interleavedDebate, mentionPairs, historyAndExports, providerRoutes]) {
  try {
    const count = await check()
    assert(count > 0)
    console.log(check.name, count)
    total += count
  }
  catch (error) {
    console.error(check.name, error)
    process.exitCode = 1
  }
}
console.log('Matrix cases passed', total)
