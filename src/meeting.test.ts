import { assert, test } from 'orca/testing'
import { discuss, makePrompt, requestFailure, restore, retryTargets, transcript, capacity } from './meeting.ts'
import { maxPrompt, type Agent, type Answer, type Message, type Turn } from './protocol.ts'

const people: Agent[] = ['codex', 'claude', 'gemini']
const job = { people, limit: 6 as const, summary: false }
function fresh(text = 'Plan a park') {
  const room = restore(null, people)
  room.messages.push({ by: 'you', text })
  return room
}
test('new prompts and exports use Nexus and preserve historical names in user text',()=>{
  const text='Compare Parallax with Roundtable.'
  const {messages}=fresh(text)
  const page={url:'https://example.org/',text:'Example'}
  const prompt=makePrompt('claude',messages,false,false,people,'web',page)
  assert.ok(prompt.includes('Nexus retrieved this public page') && prompt.includes(text))
  const exported=transcript(messages)
  assert.ok(exported.startsWith('# Nexus\n') && exported.includes(text))
})

const signal = () => new AbortController().signal
const pass = { text: '[[pass]]' }

test('a known but absent advisor never redirects a question to the board',async()=>{
  for(const debate of [true,false]){
    const room=fresh('@Grok what would you choose?')
    const calls:Agent[]=[]
    await discuss(room,{...job,debate},signal(),async turn=>{calls.push(turn.agent);return pass},()=>{})
    assert.deepEqual(calls,[])
    assert.equal(room.messages.length,1)
  }
  const room=fresh('@Claude any ideas?')
  const calls:Agent[]=[]
  await discuss(room,job,signal(),async turn=>{
    calls.push(turn.agent)
    return {text:'@Grok please review.'}
  },()=>{})
  assert.deepEqual(calls,['claude'])
})

test('a retry that passes clears the retry button even after restore without adding chat text',async()=>{
  const room=fresh()
  room.messages.push({by:'claude',text:'interrupted',error:true})
  const retry={...job,retry:'claude' as const,continuing:true}
  let calls=0
  const reply=async()=>{calls++;return pass}
  assert.equal(await discuss(room,retry,signal(),reply,()=>{}),'retryPassed')
  const saved=restore(JSON.parse(JSON.stringify(room)),people)
  assert.deepEqual(retryTargets(saved),[])
  await discuss(saved,retry,signal(),reply,()=>{})
  assert.equal(calls,1)
  assert.equal(saved.messages.length,2)
  assert.ok(saved.messages.at(-1)?.error)
})

test('worker failures report a safe category without copying private diagnostics', () => {
  assert.match(requestFailure({ code: 'unavailable' }).error, /reload/)
  assert.match(requestFailure({ code: 'timeout' }).error, /timed out/)
  assert.match(requestFailure({ code: 'cancelled' }).error, /interrupted/)
  assert.match(requestFailure({ code: 'rate_limited' }).error, /Wait/)
  assert.equal(requestFailure({ code: 'private', message: 'secret' }).code, 'action_failed')
  assert.ok(!requestFailure(new Error('private')).error.includes('private'))
})

test('a saved interruption can retry Gemini once without restarting the conversation', async () => {
  const room = fresh()
  room.people = people
  room.messages.push({ by: 'claude', text: 'Consider shade' }, { by: 'gemini', text: 'failed', error: true })
  assert.deepEqual(retryTargets(room), [{agent: 'gemini', summary: false}])
  const calls: Turn[] = []
  await discuss(room, {...job, retry: 'gemini'}, signal(), async turn => {
    calls.push(turn)
    return {text: '@Codex what about trees?'}
  }, () => {})
  assert.deepEqual(calls.map(t => t.agent), ['gemini'])
  assert.match(calls[0].prompt, /Consider shade/)
  assert.ok(!calls[0].prompt.includes('"message":"failed"'))
  assert.deepEqual(retryTargets(room), [])
})

test('retry is scoped to the latest question and selected participants', async () => {
  const room = fresh()
  room.messages.push({by:'codex', text:'timeout', error:true}, {by:'you', text:'New topic'},
    {by:'gemini', text:'timeout', error:true}, {by:'claude', text:'timeout', error:true, summary:true})
  assert.deepEqual(retryTargets(room), [{agent: 'claude', summary: true}])
  let calls = 0
  await discuss(room, {...job, retry:'codex'}, signal(), async () => { calls++; return pass }, () => {})
  assert.equal(calls, 0)
})

function deferred() {
  let finish!: (a: Answer) => void
  const waiting = new Promise<Answer>(resolve => { finish = resolve })
  return { waiting, finish }
}

test('all three start together and peers react while a third is still thinking', async () => {
  const room = fresh()
  const calls: Turn[] = []
  const queued = people.map(() => deferred())
  let onReaction!: () => void
  const reaction = new Promise<void>(resolve => { onReaction = resolve })
  const run = discuss(room, job, signal(), turn => {
    calls.push(turn)
    if (calls.length <= 3) return queued[people.indexOf(turn.agent)].waiting
    onReaction()
    return Promise.resolve(pass)
  }, () => {})
  assert.deepEqual(calls.map(t => t.agent), people)
  queued[2].finish({ text: 'Try a rain garden.' })
  queued[0].finish({ text: 'Include trees for shade.' })
  await reaction
  assert.deepEqual(room.messages.map(m => m.by), ['you', 'gemini', 'codex'])
  assert.ok(calls.slice(3).some(t => t.prompt.includes('Include trees') && t.prompt.includes('rain garden')))
  queued[1].finish(pass)
  await run
  assert.equal(room.messages.length, 3)
  assert.ok(calls.length <= job.limit)
})

test('a mention directs the first response, then a peer can ask another AI directly', async () => {
  const room = fresh('@Gemini What could work?')
  const calls: Turn[] = []
  await discuss(room, job, signal(), async turn => {
    calls.push(turn)
    if (calls.length === 1) return { text: '@Claude what about shade?' }
    return { text: '[[resolved]] Use a shade sail.' }
  }, () => {})
  assert.deepEqual(calls.map(t => t.agent), ['gemini', 'claude'])
  assert.match(calls[1].prompt, /@Claude what about shade/)
  assert.equal(room.messages.at(-1)?.text, 'Use a shade sail.')
  assert.ok(!transcript(room.messages).includes('[[resolved]]'))
})

test('two matching answers credit both authors without asking either to repeat', async () => {
  const room = fresh()
  let calls = 0
  await discuss(room, job, signal(), async () => {
    calls++
    return calls <= 2 ? { text: 'Trees!' } : pass
  }, () => {})
  assert.deepEqual(room.messages.map(m=>m.by),['you','codex','claude'])
  assert.equal(calls, 3)
  assert.ok(!transcript(room.messages).includes('[[pass]]'))
})

test('a fully quiet chat ends without extra requests', async () => {
  const room = fresh()
  let calls = 0
  await discuss(room, job, signal(), async () => { calls++; return pass }, () => {})
  assert.equal(calls, 3)
  assert.equal(room.messages.length, 1)
})

test('each matching open-chat author speaks once, regardless of arrival order',async()=>{
  for(const order of [[1,0],[0,1],[2,0,1],[0,2,1],[1,2,0]]){
    const seats=people.slice(0,order.length),room=fresh()
    room.people=seats
    const results=seats.map(()=>deferred())
    const calls:Agent[]=[]
    const run=discuss(room,{people:seats,summary:false},signal(),async t=>{
      calls.push(t.agent)
      return calls.length>seats.length ? {text:'Unexpected reaction'} : results[seats.indexOf(t.agent)].waiting
    },()=>{})
    for(const index of order){
      results[index].finish({text:'Use Postgres.'})
      await new Promise(resolve=>setTimeout(resolve,0))
    }
    await run
    assert.deepEqual(calls,seats)
    assert.deepEqual(room.messages.slice(1).map(m=>m.by),order.map(i=>seats[i]))
  }
})

test('edge controls preserve substance and literal examples without posting pass punctuation',async()=>{
  for(const [answer,expected] of [['[[pass]].',''],['[[pass]] — nothing to add.',''],['[[pass]] - nothing to add.',''],
    ['Use A. [[resolved]]','Use A.'],['Use B. [[pass]]','Use B.'],['[[pass]] Here is evidence.','Here is evidence.'],
    ['Mention [[pass]] in the guide.','Mention [[pass]] in the guide.'],['Use the tag [[resolved]]','Use the tag [[resolved]]']]){
    const room=fresh()
    let calls=0
    await discuss(room,{...job,people:people.slice(0,2)},signal(),async()=>++calls===1?{text:answer}:pass,()=>{})
    assert.deepEqual(room.messages.slice(1).map(m=>m.text),expected?[expected]:[])
    if(!expected || answer==='Use A. [[resolved]]' || answer==='Use B. [[pass]]') assert.equal(calls,2)
  }
})

test('one provider failure stays out of future prompts and is not retried', async () => {
  const room = fresh()
  const calls: Turn[] = []
  await discuss(room, job, signal(), async turn => {
    calls.push(turn)
    if (turn.agent === 'claude') return { error: 'unavailable today' }
    return { text: 'idea ' + calls.length }
  }, () => {})
  assert.equal(calls.filter(t => t.agent === 'claude').length, 1)
  assert.ok(!calls.some(t => t.prompt.includes('unavailable today')))
  assert.equal(room.messages.filter(m => m.error).length, 1)
  assert.equal(calls.length, job.limit)
  assert.match(calls.at(-1)!.prompt, /clear recommendation/)
})

test('stacked and bare trailing controls end invitations without swallowing literal marker discussion',async()=>{
  for(const [raw,body] of [['Yes [[resolved]]','Yes'],['Agreed [[PASS]]','Agreed'],
    ['[[resolved]] [[pass]]',''],['[[pass]]\n[[pass]]',''],['[[pass]] [[resolved]].',''],
    ['[[pass]] Keep this [[resolved]]','Keep this'],['Useful [[resolved]] [[pass]]','Useful']]){
    const room=fresh()
    let calls=0
    await discuss(room,{...job,people:people.slice(0,2)},signal(),async()=>++calls===1?{text:raw}:pass,()=>{})
    assert.equal(calls,2,raw)
    assert.deepEqual(room.messages.slice(1).map(m=>m.text),body?[body]:[])
  }
  for(const raw of ['Return [[pass]]','Return only [[pass]]','The marker is [[resolved]]','Use the tag [[resolved]]',
    'He wrote "[[pass]]"','`[[resolved]]`',
    '[[pass]] means skip.','[[resolved]] or [[pass]] are tags','Mark it with [[resolved]]','A [[pass]] inside.']){
    const room=fresh()
    let calls=0
    await discuss(room,{...job,people:people.slice(0,2)},signal(),async()=>++calls===1?{text:raw}:pass,()=>{})
    assert.equal(room.messages[1].text,raw)
    assert.equal(calls,3)
  }
})

test('two matching authors and one dissent still permit a response',async()=>{
  const room=fresh()
  room.people=people
  let calls=0
  await discuss(room,job,signal(),async t=>++calls>3?pass:{text:t.agent==='gemini'?'B':'A'},()=>{})
  assert.deepEqual(room.messages.slice(1).map(m=>m.text),['A','A','B'])
  assert.ok(calls>3 && calls<=job.limit)
})

test('a stacked resolution suppresses reactions but keeps an already dispatched answer',async()=>{
  const room=fresh()
  let calls=0
  await discuss(room,{...job,people:people.slice(0,2)},signal(),async()=>({
    text:++calls===1?'[[resolved]] [[pass]]':'A substantive answer.'
  }),()=>{})
  assert.equal(calls,2)
  assert.deepEqual(room.messages.slice(1).map(m=>m.text),['A substantive answer.'])
})

test('interrupting a conversation discards late answers from every provider', async () => {
  const room = fresh()
  const controller = new AbortController()
  const old = deferred()
  const calls: Turn[] = []
  const prior = discuss(room, job, controller.signal, turn => {
    calls.push(turn)
    return old.waiting
  }, () => {})
  controller.abort()
  room.messages.push({ by: 'you', text: '@Claude Only discuss shade' })
  await discuss(room, job, signal(), async turn => {
    calls.push(turn)
    return { text: '[[resolved]] Plant trees' }
  }, () => {})
  old.finish({ text: 'stale answer' })
  await prior
  assert.equal(calls.length, 4)
  assert.equal(room.messages.length, 3)
  assert.equal(room.messages.at(-1)?.text, 'Plant trees')
  assert.match(calls.at(-1)!.prompt, /Only discuss shade/)
})

test('old meetings load in chat mode, respecting the remaining transcript capacity', async () => {
  const history = Array.from({ length: capacity - 1 }, () => ({ by: 'you', text: 'What else?', round: 1 }))
  const room = restore({ people, rounds: 2, messages: history }, people)
  assert.ok(!('limit' in room))
  let count = 0
  await discuss(room, job, signal(), async () => { count++; return { text: 'A pond' } }, () => {})
  assert.equal(count, 1)
  assert.equal(room.messages.length, capacity)
})

test('a recap is a single attributed turn and exports with the conversation', async () => {
  const room = fresh()
  room.messages.push({ by: 'codex', text: 'Ask a gardener', round: 1 })
  let prompt = ''
  await discuss(room, { ...job, summary: true, people: ['claude'] }, new AbortController().signal,
    async turn => { prompt = turn.prompt; return { text: 'Try a pilot' } }, () => {})
  assert.match(prompt, /recap/)
  assert.match(prompt, /Ask a gardener/)
  assert.equal(room.messages.length, 3)
  assert.match(transcript(room.messages), /## Claude · Summary\n\nTry a pilot/)
  assert.deepEqual(restore(room, people), room)
})

test('long meetings keep topic and latest contribution within the turn budget', () => {
  const history: Message[] = fresh().messages
  history.push({ by: 'you', text: 'Stay below $100', round: 1 })
  for (let i = 2; i < capacity; i++) history.push({ by: 'gemini', text: 'a'.repeat(3900) + 'idea-' + i, round: i })
  const prompt = makePrompt('claude', history, false)
  assert.ok(prompt.length <= maxPrompt)
  assert.match(prompt, /Plan a park/)
  assert.match(prompt, /idea-59/)
  assert.ok(!prompt.includes('idea-20'))
  for (const summary of [false, true]) {
    const bounded = makePrompt('gemini', history, summary, true)
    assert.ok(bounded.length <= maxPrompt)
    assert.ok(bounded.includes('Stay below $100') && bounded.includes('idea-59'))
    assert.ok(bounded.indexOf('Stay below $100') < bounded.indexOf('idea-59'))
    assert.ok(bounded.indexOf('Latest human request: #2.') > bounded.indexOf('idea-59'))
  }
})

test('a post has only one transcript entry even when it is also a topic, reply target or chair direction',()=>{
  const messages:Message[]=[{by:'you',text:'Choose the venue.'}]
  for(const agent of people){
    const prompt=makePrompt(agent,messages,false)
    assert.equal(prompt.split('Choose the venue.').length,2)
    assert.equal(prompt.split('"speaker":"Human"').length,2)
  }
  messages.push({by:'claude',text:'Library first.'},{by:'you',text:'Is it accessible?',replyTo:1},
    {by:'chair',chairName:'Atlas',text:'Check the east entrance.'})
  for(const summary of [true,false]){
    const prompt=makePrompt('claude',messages,summary)
    for(const m of messages) assert.equal(prompt.split(m.text).length,2)
    assert.match(prompt,/Latest human request: #3 in reply to #2/)
  }
  messages.push({by:'you',text:'Is it accessible?'})
  assert.equal(makePrompt('claude',messages,false).split('Is it accessible?').length,3)
})

test('Continue and reactions identify the trigger without inventing host messages',async()=>{
  const room=fresh('Describe the garden.')
  room.people=[...people]
  room.messages.push({by:'gemini',text:'Garden idea.'})
  const turns:Turn[]=[]
  await discuss(room,{...job,continuing:true},signal(),async turn=>{
    turns.push(turn)
    return turns.length===1?{text:'Ask @Claude about rain.'}:pass
  },()=>{})
  assert.equal(turns.length,4)
  for(const turn of turns) assert.equal(turn.prompt.split('Describe the garden.').length,2)
  assert.match(turns[0].prompt,/selected Continue without posting/)
  assert.match(turns[3].prompt,/No new human message/)
})

test('a factual question does not require a contrived debate or a new idea', () => {
  const prompt = makePrompt('gemini', [{ by: 'you', text: 'Can you see each other?', round: 0 }], false, true)
  assert.match(prompt, /no direct connection to peers/)
  assert.match(prompt, /simple factual question, answer briefly and stop/)
  assert.ok(!prompt.includes('address them by name'))
})
