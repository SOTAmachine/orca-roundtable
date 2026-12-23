import { assert, test, mountWorker } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openCodeExecutable } from './providers.ts'
import { applyLogins, linkedProviders, openAccounts, openCodeModel } from './accounts.ts'
import { directory, discover } from './roster.ts'
import { selectable } from './protocol.ts'
import { catalog } from './catalog.ts'
import { discuss, restore } from './meeting.ts'
import { apiIds, type Turn } from './protocol.ts'
import * as worker from './worker.ts'

const signal = new AbortController().signal
const installed={agents:[{id:'opencode'}]}
const accounts={opencode:{activeAccountId:'system'},rateLimits:{deepseekApiKeyConfigured:true}}

test('connection dialogs live inside the page body and cannot hide the panel',()=>{
  const html=readFileSync(new URL('./panel.html',import.meta.url),'utf8')
  assert.match(html,/^<!doctype html>/i)
  const tags=html.match(/<\/?dialog\b[^>]*>/g) ?? []
  assert.deepEqual(tags.filter(tag=>tag.startsWith('<dialog')).map(tag=>tag.split('"')[1]).sort(),
    ['accountHelp','chairSetup','connect','executeDialog','handoffDialog','historyDialog','modelMenu','projectDialog','replaceDialog','setup'])
  for (let i=0;i<tags.length;i+=2) {
    assert.ok(html.indexOf(tags[i])>html.indexOf('<body>'))
    assert.match(tags[i],/^<dialog id=/)
    assert.equal(tags[i+1],'</dialog>')
  }
  assert.ok(html.lastIndexOf('</dialog>')<html.indexOf('</body>'))
})

test('Windows resolves the OpenCode 2 native binary and the legacy npm layout',()=>{
  for (const pkg of ['@opencode/cli','opencode-ai/node_modules/opencode-windows-x64']) {
    const file=join('npm','node_modules',pkg,'bin','opencode.exe')
    assert.equal(openCodeExecutable('npm','x64',path=>path===file),file)
  }
  assert.equal(openCodeExecutable('npm','x64',()=>false),undefined)
  const agents=[{id:'opencode'},{id:'opencode2',name:'OpenCode 2'}]
  assert.deepEqual(directory({agents},accounts,[],()=>true).roster.extra,[])
})

test('OpenCode 2 needs a matching group and a usable connection',()=>{
  assert.deepEqual(linkedProviders([{id:'deepseek',name:'DeepSeek',connections:[{type:'env',name:'DEEPSEEK_API_KEY'}]}]),['deepseek'])
  assert.deepEqual(linkedProviders([{id:'deepseek',connections:[{type:'api',active:false}]},
    {id:'deepseek'},{id:'deepseek',connections:[]},{id:'other',name:'DeepSeek',connections:[{type:'api'}]}]),[])
})

test('a billing meter, catalog name or inactive account cannot enable chat',()=>{
  const {roster} = directory(installed,accounts,[],()=>true)
  assert.equal(roster.states.deepseek,'connect')
  const providers = linkedProviders({accounts:[{name:'deepseek'},{integrationID:'deepseek',active:false},
    {provider:'minimax',connected:false},{providerID:'opencode-go',disabled:true},{provider:'unknown'}]})
  applyLogins(roster,providers)
  assert.deepEqual(roster.viaOpenCode,[])
  assert.equal(roster.states.deepseek,'connect')
})

test('use exact OpenCode integrations only for matching profiles and preserve direct connections',()=>{
  const providers = linkedProviders([{providerID:'opencode-go',name:'private'},{integration:'deepseek'},
    {provider:{id:'minimax'}},{provider:'deepseek'}])
  assert.deepEqual(providers,[...apiIds])
  const {roster}=directory(installed,accounts,['minimax'],()=>true)
  applyLogins(roster,providers)
  assert.deepEqual(roster.viaOpenCode,['opencodego','deepseek'])
  assert.equal(roster.states.minimax,'unverified')
  assert.equal(roster.states.deepseek,'ready')
  assert.ok(!JSON.stringify(roster).includes('private'))
  for (const profile of [null,{opencode:{activeAccountId:'other'}}]) {
    const unmatched=directory(installed,profile,[],()=>true).roster
    applyLogins(unmatched,providers)
    assert.equal(unmatched.states.deepseek,'connect')
  }
})

test('model discovery and selection stay scoped to the logged-in provider',async ()=>{
  const models = await catalog('deepseek',signal,async()=>{throw Error('Key lookup forbidden')},async args=>{
    assert.equal(args.at(-1),'opencode')
    return {models:[{id:'deepseek/one'},{id:'other/two'},{id:'deepseek-copy/three'}]}
  },true)
  assert.equal(models.source,'orca')
  assert.deepEqual(models.models.map(m=>m.id),['one'])
  assert.equal(openCodeModel('deepseek','one'),'deepseek/one')
  assert.equal(openCodeModel('deepseek','deepseek/one'),'deepseek/one')
  assert.equal(openCodeModel('opencodego','model'),'opencode-go/model')
  assert.equal(openCodeModel('minimax',''),'minimax/MiniMax-M2.7')
})

test('reused CLI logins require Full tools, get text only and never silently switch routes',async ()=>{
  const room = restore({people:['codex','deepseek'],messages:[{by:'you',text:'Which park?'}]},['codex','deepseek'])
  for (const full of [false,true]) {
    const calls:Turn[]=[]
    await discuss(room,{people:room.people,summary:false,full,viaOpenCode:['deepseek'],
      page:{url:'https://example.org',text:'parks',capture:'private-handle'}},signal,
      async turn=>{calls.push(turn);return {text:'[[pass]]'}},()=>{})
    assert.equal(calls.length,full?2:1)
    if (full) {
      assert.equal(calls[1].viaOpenCode,true)
      assert.ok(!calls[1].capture && !calls[1].prompt.includes('Two images'))
      assert.match(calls[1].prompt,/Web search is ON for this turn: this seat has no tools/)
    }
  }
  const host = await mountWorker(worker)
  try {
    for (const extra of [{access:'chat' as const},{access:'full' as const,capture:'bad'}]) {
      const answer = await host.request('room.reply',{...extra,agent:'deepseek',prompt:'Test',viaOpenCode:true})
      assert.ok('error' in answer && answer.error.includes('Full tools'))
    }
  } finally {await host.deactivate()}
})

test('account navigation stops on the account list and refuses ambiguous menus or window changes',async ()=>{
  for (const mode of ['ready','changed','duplicate']) {
    const screens=[
      '0 window Orca\n31 button Account, Secondary Actions: Expand',
      '60 menu Account\n61 menu item Settings'+(mode==='duplicate'?'\n62 menu item Settings':''),
      '37 button AI Provider Accounts\n67 button Close settings',
      '37 button AI Provider Accounts\n67 button Close settings\n70 heading AI Accounts\n75 button Add account'
    ]
    const calls:string[][]=[]
    const ok = await openAccounts(signal,async args=>{
      calls.push(args)
      return {snapshot:{window:{id:mode==='changed' && calls.length>1?'other':'main'},treeText:screens.shift()}}
    })
    assert.equal(ok,mode==='ready')
    assert.equal(calls.length,mode==='ready'?4:2)
    assert.ok(calls.every(args=>args.includes('--no-screenshot') && !args.includes('--restore-window')))
    if (ok) assert.deepEqual(calls.slice(1).map(args=>args[args.indexOf('--element-index')+1]),['31','61','37'])
  }
})

test('a saved seat survives absence and only a linked Z.AI Coding Plan enables GLM',()=>{
  const room=restore({people:['claude','glm','invalid'],models:{glm:'glm-test'}},['claude'])
  assert.deepEqual(room.people,['claude','glm'])
  assert.equal(restore(JSON.parse(JSON.stringify(room)),['claude','glm']).models.glm,'glm-test')
  const {roster}=directory(installed,accounts,[],()=>true)
  applyLogins(roster,linkedProviders([{id:'zai-coding-plan',connections:[]},{provider:'opencode'}]))
  assert.equal(roster.states.glm,'signin')
  applyLogins(roster,linkedProviders([{id:'zai-coding-plan',connections:[{type:'api'}]}]))
  assert.equal(roster.states.glm,'ready')
})

test('GLM distinguishes a failed login check from a verified empty account list',async()=>{
  for(const mode of ['sync','timeout','command','empty','linked']){
    const result=await discover([],signal,async args=>{
      if(args[0]==='account' && mode==='sync') throw Error()
      return args[0]==='account'?accounts:installed
    },async()=>{
      if(mode==='command' || mode==='timeout') throw Error(mode)
      return mode==='empty'?[]:['glm']
    },()=>true)
    const state=result.roster.states.glm
    assert.equal(state,mode==='empty'?'signin':mode==='linked'?'ready':'unknown')
    assert.equal(selectable(state),mode==='linked')
  }
})
