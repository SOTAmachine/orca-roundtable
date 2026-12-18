import { assert, test, mountWorker } from 'orca/testing'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { flags } from './providers.ts'
import { visualInput, geminiConversation } from './vision.ts'
import { captureSite, type Images } from './capture.ts'
import { deepSeek } from './deepseek.ts'
import { discuss, restore, website } from './meeting.ts'
import { ids, textAdvisor, type Turn } from './protocol.ts'
import * as worker from './worker.ts'

const images: Images = ['ZGVza3RvcA==','cGhvbmU=']
const prompt = 'private prompt'
const page = {url:'https://example.org/', text:'Website text', capture:'private-reference'}

test('signed-out visual captures are disabled for unsafe addresses and cancelled reads', async () => {
  const signal = new AbortController().signal
  for (const url of ['file:///sensitive', 'http://example.org/', 'https://127.0.0.1/', 'https://me:pwd@example.org/', 'bad']) {
    assert.equal(await captureSite(url, signal),null)
  }
  assert.equal(await captureSite(page.url,AbortSignal.abort()),null)
})

test('the room shares a reference, never the images or reference in prompts, saved chat or summaries', async () => {
  const room = restore({people:[...ids],messages:[{by:'you',text:'Review https://example.org/'},
    {by:'you',text:'What about the mobile layout?'}]}, [...ids])
  assert.equal(website(room.messages),page.url)
  const calls: Turn[] = []
  async function run(summary:boolean) {
    calls.length = 0
    await discuss(room,{people:[...ids],summary,page},new AbortController().signal, async turn => {
      calls.push(turn)
      return {text:'[[resolved]] answer ' + turn.agent}
    },()=>{})
  }
  await run(false)
  assert.equal(calls.filter(t=>t.capture).length,5)
  for (const t of calls) {
    assert.equal(t.capture,textAdvisor(t.agent) ? undefined : page.capture)
    assert.equal(t.prompt.includes('Two images'),!textAdvisor(t.agent))
    assert.ok(!t.prompt.includes(page.capture))
    assert.equal(!!room.messages.find(m=>m.by === t.agent)?.visual,!textAdvisor(t.agent))
  }
  assert.ok(room.messages.at(-1)?.visual)
  assert.ok(!JSON.stringify(room).includes(page.capture))
  await run(true)
  assert.ok(!calls[0].capture && !calls[0].prompt.includes('Two images'))
  room.web = false
  await run(false)
  assert.ok(calls.every(t=>!t.capture && !t.prompt.includes('Two images')))
})

test('Codex, Grok and Claude use ordered image blocks or files without exposing the prompt in argv', () => {
  const cwd = mkdtempSync(join(tmpdir(),'roundtable-test-'))
  try {
    for (const agent of ['codex','grok','claude'] as const) {
      const data = visualInput(agent,flags(agent,'web'),prompt,images,cwd)
      assert.ok(!data.args.includes(prompt))
      if (agent === 'codex') {
        assert.equal(data.stdin,prompt)
        assert.deepEqual(data.args.filter(a=>a.endsWith('.jpg')).map(path=>readFileSync(path,'utf8')),['desktop','phone'])
      } else if (agent === 'grok') {
        assert.ok(data.args.includes('dontAsk') && data.args.includes('--no-memory'))
        const blocks = JSON.parse(readFileSync(data.args.at(-1)!,'utf8'))
        assert.equal(blocks[0].text,prompt)
        assert.deepEqual([blocks[1].data,blocks[2].data],images)
      } else {
        assert.ok(data.args.includes('--restricted') && data.args.includes('--strict-mcp-config'))
        const blocks = JSON.parse(data.stdin).message.content
        assert.deepEqual([blocks[1].source.data,blocks[2].source.data],images)
      }
    }
  } finally { rmSync(cwd,{recursive:true,force:true}) }
})

test('Gemini requires plan mode, denies permission prompts and returns only visible chunks', () => {
  for (const mode of ['default','plan']) {
    const packets:any[] = []
    let answer = ''
    let failure = ''
    const read = geminiConversation('cwd',prompt,images,s=>packets.push(JSON.parse(s)),s=>{answer=s},s=>{failure=s})
    const push = (x:object) => read(JSON.stringify(x)+'\n')
    push({id:1,result:{agentCapabilities:{promptCapabilities:{image:true}}}})
    push({id:2,result:{modes:{currentModeId:mode},sessionId:'abc'}})
    if (mode !== 'plan') {
      assert.ok(failure && !JSON.stringify(packets).includes(prompt))
      continue
    }
    assert.deepEqual(packets[2].params.prompt.slice(1).map((p:any)=>p.data),images)
    push({id:12,method:'session/request_permission'})
    assert.equal(packets.at(-1).result.outcome.outcome,'cancelled')
    for (const type of ['agent_thought_chunk','agent_message_chunk']) {
      push({method:'session/update',params:{sessionId:'abc',update:{sessionUpdate:type,content:{type:'text',text:type}}}})
    }
    push({id:3,result:{stopReason:'end_turn'}})
    assert.equal(JSON.parse(answer).response,'agent_message_chunk')
  }
})

test('DeepSeek sends inline JPEGs directly to its vision endpoint', async () => {
  let body:any
  const answer = await deepSeek('dummy-key',prompt,'web','',new AbortController().signal,async (url,options)=>{
    body = JSON.parse(String(options?.body))
    return Response.json({choices:[{message:{content:String(url)}}]})
  },images)
  assert.deepEqual(answer,{text:'https://api.deepseek.com/chat/completions'})
  assert.equal(body.model,'deepseek-flash')
  assert.deepEqual(body.messages[0].content.slice(1).map((p:any)=>p.image_url.url),images.map(i=>'data:image/jpeg;base64,'+i))
})

test('expired or invented capture handles fail without launching a model', async () => {
  const plugin = await mountWorker(worker)
  try {
    assert.equal(await plugin.request('room.release',{capture:'missing'}),false)
    for (const access of ['web','chat'] as const) {
      const answer = await plugin.request('room.reply',{agent:'codex',prompt,access,capture:'missing'})
      assert.ok('error' in answer && answer.error.includes('expired'))
    }
  } finally { await plugin.deactivate() }
})
