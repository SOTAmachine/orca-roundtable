import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {adaptiveBounds,adaptiveMeeting,deeperOffer,type AdaptiveOptions} from './adaptive.ts'
import {atlasBrief} from './atlasView.ts'
import {controlStamp,restore} from './meeting.ts'
import {executionPlan} from './execution.ts'
import {composer} from './mobile.ts'
import {chairRoom,maxReply,type Agent,type Turn} from './protocol.ts'

const people:Agent[]=['codex','claude']
const chair={id:'atlas',name:'Atlas',agent:'codex'}
function fixture(){
  const room=restore({people,web:true,length:'adaptive',format:'debate',chairId:'atlas',autoChair:true,
    messages:[{by:'you',at:1,text:'Should we install Nexus?',dispatch:{people,debate:true,access:'web'}}]},people)
  const sent:Turn[]=[]
  const summaries:string[]=[]
  const options:AdaptiveOptions={room,signal:new AbortController().signal,job:{people,chair,summary:false,debate:true},
    positions:true,research:true,changed(){},sources:()=>[],reply:async (turn,_signal,_done,kind)=>{
      sent.push(turn)
      if(kind==='recheck') return {text:'[]',searched:true}
      if(turn.prompt.includes('Final position round')) return {text:'I recommend waiting until rollback is tested.'}
      if(turn.prompt.includes('Anonymous peer review'))return {text:'I would test rollback against the other estimate.'}
      if(sent.length===1)room.messages.push({by:'you',note:'pending',text:'Include downtime.',at:2})
      return {text:turn.agent==='codex'?'Nexus requires Python 3.':'Nexus supports Windows 10.'}
    },consult:async r=>{
      summaries.push(r.discussion)
      return {name:'Atlas',text:'[[settled]] Recommendation — Wait for the rollback test.\nNext action — Test the backup.'}
    }}
  return {room,sent,summaries,options}
}
test('new Adaptive budget covers each position, two independent checks and one synthesis',async()=>{
  const f=fixture()
  const run=(await adaptiveMeeting(f.options))!
  assert.equal(run.requests.ceiling,16)
  assert.equal(adaptiveBounds(3,{positions:true,chair:true,research:true}).requests,19)
  assert.equal(adaptiveBounds(2,{positions:true,chair:true,research:true}).ms,600000)
  assert.equal(run.requests.discussion,6)
  assert.equal(run.requests.recheck,2)
  assert.equal(run.requests.used,f.sent.length+1)
  assert.equal(run.requests.chair,1)
  assert.ok(run.requests.used<=run.requests.ceiling)
  assert.deepEqual(f.room.messages.filter(m=>m.phase==='position').map(m=>m.by),people)
  for(const t of f.sent.slice(0,2)){
    assert.match(t.prompt,/several paragraphs|structured list/i)
    assert.match(t.prompt,/technique|method/i)
    assert.match(t.prompt,/sources.*dates/i)
    assert.doesNotMatch(t.prompt,/75 words|one short line/)
  }
  for(const t of f.sent.slice(2,4)){
    assert.match(t.prompt,/what it adds.*conflicts.*wrong or weak.*leaves uncovered/i)
    assert.match(t.prompt,/Include downtime/)
    // Each reviewer has the other answer and not its own.
    assert.equal(t.prompt.includes('Nexus supports Windows 10'),t.agent==='codex')
    assert.equal(t.prompt.includes('Nexus requires Python 3'),t.agent==='claude')
  }
  for(const t of f.sent.slice(4,6)){
    assert.match(t.prompt,/Final position round/)
    assert.match(t.prompt,/test rollback against/)
    assert.match(t.prompt,/Include downtime/)
    assert.equal(t.access,'chat')
  }
  assert.ok(f.summaries[0].includes('waiting until rollback'))
  const checks=f.sent.filter(t=>t.prompt.includes('Check exactly one claim'))
  assert.notEqual(checks[0].prompt.split('\n')[3],checks[1].prompt.split('\n')[3])
  const b=atlasBrief(f.room)
  assert.match(b.plain!.advice,/Wait for the rollback test/)
  assert.ok(b.held && executionPlan(f.room).problem)
  assert.doesNotMatch(composer(f.room,{send:async()=>true,control:async()=>true}).resume??'',/Continue/)
})
test('no idle Continue on desktop or phone and no invitation to prompt again',()=>{
  for(const name of ['panel.html','mobile.html']){
    const text=readFileSync(new URL(name,import.meta.url),'utf8')
    assert.doesNotMatch(text,/>Continue<\/button>|[|][|] 'Continue'/)
  }
})

test('only a current limited run can buy one extra round, with its own stated cost',async()=>{
  const f=fixture()
  const initial=(await adaptiveMeeting({...f.options,rounds:0}))!
  assert.equal(initial.stop,'budget')
  const used=initial.requests.used
  const room=restore(JSON.parse(JSON.stringify(f.room)),people)
  const editor=composer(room,{chair:'Atlas',send:async()=>true,control:async()=>true})
  assert.equal(editor.action,'deeper')
  assert.equal(editor.resume,'Go deeper · up to 4 more requests · 4 min')
  assert.notEqual(editor.stamp,controlStamp({...room,autoChair:false}))
  assert.equal(deeperOffer(room,people,false)?.requests,3)
  assert.equal(deeperOffer({...room,web:false},people,true),undefined)
  assert.equal(deeperOffer({...room,messages:[...room.messages,{by:'you',text:'Another question'}]},people,true),undefined)
  assert.equal(deeperOffer({...room,adaptive:{...initial,stop:'cancelled'}},people,true),undefined)
  const options={...f.options,room,deeper:true}
  const next=(await adaptiveMeeting(options))!
  assert.equal(next.requests.ceiling,used+4)
  assert.equal(next.requests.discussion,6)
  assert.equal(next.requests.recheck,1)
  assert.equal(next.requests.chair,2)
  assert.equal(next.requests.used,used+2)
  assert.equal(next.requests.used,f.sent.length+f.summaries.length)
  assert.ok(next.extended)
  assert.equal(await adaptiveMeeting(options),undefined)
  assert.equal(next.requests.used,f.sent.length+f.summaries.length)
})

test('a chair deadline leaves the real advisor recommendation in view without approving it',async()=>{
  const f=fixture()
  let now=0
  const run=await adaptiveMeeting({...f.options,now:()=>now,consult:async()=>{
    now=600001
    return new Promise(()=>{})
  }})
  assert.equal(run?.stop,'time')
  const brief=atlasBrief(f.room)
  assert.match(brief.plain!.advice,/waiting until rollback/)
  assert.match(brief.plain!.step,/^Check/)
  assert.match(brief.plain!.label,/^(Codex|Claude)'s saved advice/)
  assert.ok(!brief.chair && brief.held && executionPlan(f.room).problem)
  assert.equal(f.room.messages.some(m=>m.by==='chair'),false)
})

test('when a single issue has no recommendation, try another method within the cap',async()=>{
  const f=fixture()
  const run=await adaptiveMeeting({...f.options,consult:undefined,reply:async (turn,signal,done,kind)=>{
    if(kind==='discussion') return {text:turn.prompt.includes('independent position') && turn.agent==='codex'?'Nexus requires Python 3.':'No decision yet.'}
    return f.options.reply(turn,signal,done,kind)
  }})
  assert.equal(run?.requests.recheck,2)
  assert.equal(run?.stop,'budget')
  assert.match(f.sent.at(-1)!.prompt,/different independent primary source/)
  assert.match(atlasBrief(f.room).plain!.advice,/Wait to act/)
})

test('substantial replies retain every speaker and phase in the bounded chair input',async()=>{
  const f=fixture()
  assert.ok(maxReply>=3500)
  await adaptiveMeeting({...f.options,reply:async (turn,_signal,_done,kind)=>{
    if(kind!=='discussion')return {text:'[]'}
    const section=turn.prompt.includes('Final position round')?'final':turn.prompt.includes('Anonymous peer review')?'test':'opinion'
    return {text:turn.agent+'-'+section+' '+('Compare sources. '.repeat(210))}
  }})
  assert.ok(f.summaries[0].length<=chairRoom+100)
  for(const name of people)for(const section of ['opinion','test','final'])assert.ok(f.summaries[0].includes(name+'-'+section))
  assert.equal(f.room.messages.filter(m=>m.text.length>3500).length,6)
})

test('a settled tag with partial evidence still shows advice and one check without another paid prompt',async()=>{
  const f=fixture()
  await adaptiveMeeting(f.options)
  const saved=restore(structuredClone(f.room),people)
  const card=atlasBrief(saved)
  assert.equal(card.plain?.advice,'Wait for the rollback test.')
  assert.equal(card.plain?.step,'Test the backup.')
  assert.ok(card.held && card.plain.open.length && executionPlan(saved).problem)
  const editor=composer(saved,{chair:'Atlas',send:async()=>true,control:async()=>true})
  assert.equal(editor.action,undefined)
  assert.equal(editor.resume,undefined)
})

test('the first recheck prioritises the dated release over a general claim',async()=>{
  const f=fixture()
  await adaptiveMeeting({...f.options,reply:async (turn,signal,done,kind)=>{
    if(kind==='discussion' && turn.prompt.includes('independent position')){
      return {text:turn.agent==='codex'?'Nexus requires Python 3.':'GitHub lists v1.2.3 as the latest stable release on 2026-12-20.'}
    }
    return f.options.reply(turn,signal,done,kind)
  }})
  assert.match(f.sent.find(t=>t.prompt.includes('Check exactly one claim'))!.prompt,/v1\.2\.3/)
})
