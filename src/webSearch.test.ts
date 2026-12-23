import { assert, test } from 'orca/testing'
import { adaptiveMeeting, challengeTurn, recheckTurn, type AdaptiveRoom } from './adaptive.ts'
import { reviewTurn } from './evidenceReview.ts'
import { restore, type Job } from './meeting.ts'
import { flags, parseOutput } from './providers.ts'
import { claimsSearch, type Agent, type Answer, type ChairRequest, type Turn } from './protocol.ts'
import { mobileView } from './mobile.ts'

// Synthetic output only. No provider is started and no model is called.
const events=(...rows:unknown[])=>rows.map(row=>JSON.stringify(row)).join('\n')
const pair=(args:string[],flag:string)=>args[args.indexOf(flag)+1]
const people:Agent[]=['codex','claude','grok']
const room=()=>restore({people,web:true,notes:'',models:{},messages:[{by:'you',text:'Which release is newest?',dispatch:{people,debate:true}}]},people)

test('build args: each provider gets its search option under Web search and loses it under Chat only',()=>{
  const codex=flags('codex','web')
  // Live search is requested explicitly, after the user's own config has been set aside, with the shell and apps off.
  assert.deepEqual(codex.slice(-3),['-c','web_search="live"','-'])
  assert.ok(codex.includes('--ignore-user-config'))
  assert.deepEqual([pair(codex,'--sandbox'),codex.filter((a,i)=>codex[i-1]==='--disable')],['read-only',['shell_tool','apps']])
  assert.ok(codex.includes('--json'),'events are requested, so a search can be seen')
  assert.deepEqual(flags('codex','chat').slice(-3),['-c','web_search="disabled"','-'])
  assert.ok(flags('codex','chat').includes('--ignore-user-config'))
  // Full tools is only ever chosen by the host. It keeps live search and drops the restrictions.
  const full=flags('codex','full')
  assert.deepEqual(full.slice(-3),['-c','web_search="live"','-'])
  assert.ok(!full.includes('--disable') && !full.includes('--ignore-user-config'))

  const claude=flags('claude','web')
  assert.deepEqual([pair(claude,'--tools'),pair(claude,'--allowedTools')],['WebSearch,WebFetch','WebSearch,WebFetch'])
  assert.ok(claude.includes('--restricted') && claude.includes('--strict-mcp-config') && claude.includes('stream-json'))
  assert.equal(pair(flags('claude','chat'),'--tools'),'')
  assert.ok(!flags('claude','chat').includes('--allowedTools'))

  const grok=flags('grok','web')
  assert.equal(pair(grok,'--tools'),'web_search')
  assert.ok(!grok.includes('--disable-web-search'))
  assert.equal(pair(flags('grok','chat'),'--tools'),'none')
  assert.ok(flags('grok','chat').includes('--disable-web-search'))

  assert.match(pair(flags('gemini','web'),'--policy'),/[\\/]search\.toml$/)
  assert.match(pair(flags('gemini','chat'),'--policy'),/no-search\.toml$/)
})

test('build args by step: openings and rechecks may search, reviews and tests of a recheck may not',()=>{
  const r=room()
  const finding={id:'C1',claim:'The latest stable release is 1.2.3.',by:'Codex',agent:'codex' as Agent,message:1,kind:'fact' as const,state:'reported' as const}
  const recheck=recheckTurn(r,'codex',finding)
  const review=reviewTurn(r,'claude',[{id:'C1',text:finding.claim,by:'Codex',agent:'codex',message:1,kind:'fact',score:1,linked:false}],[])
  const retest=challengeTurn(r,'grok',finding,[])
  assert.deepEqual([recheck.access,review.access,retest.access],['web','chat','chat'])
  assert.ok(flags('codex',recheck.access!).includes('web_search="live"'))
  assert.match(recheck.prompt,/Use your native web_search tool/)
  assert.ok(flags('claude',review.access!).every(arg=>!/WebSearch/.test(arg)))
  assert.match(review.prompt,/Do not use tools|no tools|without tools/i)
  assert.ok(flags('grok',retest.access!).includes('--disable-web-search'))
  assert.match(retest.prompt,/Do not use tools, web search/)
})

test('searched comes from a tool event, never from what the advisor writes',()=>{
  const say='I searched the web and checked three sources. The latest release is 1.2.3, see https://example.org/r.'
  // Codex: a completed web_search item, not the text.
  const none=parseOutput('codex',events({type:'item.completed',item:{type:'agent_message',text:say}}),true)
  assert.deepEqual(none,{text:say})
  const seen=parseOutput('codex',events({type:'item.completed',item:{type:'web_search',status:'completed',query:'q'}},
    {type:'item.completed',item:{type:'agent_message',text:'The latest release is 1.2.3.'}}),true)
  assert.equal(seen.searched,true)
  for(const item of [{type:'web_search',status:'failed'},{type:'web_search',status:'completed',error:{message:'blocked'}},{type:'command_execution',status:'completed'}])
    assert.equal(parseOutput('codex',events({type:'item.completed',item},{type:'item.completed',item:{type:'agent_message',text:say}}),true).searched,undefined)
  assert.equal(parseOutput('codex',events({type:'item.started',item:{type:'web_search'}},{type:'item.completed',item:{type:'agent_message',text:say}}),true).searched,undefined)

  // Claude: a search or a page read whose result came back. A refused or failed call is not a search.
  const claude=(name:string,result:Record<string,unknown>={})=>parseOutput('claude',events(
    {type:'assistant',message:{content:[{type:'tool_use',name,id:'t',input:{}}]}},
    {type:'user',message:{content:[{type:'tool_result',tool_use_id:'t',content:'x',...result}]}},
    {type:'result',subtype:'success',result:say}),true)
  assert.equal(claude('WebSearch').searched,true)
  assert.equal(claude('WebFetch').searched,true)
  assert.equal(claude('WebSearch',{is_error:true}).searched,undefined)
  assert.equal(claude('Read').searched,undefined)
  assert.equal(parseOutput('claude',events({type:'result',subtype:'success',result:say}),true).searched,undefined)
  assert.equal(parseOutput('claude',events({type:'assistant',message:{content:[{type:'tool_use',name:'WebSearch',id:'t',input:{}}]}},
    {type:'result',subtype:'success',result:say}),true).searched,undefined,'a call without its result is not a search')

  // Grok: a completed web_search call that succeeded.
  const grok=(success:boolean)=>parseOutput('grok',events({type:'tool_call',subtype:'completed',tool_call:{function:{name:'web_search',result:{success}}}},
    {type:'result',result:say}),true)
  assert.equal(grok(true).searched,true)
  assert.equal(grok(false).searched,undefined)
  assert.equal(parseOutput('grok',events({type:'result',result:say}),true).searched,undefined)
})

test('a reply that says it searched is marked as a claim, apart from a verified search',()=>{
  for(const text of ['I searched the web and found 1.2.3.','I re-read both just now.','We looked it up: the tag is 1.2.3.','I’ve checked the web for this.',
    'My search found two release pages.','I just fetched the release page.'])
    assert.equal(claimsSearch(text),true,text)
  for(const text of ['You couldn’t verify the release assets.','Codex searched for the tag.','The latest release is 1.2.3, see https://example.org/r.',
    'I would check the release page before upgrading.','I cannot search the web here.','Search the catalog first.'])
    assert.equal(claimsSearch(text),false,text)
  const r=room()
  r.messages.push({by:'codex',text:'I searched the web and found 1.2.3.',phase:'opening'},{by:'claude',text:'I searched the web and found 1.2.3.',phase:'opening',searched:true},
    {by:'grok',text:'I would wait.',phase:'opening'})
  const view=mobileView(r).messages
  assert.deepEqual(view.map(m=>[m.searched,(m as {claimed?:boolean}).claimed===true]),[[false,false],[false,true],[true,false],[false,false]])
})

test('a recheck that lists sources without a search event adds no evidence and confirms nothing',async()=>{
  const source={title:'Release v1.2.4',url:'https://github.com/SOTAmachine/orca-roundtable/releases/tag/v1.2.4',date:new Date().toISOString().slice(0,10),excerpt:'v1.2.4 is the latest stable release.'}
  const run=async(searched:boolean)=>{
    const r=restore({sessionId:'s',people,chairId:'c',autoChair:true,web:true,notes:'',models:{},
      messages:[{by:'you',text:'Is next week a good time for the reading room to update Nexus, its discussion plugin for Orca, to its newest stable release? Say update or wait, with dates for your sources.',at:1,dispatch:{people,debate:true}}]},people) as AdaptiveRoom
    const kinds:string[]=[]
    const reply=async (turn:Turn):Promise<Answer>=>{
      const p=turn.prompt
      const kind=p.includes('independent evidence reviewer')?'review':p.includes('read-only public fact checker')?'recheck':
        p.includes('Test that recheck')?'retest':p.includes('Anonymous peer review')?'challenge':'opening'
      kinds.push(kind)
      if(kind==='opening') return {text:{codex:'The latest stable release is 1.2.3.',claude:'The latest stable release is 1.2.4.',grok:'I would wait for a quiet day.'}[turn.agent as 'codex'] ?? 'I would wait.'}
      if(kind==='challenge') return {text:'I would still take a backup first.'}
      if(kind==='recheck') return {text:JSON.stringify([source]),...(searched?{searched:true}:{})}
      if(kind==='review') return {text:JSON.stringify(p.split('\n').filter(l=>/^C\d+ /.test(l)).map(l=>({claim:l.slice(0,l.indexOf(' ')),
        verdict:l.includes('1.2.4')?'supported':'contradicted',evidence:'E1',quote:'v1.2.4 is the latest stable release'})))}
      return {text:'The source is primary and dated.'}
    }
    const job:Job={people,summary:false,debate:true,chair:{id:'c',name:'Atlas',agent:'claude'}}
    const state=(await adaptiveMeeting({room:r,job,signal:new AbortController().signal,reply,
      consult:async(_:ChairRequest)=>({name:'Atlas',text:'[[research]] Check the release page.'}),changed:()=>{},sources:()=>[]}))!
    return {r,state,kinds}
  }
  const claimed=await run(false)
  assert.equal(claimed.state.reason,'The recheck did not confirm a search. No new evidence.')
  assert.equal(claimed.state.stop,'no-progress')
  assert.ok(!claimed.r.messages.some(m=>m.text.startsWith('Recheck of')))
  assert.ok(!claimed.r.messages.some(m=>m.searched))
  assert.ok(claimed.r.review!.findings.every(f=>f.state!=='confirmed'))
  assert.ok(!claimed.kinds.includes('retest'))
  // The same reply with a search event is used, and the message it posts is marked from that event.
  const verified=await run(true)
  const posted=verified.r.messages.find(m=>m.text.startsWith('Recheck of'))!
  assert.equal(posted.searched,true)
  // The source it returned is shown with the claim. A source an advisor fetched confirms nothing.
  assert.ok(verified.r.review!.findings.every(f=>f.state!=='confirmed'))
  assert.ok(verified.r.review!.findings.some(f=>f.state==='reported'))
})
