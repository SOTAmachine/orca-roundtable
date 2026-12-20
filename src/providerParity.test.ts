import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { mock } from 'node:test'
import { cliIds, ids, providerOrder, providerNames, selectable, type Agent } from './protocol.ts'
import { directory } from './roster.ts'
import { addressed, discuss, restore } from './meeting.ts'
import { catalog } from './catalog.ts'
import { flags, parseOutput, execute } from './providers.ts'
import { planModels, planReply } from './planApi.ts'
import * as main from './worker.ts'

const signal = new AbortController().signal
const installed = {agents:cliIds.filter(id=>id!=='glm').map(id=>({id}))}

test('the picker lists Orca providers once and distinguishes account meters from logins',()=>{
  assert.deepEqual([...providerOrder].sort(),[...ids].sort())
  assert.deepEqual(providerOrder.slice(0,13).map(id=>providerNames[id]),['Codex','Claude','Antigravity',
    'Gemini CLI (legacy)','Grok (xAI)','OpenCode','OpenCode Go','Devin','MiniMax','Cursor','GitHub Copilot','GLM Coding Plan','DeepSeek API'])
  const accounts={opencode:{activeAccountId:'system'},devin:{activeAccountId:'private'},
    rateLimits:{minimaxApiKeyConfigured:true,opencodeGoApiKeyConfigured:true,zcodePlanApiKeyConfigured:true,
      muse:{provider:'muse',email:'private'},opencodeGo:{provider:'opencode-go'},zcode:{provider:'zcode'}}}
  const {roster} = directory(installed,accounts,[],()=>true)
  assert.equal(roster.states.opencode,'local')
  assert.equal(roster.states.devin,'profile')
  assert.equal(roster.states.glm,'unknown')
  assert.ok(!selectable(roster.states.glm))
  assert.deepEqual(roster.extra,['Muse'])
  assert.equal(roster.states.opencodego,'connect')
  assert.equal(roster.states.minimax,'connect')
  assert.ok(!JSON.stringify(roster).includes('private'))
  const missing = directory({agents:[]},accounts,['minimax'],()=>false).roster
  assert.equal(missing.states.glm,'missing')
  assert.equal(missing.states.minimax,'unverified')
  assert.ok(selectable(missing.states.minimax))
})

test('OpenCode Go mentions stay separate from OpenCode and Full tools gates local CLIs',async ()=>{
  const people:Agent[]=['opencode','opencodego','devin','glm','minimax']
  assert.deepEqual(addressed('@OpenCode Go thoughts?',people),['opencodego'])
  assert.deepEqual(addressed('@OpenCode and @GLM Coding Plan',people),['opencode','glm'])
  const room = restore({people,messages:[{by:'you',text:'Pick one.'}]},people)
  const heard:Agent[]=[]
  await discuss(room,{people,summary:false},signal,async turn=>{
    heard.push(turn.agent)
    return {text:'[[pass]]'}
  },()=>{})
  assert.deepEqual(heard,['opencodego','minimax'])
})

test('GLM is bound to the Coding Plan provider in the catalog and launch',async ()=>{
  const data = await catalog('glm',signal,async()=>null,async args=>{
    assert.equal(args.at(-1),'opencode')
    return {models:[{id:'other/model'},{id:'zai-coding-plan/glm-test'}]}
  })
  assert.deepEqual(data.models.map(row=>row.id),['glm-test'])
  assert.deepEqual(flags('glm','full','glm-test'),['run','--format','json','--model','zai-coding-plan/glm-test'])
  assert.ok(!flags('devin','full').includes('--respect-workspace-trust'))
  const events = [{type:'reasoning',part:{text:'hidden'}},{type:'text',part:{text:'answer'}}].map(e=>JSON.stringify(e)).join('\n')
  assert.deepEqual(parseOutput('glm',events),{text:'answer'})
  const command={file:process.execPath,args:['-e',`process.stdin.on('data',data=>console.log(JSON.stringify({type:'text',part:{text:String(data)}})))`]}
  assert.deepEqual(await execute('opencode',command,'plain input',signal),{text:'plain input'})
})

test('plan API adapters send only text to fixed hosts and return final answers',async ()=>{
  for (const agent of ['opencodego','minimax'] as const) {
    const mini = agent==='minimax'
    const answer=await planReply(agent,'demo-test-key','test-model','question',signal,async (url,init)=>{
      assert.equal(url,mini?'https://api.minimax.io/anthropic/v1/messages':'https://opencode.ai/inference/go/openai/v1/chat/completions')
      assert.equal(init?.redirect,'error')
      assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer demo-test-key')
      const body=JSON.parse(String(init?.body))
      assert.equal(body.model,'test-model')
      assert.deepEqual(body.messages,[{role:'user',content:'question'}])
      assert.ok(!body.tools)
      return Response.json(mini ? {content:[{type:'thinking',text:'hidden'},{type:'text',text:'hello'}]}
        : {choices:[{message:{content:'<think>hidden</think>hello'}}]})
    })
    assert.deepEqual(answer,{text:'hello'})
    const denied=await planReply(agent,'demo-test-key','','question',signal,async()=>new Response('private',{status:401}))
    assert.ok('error' in denied && !denied.error.includes('private'))
  }
  assert.deepEqual(await planModels('opencodego','demo-test-key',signal,async (_,init)=>{
    assert.ok(!new Headers(init?.headers).has('Authorization'))
    return Response.json({data:[{id:'chat'},{id:'embedding-1'},{id:'old',deprecated:true}]})
  }),[{id:'chat'}])
})

test('Parallax stores each key separately and never verifies by sending a paid message',async ()=>{
  const host = mockHost({ results:{'secrets.protection':{status:'os-keyring'}} })
  const worker=await mountWorker(main,{host})
  const network=mock.method(globalThis,'fetch',async()=>Response.json({}))
  try {
    for (const agent of ['opencodego','minimax'] as const) {
      assert.deepEqual(await worker.request('room.connect',{agent,apiKey:'test-'+agent}),{})
    }
    assert.equal(network.mock.callCount(),0)
    assert.deepEqual(await worker.request('room.disconnect',{agent:'opencodego'}),{})
    assert.deepEqual(host.data().secrets,{'minimax-api-key':'test-minimax'})
    assert.ok('error' in await worker.request('room.reply',{agent:'opencodego',prompt:'test'}))
    assert.equal(network.mock.callCount(),0)
    assert.deepEqual(host.data().storage,{})
    assert.ok(!JSON.stringify(worker.logs).includes('test-minimax'))
  } finally { network.mock.restore(); await worker.deactivate() }
})
