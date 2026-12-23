import { assert, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { flags, parseOutput } from './providers.ts'
import { cliIds, ids, needsFull, textAdvisor, validModel, type Turn } from './protocol.ts'
import { discuss, restore, transcript } from './meeting.ts'
import { brief, splitLinks } from './brief.ts'

test('search defaults on, passes follow-up context, and keeps private notes local', async () => {
  const room = restore({ people: [...ids], notes: 'local secret', models: { claude: 'opus' } }, [...ids])
  room.messages.push({ by: 'you', text: 'Node releases' }, { by: 'you', text: 'Look that up' })
  const calls: Turn[] = []
  const run = async (full = false, summary = false) => {
    calls.length = 0
    await discuss(room, { people: room.people, summary, full }, new AbortController().signal, async turn => {
      calls.push(turn)
      return { text: '[[resolved]] Found it ' + turn.agent, searched: turn.access !== 'chat' }
    }, () => {})
  }
  await run()
  assert.deepEqual(calls.map(t => t.agent), ids.filter(id=>!needsFull(id)))
  assert.equal(calls.find(t => t.agent === 'claude')?.model, 'opus')
  for (const t of calls) {
    assert.equal(t.access, 'web')
    assert.match(t.prompt, /Node releases/)
    assert.match(t.prompt, /Look that up/)
    assert.match(t.prompt, textAdvisor(t.agent) ? /Web search is ON for this turn: this seat has no tools/ : /Public web search is enabled/)
    assert.ok(!t.prompt.includes('local secret'))
  }
  assert.ok(room.messages.at(-1)?.searched)
  await run(true)
  assert.deepEqual(calls.map(t => t.agent), [...ids])
  assert.ok(calls.every(t => t.access === 'full'))
  await run()
  assert.ok(calls.every(t => t.access === 'web'))
  await run(true, true)
  assert.equal(calls[0].access, 'chat')
  room.web = false
  await run()
  assert.ok(calls.every(t => t.access === 'chat' && t.prompt.includes('Web search is OFF for this turn:')))
  assert.ok(!brief(room).includes('local secret'))
  assert.ok(!transcript(room.messages).includes('local secret'))
})

test('ordinary, web and full launches use isolated argument lists and respect permissions', () => {
  for (const agent of cliIds) {
    for (const access of ['web', 'full', 'chat'] as const) {
      const args = flags(agent, access, 'custom-model')
      assert.equal(args[args.indexOf('--model') + 1], agent==='glm' ? 'zai-coding-plan/custom-model' : 'custom-model')
      assert.ok(!args.includes('--skip-trust') && !args.includes('--yolo'))
      if (agent === 'gemini') {
        assert.ok(args.includes('plan'))
        assert.equal(args.includes('--policy'), access !== 'full')
        if (access !== 'full') {
          const policy = readFileSync(args[args.indexOf('--policy') + 1], 'utf8')
          assert.match(policy, /decision = "deny"/)
          assert.equal(policy.includes('google_web_search'), access === 'web')
        }
      }
      if (agent === 'codex') {
        assert.ok(args.includes('read-only'))
        assert.ok(args.includes(access === 'chat' ? 'web_search="disabled"' : 'web_search="live"'))
        assert.equal(args.includes('--ignore-user-config'), access !== 'full')
      }
      if (agent === 'claude') {
        assert.equal(args[args.indexOf('--tools') + 1], access === 'full' ? 'default' : access === 'web' ? 'WebSearch,WebFetch' : '')
        if (access !== 'chat') assert.equal(args[args.indexOf('--allowedTools') + 1], 'WebSearch,WebFetch')
        assert.equal(args.includes('--strict-mcp-config'), access !== 'full')
      }
    }
  }
  assert.ok(validModel('provider/model-v1:latest'))
  for (const unsafe of ['--flag', 'a b', 'x;whoami', 'bad\nname', 1, false]) assert.ok(!validModel(unsafe))
})

test('search badges require provider events and only final answers are shown', () => {
  const rows = (...items: unknown[]) => items.map(item => JSON.stringify(item)).join('\n')
  assert.deepEqual(parseOutput('codex', rows(
    {type:'item.completed',item:{type:'agent_message',text:'prelude'}},
    {type:'item.completed',item:{type:'web_search'}},
    {type:'item.completed',item:{type:'agent_message',text:'final'}}
  ),true), {text:'final',searched:true})
  assert.deepEqual(parseOutput('claude', rows(
    {message:{content:[{type:'tool_use',id:'t',name:'WebSearch'}]}},
    {message:{content:[{type:'tool_result',tool_use_id:'t',content:'private'}]}},
    {type:'result',result:'final'}
  ),true), {text:'final',searched:true})
  assert.deepEqual(parseOutput('gemini', JSON.stringify({response:'final',stats:{tools:{byName:{google_web_search:{success:1}}}}})),{text:'final',searched:true})
  assert.deepEqual(parseOutput('claude', rows({type:'result',result:'I searched'}),true),{text:'I searched'})
})

test('the brief contains recommendations, actual perspectives and pins', () => {
  const room = restore({messages:[
    {by:'you',text:'What next?'},{by:'codex',text:'A tree'},{by:'claude',text:'A garden'},
    {by:'codex',text:'Measure shade'},{by:'codex',text:'Try both',summary:true}
  ],pins:[3,55]}, [...ids])
  const output = brief(room)
  assert.match(output,/Recommendation · Codex/)
  assert.match(output,/A garden/)
  assert.match(output,/Pinned messages/)
  assert.match(output,/Measure shade/)
  assert.deepEqual(room.pins,[3])
})

test('only HTTPS links with visible destinations can be opened', () => {
  const chunks = splitLinks('[site](https://nodejs.org/en/) and https://example.org. http://local/ https://me:pw@example.org file:///test')
  assert.deepEqual(chunks.filter(p=>p.url).map(p=>p.url),['https://nodejs.org/en/','https://example.org/'])
  assert.match(chunks[0].text,/nodejs.org/)
})
