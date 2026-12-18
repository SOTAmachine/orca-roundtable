import { assert, test } from 'orca/testing'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { cliIds, freeDeepSeek, ids, selectable, type Turn } from './protocol.ts'
import { directory, discover } from './roster.ts'
import { discuss, restore } from './meeting.ts'
import { execute, flags, parseOutput } from './providers.ts'

const installed = {agents:cliIds.map(id=>({id}))}
const signal = new AbortController().signal

test('Orca discovery separates account status, installation, usage and plugin-owned DeepSeek',async ()=>{
  const calls:string[][] = []
  const accounts = {rateLimits:{copilotAuthConfigured:false,cursorAuthConfigured:false,
    deepseekApiKeyConfigured:true,gemini:{status:'unavailable'},kimi:{error:'Not signed in to Kimi Code'},
    grok:{status:'ok'}},antigravity:{activeAccountId:'chosen',currentAccount:{email:'private'},
    accounts:[{id:'chosen',email:'private'}]}}
  await discover(false,signal,async args=>{calls.push(args);return args[0]==='agent'? installed : accounts},async()=>[],id=>id!=='opencode')
  assert.deepEqual(calls,[['agent','installed'],['account','list']])
  const {roster} = directory(installed,accounts,false,()=>true)
  assert.ok(roster.synced && roster.deepSeekInOrca)
  assert.equal(roster.states.deepseek,'connect')
  assert.equal(roster.states.antigravity,'ready')
  assert.equal(roster.states.gemini,'local')
  for (const id of ['copilot','cursor','kimi'] as const) assert.equal(roster.states[id],'signin')
  assert.ok(!JSON.stringify(roster).includes('private'))
  assert.equal(directory({agents:[]},accounts,true,()=>true).roster.states.grok,'missing')
  assert.equal(directory(installed,accounts,true,()=>false).roster.states.deepseek,'ready')
  accounts.antigravity.currentAccount.email = 'different'
  assert.equal(directory(installed,accounts,true,()=>true).roster.states.antigravity,'profile')
  const fallback = directory(null,null,false,id=>id==='gemini').roster
  assert.ok(!fallback.synced)
  assert.deepEqual(ids.filter(id=>selectable(fallback.states[id])),['gemini'])
})

test('a listed free OpenCode model is independent of the direct DeepSeek login',async()=>{
  for (const id of [freeDeepSeek,freeDeepSeek+'x','deepseek/deepseek-flash','']) {
    const {roster} = await discover(false,signal,async args=>{
      if (args[1]==='installed') return installed
      if (args[1]==='list') return {opencode:{activeAccountId:'system'},rateLimits:{deepseekApiKeyConfigured:true}}
      if (!id) throw Error()
      return {models:[{id}]}
    },async()=>[],()=>true)
    assert.equal(roster.freeDeepSeekListed,id===freeDeepSeek)
    assert.equal(roster.states.deepseek,'connect')
    assert.deepEqual(roster.viaOpenCode,[])
  }
})

test('selected local account homes are scoped to the child and never exposed to the panel',async ()=>{
  const home = resolve('test-home')
  const accounts = {claude:{activeAccountIdsByRuntime:{host:'chosen'},accounts:[{id:'chosen',home}]},
    codex:{activeAccountId:'missing',accounts:[]}}
  const {roster,homes} = directory(installed,accounts,false,()=>true)
  assert.equal(roster.states.codex,'profile')
  assert.equal(roster.states.claude,'ready')
  assert.ok(!JSON.stringify(roster).includes('test-home'))
  const before = process.env.CLAUDE_CONFIG_DIR
  const answer = await execute('claude',{file:process.execPath,accountHome:homes.claude,
    args:['-e','console.log(process.env.CLAUDE_CONFIG_DIR)']},'sample',signal)
  assert.deepEqual(answer,{text:home})
  assert.equal(process.env.CLAUDE_CONFIG_DIR,before)
})

test('nine seats leave space for a chair and preserve the existing selection on refresh',async ()=>{
  assert.deepEqual(restore({people:['claude','gemini']},[...ids]).people,['claude','gemini'])
  const room = restore({people:[...ids],limit:6,chairId:'chair',autoChair:true,
    models:{antigravity:'test-model'},messages:[{by:'you',text:'@Antigravity pick one.'}]},[...ids])
  assert.ok(!('limit' in room))
  const calls:Turn[]=[]
  await discuss(room,{people:room.people,summary:false},signal,async turn=>{
    calls.push(turn)
    return {text:turn.agent === 'antigravity' ? '@Kimi pick one.' : '[[resolved]] Blue.'}
  },()=>{})
  assert.deepEqual(calls.map(t=>t.agent),['antigravity','kimi'])
  assert.equal(calls[0].model,'test-model')
  assert.ok(!calls[0].prompt.includes('undefined'))
})

test('Antigravity receives one stdin turn with strict session rules and exposes only its final result',async ()=>{
  const args = flags('antigravity','web')
  const policy = JSON.parse(args[args.indexOf('--settings')+1])
  assert.ok(args.includes('plan') && args.includes('--sandbox') && args.includes('--disable-slash-commands'))
  assert.equal(policy.toolPermission,'strict')
  for (const action of ['read_file','write_file','mcp','command']) assert.ok(policy.permissions.deny.includes(action+'(*)'))
  const mock = `let data='';process.stdin.on('data',c=>data+=c).on('end',()=>{
    const packet=JSON.parse(data)
    console.log(JSON.stringify({event:'step_update',text:'private'}))
    console.log(JSON.stringify({event:'result',result:{status:'SUCCESS',response:packet.message.content[0].text}}))
  })`
  const prompt = 'Two lines\nwith "quotes"'
  assert.deepEqual(await execute('antigravity',{file:process.execPath,args:['-e',mock]},prompt,signal),{text:prompt})
  assert.ok('error' in parseOutput('antigravity','{"event":"result","result":{"status":"ERROR","response":"private"}}'))
})

test('additional providers use restricted launch options and independent model fields',()=>{
  const kimi = flags('kimi','web')
  assert.match(readFileSync(kimi[kimi.indexOf('--agent-file')+1],'utf8'),/tools: \[\]/)
  assert.ok(flags('cursor','full').includes('ask'))
  assert.ok(flags('copilot','chat').includes('--deny-tool=ask_user'))
  assert.deepEqual(parseOutput('cursor','{"type":"result","result":"answer"}'),{text:'answer'})
  const panel=readFileSync(new URL('./panel.html',import.meta.url),'utf8')
  assert.ok(panel.includes('id="modelMenu"') && !panel.includes('id="limit"'))
  for (const id of ids) assert.ok(panel.includes('symbol id="'+id+'"'))
})
