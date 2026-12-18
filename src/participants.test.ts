import { assert, test } from 'orca/testing'
import { flags, parseOutput, execute } from './providers.ts'
import { deepSeek, verifyKey } from './deepseek.ts'
import { ids, maxReply, type Turn } from './protocol.ts'
import { discuss, restore, transcript } from './meeting.ts'
import { brief } from './brief.ts'

const signal = new AbortController().signal
const key = 'dummy-test-credential'

test('Grok can answer first and invite DeepSeek, with both represented in exports', async () => {
  const old = restore({ people: ['codex','gemini'], models: { codex: 'original' } }, [...ids])
  assert.deepEqual(old.people, ['codex','gemini'])
  assert.equal(old.models.grok, '')
  assert.equal(old.models.deepseek, '')
  const room = restore({ people: [...ids], limit: 4, models: { grok: 'one', deepseek: 'two' } }, [...ids])
  assert.ok(!('limit' in room))
  room.messages.push({ by: 'you', text: '@Grok what should we build?' })
  const calls: Turn[] = []
  await discuss(room, { people: room.people, summary: false }, signal, async turn => {
    calls.push(turn)
    return { text: turn.agent === 'grok' ? '@DeepSeek, how about a windmill?' : '[[resolved]] Try solar.' }
  }, () => {})
  assert.deepEqual(calls.map(t => [t.agent,t.model]), [['grok','one'],['deepseek','two']])
  assert.match(calls[1].prompt, /windmill/)
  assert.match(calls[1].prompt, /deepseek_web_search/)
  assert.equal(room.messages[2].replyTo, 1)
  assert.match(brief(room), /Grok[\s\S]*DeepSeek/)
  assert.match(transcript(room.messages), /## Grok[\s\S]*## DeepSeek/)
})

test('Grok chat denies tools, web limits the tool list and full retains permissions', () => {
  for (const mode of ['chat','web','full'] as const) {
    const args = flags('grok', mode)
    assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk')
    assert.equal(args.includes('--tools'), mode !== 'full')
    assert.equal(args.includes('--disable-web-search'), mode === 'chat')
    if (mode === 'chat') assert.equal(args[args.indexOf('--deny') + 1], '*')
    if (mode === 'web') assert.equal(args[args.indexOf('--tools') + 1], 'web_search')
    assert.ok(args.includes('--no-memory') && args.includes('--no-subagents'))
    assert.equal(args.at(-1), '-p')
  }
  const response = (success: boolean) => [
    { type:'thinking', text:'private' },
    { type:'tool_call', subtype:'completed', tool_call:{function:{name:'web_search',result:{success}}} },
    { type:'result', is_error:false, result:'final' }
  ].map(item => JSON.stringify(item)).join('\n')
  assert.deepEqual(parseOutput('grok',response(true),true),{text:'final',searched:true})
  assert.deepEqual(parseOutput('grok',response(false),true),{text:'final'})
  assert.ok('error' in parseOutput('grok','{"type":"result","is_error":true,"result":"private"}',true))
})

test('DeepSeek checks credentials without conversation data and sends only allowed tools', async () => {
  const requests: Request[] = []
  const mock: typeof fetch = async (url, init) => {
    const req = new Request(url,init)
    requests.push(req)
    return Response.json(req.method === 'GET' ? {data:[]} : {
      content:[{type:'thinking',thinking:'private'},{type:'text',text:'answer'}, {type:'web_search_tool_result',text:'private'}],
      usage: {server_tool_use: {web_search_requests: requests.length === 3 ? 1 : 0}}
    })
  }
  assert.deepEqual(await verifyKey(key,signal,mock), {})
  assert.equal(requests[0].url, 'https://api.deepseek.com/models')
  assert.equal(requests[0].body, null)
  assert.equal(requests[0].headers.get('authorization'), 'Bearer ' + key)
  for (const mode of ['chat','web','full'] as const) {
    const answer = await deepSeek(key,'question',mode,mode === 'chat' ? '' : 'custom',signal,mock)
    assert.deepEqual(answer, mode === 'web' ? {text:'answer',searched:true} : {text:'answer'})
    const req = requests.at(-1)!
    assert.equal(req.url,'https://api.deepseek.com/anthropic/v1/messages')
    assert.equal(req.redirect,'error')
    assert.equal(req.headers.get('x-api-key'), key)
    const body = JSON.parse(await req.text())
    assert.ok(!JSON.stringify(body).includes(key))
    assert.deepEqual(body.messages,[{role:'user',content:'question'}])
    assert.equal(body.model,mode === 'chat' ? 'deepseek-flash' : 'custom')
    const tools = mode === 'chat' ? [] : mode === 'web' ? ['deepseek_web_search'] : ['deepseek_web_search','deepseek_read_url']
    assert.deepEqual(body.tools ?? [],tools.map(name => ({type:name,name})))
  }
})

test('DeepSeek handles missing keys, cancellation, usage errors and reply limits safely', async () => {
  let sent = 0
  const mock = async () => { sent++; return new Response(key,{status:402}) }
  assert.ok('error' in await deepSeek(undefined,'hello','web','',signal,mock))
  assert.ok('error' in await verifyKey('invalid\nkey',signal,mock))
  assert.deepEqual(await deepSeek(key,'hello','web','',AbortSignal.abort(),mock), {error:'Stopped.'})
  assert.equal(sent,0)
  const failed = await deepSeek(key,'hello','web','',signal,mock)
  assert.ok('error' in failed && failed.error.includes('balance') && !failed.error.includes(key))
  const answer = await deepSeek(key,'hello','web','',signal,async () =>
    Response.json({content:[{type:'text',text:'x'.repeat(maxReply + 1)}]}))
  assert.ok('text' in answer && answer.text.length <= maxReply)
})

test('CLI children do not inherit the DeepSeek API key', async () => {
  const old = process.env.DEEPSEEK_API_KEY
  try {
    process.env.DEEPSEEK_API_KEY = key
    const result = await execute('grok',{file:process.execPath,args:['-e',
      'console.log(process.env.DEEPSEEK_API_KEY ? "present" : "absent")']},'test',signal)
    assert.deepEqual(result,{text:'absent'})
  } finally {
    if (old === undefined) delete process.env.DEEPSEEK_API_KEY
    else process.env.DEEPSEEK_API_KEY = old
  }
})
