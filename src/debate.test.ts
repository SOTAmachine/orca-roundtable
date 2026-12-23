import { assert, test } from 'orca/testing'
import { chairRetry, debateRecovery, startsTopic, chairDiscussion, discuss, makePrompt, restore, transcript } from './meeting.ts'
import { fitEvidence } from './evidence.ts'
import { chairResult, meetingState } from './outcomes.ts'
import { Discussion } from './discussion.ts'
import { brief, decisionSections, planResult } from './brief.ts'
import { chairRoom, ids, speaker, type Agent, type Answer, type ChairRequest, type Message, type Turn } from './protocol.ts'

const people:Agent[] = ['codex','claude','gemini']
const chair = {name:'Atlas',id:'test',agent:'codex'}
const job = {people,chair,debate:true,summary:false}
const signal = new AbortController().signal
function board() {
  return restore({format:'debate',people,chairId:chair.id,autoChair:true,notes:'private',messages:[
    {by:'you',text:'old topic'},{by:'you',newTopic:true,text:'Where should we build the park?'}
  ]},people)
}

test('independent answers stay hidden until the slowest finishes and every review covers the other answers only',async()=>{
  const room = board()
  const prompts:Turn[] = []
  const reviews:ChairRequest[] = []
  const revealed:number[] = []
  let finish!:(a:Answer)=>void
  const pending = new Promise<Answer>(resolve=>{finish=resolve})
  const result = discuss(room,job,signal,async turn=>{
    prompts.push(turn)
    if (prompts.length>3) return {text:'Counterpoint from '+turn.agent}
    return turn.agent==='claude' ? pending : {text:'[[resolved]] Opening by '+turn.agent}
  },()=>revealed.push(room.messages.length),async request=>{
    reviews.push(request)
    return {name:'Atlas',text:'[[settled]] Choose South.'}
  })
  await new Promise(resolve=>setTimeout(resolve,5))
  assert.equal(prompts.length,3)
  assert.equal(room.messages.length,2)
  assert.equal(reviews.length,0)
  finish({text:'Opening by claude'})
  await result
  assert.equal(prompts.length,6)
  assert.ok(!revealed.includes(3) && !revealed.includes(4) && revealed.includes(5))
  for (const {prompt} of prompts.slice(0,3)) {
    assert.match(prompt,/independent position/)
    assert.ok(!/Opening by|old topic|private note/.test(prompt))
  }
  for (const {prompt,agent} of prompts.slice(3)) {
    // The scripted openings sign with a lower-case seat id, which is ordinary text here.
    assert.equal(prompt.split('Opening by ').length,3)
    assert.ok(!prompt.includes('Opening by '+agent))
    assert.equal(prompt.split('Where should we build the park?').length,2)
    assert.match(prompt,/Anonymous peer review\. Answer A, Answer B are/)
    assert.ok(!prompt.includes('Counterpoint from'))
    assert.match(prompt,/counterexample/)
  }
  assert.deepEqual(room.messages.slice(5,8).map(m=>m.replyTo),[1,1,1])
  for(const m of room.messages.slice(5,8)) assert.deepEqual(m.peers!.map(p=>p.by).sort(),people.filter(id=>id!==m.by).sort())
  assert.equal(reviews.length,1)
  assert.equal(reviews[0].remaining,0)
  for (const id of people) assert.ok(reviews[0].discussion.includes('Counterpoint from '+id))
  assert.ok(!/private|old topic/.test(reviews[0].discussion))
  assert.equal(meetingState(restore(room,people)),'decided')
  assert.match(transcript(room.messages),/Independent view/)
  assert.ok(!transcript(room.messages).includes('[['))
  assert.match(brief(room),/## Challenges/)
})

test('matching opening opinions survive, one failure is isolated, and research is a blocker',async()=>{
  const room = board()
  await discuss(room,job,signal,async turn=>turn.agent==='gemini'?{error:'Unavailable'}:{text:'The north park.'},
    ()=>{},async()=>({name:'Atlas',text:'[[research]] Verify drainage at the north park.'}))
  assert.equal(room.messages.filter(m=>m.phase==='opening' && !m.error).length,2)
  assert.equal(room.messages.filter(m=>m.phase==='challenge').length,2)
  assert.equal(room.messages.filter(m=>m.error).length,1)
  assert.equal(meetingState(room),'research')
  assert.match(brief(room),/Verify drainage/)
  assert.ok(!room.messages.at(-1)?.summary)
})

test('a late opening stays independent across failures and a restored meeting',async()=>{
  const room=board()
  await discuss(room,job,signal,async t=>t.agent==='gemini'?{error:'offline'}:{text:'Peer position '+t.agent},
    ()=>{},async()=>({name:'Atlas',text:'[[settled]] Earlier decision'}))
  const saved=restore(JSON.parse(JSON.stringify(room)),people)
  const retry={...job,debate:false,continuing:true,retry:'gemini' as const}
  const calls:Turn[]=[]
  let reviews=0
  for(const answer of [{error:'still offline'},{text:'South.'}]){
    await discuss(saved,retry,signal,async turn=>{calls.push(turn);return answer},()=>{},
      async()=>{reviews++;return {name:'Atlas',text:'Unexpected review'}})
  }
  assert.equal(reviews,0)
  assert.deepEqual(calls.map(t=>t.agent),['gemini','gemini'])
  for(const {prompt} of calls){
    assert.match(prompt,/independent position/)
    assert.equal(prompt.split('Where should we build the park?').length,2)
    assert.ok(!/Peer position|Earlier decision|old topic|offline/.test(prompt))
  }
  assert.equal(saved.messages.at(-1)?.phase,'opening')
  assert.equal(saved.messages.at(-1)?.replyTo,1)
})

test('retrying a review sees the same openings and excludes later challenges and the verdict',async()=>{
  const room=board()
  let count=0
  await discuss(room,job,signal,async t=>{
    if(++count<=3) return {text:'Opening by '+t.agent}
    return t.agent==='claude'?{error:'timeout'}:{text:'Challenge by '+t.agent}
  },()=>{},async()=>({name:'Atlas',text:'[[settled]] Earlier decision'}))
  const calls:Turn[]=[]
  await discuss(room,{...job,continuing:true,retry:'claude'},signal,async turn=>{
    calls.push(turn)
    return {text:'Check the cost.'}
  },()=>{})
  assert.equal(calls.length,1)
  assert.match(calls[0].prompt,/Anonymous peer review/)
  assert.match(calls[0].prompt,/Opening by gemini/)
  assert.match(calls[0].prompt,/Opening by codex/)
  assert.ok(!calls[0].prompt.includes('Opening by claude'))
  assert.ok(!/Earlier decision|Challenge by|timeout/.test(calls[0].prompt))
  assert.equal(room.messages.at(-1)?.phase,'challenge')
  assert.deepEqual(room.messages.at(-1)?.peers?.map(p=>p.by).sort(),['codex','gemini'])
})

test('a stopped debate never reveals unfinished batches or starts another phase',async()=>{
  const room = board()
  const controller = new AbortController()
  const calls:Turn[] = []
  const task = discuss(room,job,controller.signal,async turn=>{
    calls.push(turn)
    return {text:'Unpublished opinion'}
  },()=>{})
  controller.abort()
  await task
  assert.equal(calls.length,3)
  assert.equal(room.messages.length,2)
})

test('direct mentions, limited space, disabled chair and archived meetings preserve their boundaries',async()=>{
  for (const mode of ['mention','limited','manual','archived','quiet']) {
    const room = board()
    if (mode==='mention') room.messages[1].text='@Atlas thoughts?'
    if (mode==='archived') room.state='archived'
    if (mode==='manual') room.autoChair=false
    const agents:Turn[] = []
    const requests:ChairRequest[] = []
    await discuss(room,{...job,limit:mode==='limited'?4:10},signal,async turn=>{
      agents.push(turn)
      return {text:mode==='quiet'?'[[pass]]':'Example answer'}
    },()=>{},async request=>{
      requests.push(request)
      return {name:'Atlas',text:'How much space do you have?'}
    })
    assert.equal(agents.length,mode==='manual'?6:mode==='quiet'?3:0)
    assert.equal(requests.length,mode==='mention'?1:0)
    if (mode==='mention') {
      assert.equal(requests[0].purpose,'mention')
      assert.equal(meetingState(room),'waiting')
    }
  }
})

test('questions outrank settled tags and older recommendations without explicit outcomes remain conservative',()=>{
  const room = board()
  const text='I prefer a removable counter. Can you share the compartment dimensions?'
  room.messages.push({by:'chair',chairName:'Atlas',text,summary:true})
  assert.equal(meetingState(restore(room,people)),'waiting')
  assert.equal(planResult(room)?.text,text)
  assert.equal(chairResult('[[settled]] '+text).outcome,'waiting')
  assert.equal(chairResult('[[ask-host]] Tell me the width.').outcome,'waiting')
  assert.equal(chairResult('[[redirect]] @Claude what about cost?').outcome,'open')
  room.messages.push({by:'you',text:'80 mm'})
  assert.equal(meetingState(room),'open')
  room.state='ready'
  assert.equal(meetingState(restore(room,people)),'ready')
  assert.equal(meetingState(restore({...room,state:'unknown'},people)),'open')
})

test('compact debate directions leave the evidence, access restrictions and targeted dissent intact',()=>{
  const host={by:'you' as const,text:'What should we do?'}
  const peer={by:'claude' as const,text:'Build a park.'}
  const opening=makePrompt('codex',[host],false,false,people,'chat',undefined,false,{},'opening')
  const challenge=makePrompt('codex',[host,{...peer,phase:'opening'}],false,false,people,'chat',undefined,false,{},'challenge')
  for(const p of [opening,challenge]){
    assert.ok(p.length<2300 && !p.includes('one under-discussed task'))
    assert.match(p,/Never use tools/)
    assert.equal(p.split(host.text).length,2)
  }
  assert.match(opening,/strongest evidence.*assumption.*200–350 words/)
  assert.match(challenge,/Another advisor is the other advisor’s independent answer.*counterexample.*100–180 words/)
  assert.equal(challenge.split(peer.text).length,2)
})

test('redistributing unused shares restores four openings and keeps small replies byte-for-byte',()=>{
  const seats:Agent[]=['codex','claude','antigravity','gemini','grok']
  const messages:Message[]=[{by:'you',text:'Q'.repeat(446)}]
  for(const [i,by] of seats.entries()) messages.push({by,phase:'opening',text:'A'.repeat([596,1553,2345,1085,1493][i])})
  for(const by of seats) messages.push({by,phase:'challenge',text:'No.'})
  // Replay the previous equal encoded-line allowance on this same long/short mix.
  const host=JSON.stringify({speaker:'Human',message:messages[0].text})
  const share=Math.floor((8400-host.length-1)/(messages.length-1))-1
  const old=messages.slice(1).map(m=>JSON.parse(fitEvidence(m.text,share,message=>
    JSON.stringify({speaker:speaker(m),phase:m.phase,message}))).message)
  assert.equal(old.filter((s,i)=>s!==messages[i+1].text).length,4)
  const result=chairDiscussion(messages)
  assert.ok(result.length<=chairRoom)
  assert.deepEqual(result.split('\n').map(s=>JSON.parse(s).message),messages.map(m=>m.text))
  const small:Message[]=[{by:'you',text:'Q'.repeat(3900)},{by:'codex',text:'Yes 👩🏽‍💻',phase:'opening'}]
  assert.deepEqual(chairDiscussion(small).split('\n').map(s=>JSON.parse(s).message),small.map(m=>m.text))
})

test('escaped oversized debate retains identity, numeric dissent and tails without changing history',()=>{
  const messages:Message[]=[{by:'you',text:'Prior topic'},{by:'you',text:'Choose',newTopic:true},
    {by:'codex',phase:'opening',text:'Diagnostic',error:true}]
  for(const by of people) for(const phase of ['opening','challenge'] as const){
    messages.push({by,phase,text:'Start '+ '👩🏽‍💻'.repeat(185)+'\nI disagree unless 17.5% is guaranteed.\n'+
      '"\\\u0001\r\n'.repeat(270)+' End 45'})
  }
  const original=transcript(messages)
  const input=chairDiscussion(messages)
  assert.ok(input.length<=chairRoom && !/Diagnostic|Prior topic/.test(input))
  assert.equal(input,chairDiscussion(messages))
  const entries=input.split('\n').map(s=>JSON.parse(s))
  assert.equal(entries.length,7)
  entries.slice(1).forEach(({speaker:name,phase,message},i)=>{
    assert.equal(name,speaker(messages[i+3]))
    assert.equal(phase,messages[i+3].phase)
    assert.ok(message.startsWith('Start') && message.endsWith('End 45'))
    assert.ok(message.includes('I disagree unless 17.5% is guaranteed.'))
    assert.ok(!/[\uD800-\uDFFF]|\u200d|👩|💻|🏽/u.test(message.replaceAll('👩🏽‍💻','')))
  })
  assert.equal(transcript(messages),original)
  const paragraph='x'.repeat(1500)+' I disagree unless 17.5% is guaranteed '+'y'.repeat(1500)
  const long=chairDiscussion(messages.map(m=>m.phase?{...m,text:paragraph}:m))
  assert.ok(long.length<=chairRoom)
  assert.equal(long.split('I disagree unless 17.5% is guaranteed').length,7)
})

test('bounded chair evidence includes all viewpoints even with long quotes and URLs',()=>{
  const messages:Message[] = [{by:'you',text:'"'.repeat(2000)}]
  for (const phase of ['opening','challenge'] as const) for (const by of ids) {
    messages.push({by,phase,text:'"'.repeat(3800)+' https://example.org/test'})
  }
  const discussion = chairDiscussion(messages)
  assert.ok(discussion.length<=chairRoom)
  const lines = discussion.split('\n').map(line=>JSON.parse(line))
  assert.equal(lines.length,1+2*ids.length)
  assert.ok(lines.slice(1).every(line=>line.message.includes('https://example.org/test')))
})

test('Plan sections preserve unstructured replies, Markdown labels, and source links',()=>{
  const parsed = decisionSections('**Recommendation:** Start small.\nEvidence: https://example.org\nDisagreement — Cost\nNext step: Test it.')
  assert.deepEqual(parsed.map(part=>part.text),['Start small.','https://example.org','Cost','Test it.'])
  assert.equal(decisionSections('Plain response.\nMore detail.')[0].text,'Plain response.\nMore detail.')
})

test('Stop publishes two completed independent answers once and Continue asks only the interrupted seat',async()=>{
  const room=board()
  const stop=new AbortController()
  let late!:(value:Answer)=>void
  const waiting=new Promise<Answer>(resolve=>{late=resolve})
  let reviews=0
  await discuss(room,job,stop.signal,async turn=>turn.agent==='claude'?waiting:{text:'Position '+turn.agent},s=>{
    if(!stop.signal.aborted && s.completed===2){
      assert.equal(room.messages.length,2)
      stop.abort()
    }
  },async()=>{reviews++;return {name:'Atlas',text:'premature'}})
  late({text:'Too late'})
  await new Promise(resolve=>setTimeout(resolve,0))
  assert.deepEqual(room.messages.slice(2).map(m=>m.text),['Position codex','Position gemini'])
  assert.equal(reviews,0)
  const copy=restore(JSON.parse(JSON.stringify(room)),people)
  const calls:Turn[]=[]
  await discuss(copy,{...job,continuing:true},signal,async turn=>{calls.push(turn);return {text:'Last view'}},()=>{})
  assert.deepEqual(calls.map(t=>t.agent),['claude'])
  assert.match(calls[0].prompt,/independent position/)
  assert.ok(!calls[0].prompt.includes('Position codex'))
  assert.equal(debateRecovery(copy).missing.length,3)
})

test('Stop cannot publish into a changed question or replaced transcript',async()=>{
  for(const replace of [true,false]){
    const room=board()
    const stop=new AbortController()
    await discuss(room,job,stop.signal,async()=>({text:'Old opinion'}),s=>{
      if(s.completed===1){
        if(replace) room.messages=[]
        room.messages.push({by:'you',text:'New question'})
        stop.abort()
      }
    })
    assert.ok(!room.messages.some(m=>m.text==='Old opinion'))
  }
})

test('one opening skips the peer round, says so, still gets a verdict, and explicit recovery reviews both views',async()=>{
  const room=board()
  const pair={...job,people:people.slice(0,2)}
  let reviews=0
  const review=async()=>{reviews++;return {name:chair.name,text:'Unexpected'}}
  await discuss(room,pair,signal,async t=>t.agent==='claude'?{error:'offline'}:{text:'North'},()=>{},review)
  assert.equal(reviews,1)
  assert.deepEqual(room.messages.slice(2).map(m=>[m.by,m.phase,!!m.error,!!m.alone]),[['codex','opening',false,true],['claude','opening',true,false],['chair','synthesis',false,false]])
  assert.match(transcript(room.messages),/Only answer, no peer review/)
  const calls:Turn[]=[]
  const answer=async(t:Turn)=>{calls.push(t);return {text:'South'}}
  await discuss(room,{...pair,retry:'claude'},signal,answer,()=>{},review)
  assert.equal(calls.length,1)
  assert.ok(!calls[0].prompt.includes('North'))
  assert.ok(!room.messages.some(m=>m.alone))
  await discuss(room,{...pair,continuing:true},signal,answer,()=>{},review)
  assert.deepEqual(calls.slice(1).map(t=>t.agent),['codex','claude'])
  assert.ok(calls.slice(1).every(t=>t.prompt.includes('Anonymous peer review')))
  assert.deepEqual(room.messages.slice(-2).map(m=>m.replyTo),[5,2])
  assert.equal(reviews,1)
  assert.equal(debateRecovery(room).missing.length,0)
})

test('an advisor retry preserves the current chair retry and rebuilds the evidence until the next host turn',async()=>{
  const room=board()
  await discuss(room,job,signal,async t=>t.agent==='gemini'?{error:'offline'}:{text:'North'},()=>{},
    async()=>({error:'conflict',conflict:true}))
  await discuss(room,{...job,retry:'gemini'},signal,async()=>({text:'Late evidence'}),()=>{})
  const retry=chairRetry(room,chair)
  assert.equal(retry?.purpose,'moderate')
  assert.ok(retry?.discussion.includes('Late evidence'))
  assert.ok(!retry?.discussion.includes('old topic'))
  room.messages.push({by:'you',text:'Next'})
  assert.equal(chairRetry(room,chair),undefined)
})

test('unanswered Continue follows debate format, ignores stale absolute references and honors a directed question',async()=>{
  for(const directed of [false,true]){
    const room=board()
    room.messages[1].replyTo=0
    if(directed) room.messages[1].text='@Claude Where?'
    const turns:Turn[]=[]
    await discuss(room,{people,summary:false,continuing:true},signal,async t=>{
      turns.push(t);return {text:'[[resolved]] Good.'}
    },()=>{})
    assert.equal(turns.length,directed?1:6)
    assert.ok(turns.every(t=>!t.prompt.includes('in reply to #') && !t.prompt.includes('Add only a new insight')))
    if(directed) assert.equal(turns[0].agent,'claude')
  }
  for(const prefix of ['@Atlas,','@Board Lead,','@Board Lead:','@Board Lead']) assert.ok(startsTopic(prefix+' /topic New decision'))
})

test('settled numbered briefs keep nonblocking uncertainty and preserve real host blockers',()=>{
  for(const style of ['1. **Recommendation:** A','**1. Recommendation:** A','**1.** Recommendation — A']){
    const text=style+'\n2) **Supporting evidence** — B\n**3. Disagreements**: C\n4. Unresolved questions: What is the long-term risk?\n5. Next action: Test'
    assert.deepEqual(decisionSections(text).map(p=>p.text),['A','B','C','What is the long-term risk?','Test'])
    assert.equal(chairResult('[[settled]] '+text).outcome,'decided')
    assert.equal(chairResult('[[settled]] '+text.replace('What is the long-term risk?','Can you confirm the budget before we decide?')).outcome,'waiting')
  }
})

test('Stop before any answer allows a complete independent debate on Continue',async()=>{
  const room=board()
  const controller=new AbortController()
  const stalled=discuss(room,job,controller.signal,()=>new Promise(()=>{}),()=>{})
  controller.abort()
  await stalled
  const calls:Turn[]=[]
  await discuss(room,{people,summary:false,continuing:true},signal,async turn=>{calls.push(turn);return {text:'View'}},()=>{})
  assert.equal(calls.filter(t=>t.prompt.includes('independent position')).length,3)
  assert.equal(calls.filter(t=>t.prompt.includes('Anonymous peer review')).length,3)
})

test('multiline brief uncertainty is not a host blocker but direct confirmation still is',()=>{
  const start='[[settled]] Recommendation — Proceed.\nUnresolved questions —\n'
  assert.equal(chairResult(start+'What is the expected cost?').outcome,'decided')
  assert.equal(chairResult(start+'Optional — Can you confirm the long-term cost?').outcome,'decided')
  assert.equal(chairResult(start+'What is your budget?\nNext action — Wait for confirmation.').outcome,'waiting')
})

test('an unanswered chat follow-up retains context, reply target and audience through Stop and reload',async()=>{
  for(const directed of [false,true]) for(const legacy of [false,true]){
    const room=board()
    room.messages.push({by:'claude',text:'Earlier evidence',phase:'opening'},
      {by:'you',text:(directed?'@Claude ':'')+'What about backups?',replyTo:2,
        ...(legacy?{}:{dispatch:{debate:false,people:[...people]}})})
    const controller=new Discussion()
    const original=discuss(room,{people,summary:false},controller.signal,()=>controller.request(()=>new Promise<Answer>(()=>{})),()=>{})
    controller.abort()
    await original
    const copy=restore(JSON.parse(JSON.stringify(room)),people)
    if(!legacy) copy.people.push('grok')
    const calls:Turn[]=[]
    await discuss(copy,{people:copy.people,summary:false,continuing:true},signal,async t=>{
      calls.push(t);return {text:'[[resolved]] Done.'}
    },()=>{})
    assert.deepEqual(calls.map(t=>t.agent),directed?['claude']:people)
    assert.ok(calls.every(t=>t.prompt.includes('Earlier evidence') && t.prompt.includes('in reply to #2') &&
      t.prompt.includes('live group chat') && !t.prompt.includes('old topic')))
  }
})

test('paused batch retains finished work on Stop only, never on invalidation',async()=>{
  for(const invalidate of [true,false]){
    const room=board(),discussion=new Discussion()
    let finish!:(answer:Answer)=>void
    const answer=new Promise<Answer>(resolve=>{finish=resolve})
    const run=discuss(room,job,discussion.signal,(turn,_,completed)=>discussion.request(()=>
      turn.agent==='claude'?answer:new Promise<Answer>(()=>{}),completed),()=>{})
    discussion.pause()
    finish({text:'During pause'})
    await new Promise(resolve=>setTimeout(resolve,0))
    assert.equal(room.messages.length,2)
    if(invalidate) discussion.invalidate()
    else discussion.abort()
    await run
    assert.deepEqual(room.messages.slice(2).map(m=>m.text),invalidate?[]:['During pause'])
    assert.deepEqual(room.messages[1].interrupted,invalidate?undefined:['codex','gemini'])
  }
})

test('explicit challenges skip an unavailable or removed interrupted seat and persist challenge passes',async()=>{
  for(const removed of [true,false]){
    const room=board()
    room.messages[1].interrupted=['gemini']
    room.messages.push({by:'codex',text:'A',phase:'opening'},{by:'claude',text:'B',phase:'opening'})
    if(removed) room.people=people.slice(0,2)
    const calls:Turn[]=[]
    await discuss(room,{people:removed?people:people.slice(0,2),summary:false,continuing:true},signal,async t=>{
      calls.push(t);return {text:t.agent==='codex'?'[[pass]].':'[[pass]] - nothing to add.'}
    },()=>{})
    assert.deepEqual(calls.map(t=>t.agent),['codex','claude'])
    assert.ok(calls.every(t=>t.prompt.includes('Anonymous peer review')))
    assert.equal(room.messages.length,4)
    assert.equal(room.messages[1].interrupted,undefined)
    assert.deepEqual(debateRecovery(restore(JSON.parse(JSON.stringify(room)),people)).missing,[])
  }
})

test('Stop during challenges keeps every opening but offers only currently invited eligible challengers',async()=>{
  for(const unavailable of ['removed','disconnected','full-only']){
    const room=board()
    const seats=people.slice(0,2)
    room.messages.push(...people.map(by=>({by,text:'Evidence from '+by,phase:'opening' as const})),
      {by:'codex',phase:'challenge',text:'Tested',replyTo:3})
    if(unavailable==='removed') room.people=seats
    const current=unavailable==='full-only' ? {...job,viaOpenCode:['gemini'] as Agent[]} :
      {...job,people:unavailable==='removed'?people:seats}
    const calls:Turn[]=[]
    const again=(copy:typeof room,options:typeof job)=>discuss(copy,{...options,continuing:true},signal,async t=>{
      calls.push(t);return {text:'[[pass]]'}
    },()=>{})
    const recovery=debateRecovery(room,seats)
    assert.deepEqual(recovery.missing.map(m=>m.by),['claude'])
    assert.deepEqual(recovery.positions.map(m=>m.by),people)
    await again(room,current)
    assert.deepEqual(calls.map(t=>t.agent),['claude'])
    assert.ok(calls[0].prompt.includes('Anonymous peer review') && calls[0].prompt.includes('Evidence from gemini') && !calls[0].prompt.includes('Evidence from claude'))
    const saved=restore(JSON.parse(JSON.stringify(room)),people)
    assert.equal(debateRecovery(saved,seats).action,'continue')
    if(unavailable==='removed') assert.deepEqual(debateRecovery(saved).missing,[])
    await again(saved,current)
    assert.deepEqual(calls.slice(1).map(t=>t.agent),seats)
    assert.ok(calls.slice(1).every(t=>t.prompt.includes('There is no new human message') && t.prompt.includes('Tested')))
    saved.people=people
    assert.equal(debateRecovery(saved).action,'challenges')
    await again(saved,job)
    assert.deepEqual(calls.slice(3).map(t=>t.agent),['gemini'])
    assert.ok(calls[3].prompt.includes('Evidence from codex') && !calls[3].prompt.includes('Evidence from gemini'))
    assert.equal(saved.messages.length,6)
    assert.equal(debateRecovery(restore(saved,people)).action,'continue')
  }
})
