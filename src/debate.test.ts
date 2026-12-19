import { assert, test } from 'orca/testing'
import { chairDiscussion, discuss, restore, transcript } from './meeting.ts'
import { chairResult, meetingState } from './outcomes.ts'
import { brief, decisionSections, planResult } from './brief.ts'
import { ids, type Agent, type Answer, type ChairRequest, type Message, type Turn } from './protocol.ts'

const people:Agent[] = ['codex','claude','gemini']
const chair = {name:'Atlas',id:'test',agent:'codex'}
const job = {people,chair,debate:true,summary:false}
const signal = new AbortController().signal
function board() {
  return restore({format:'debate',people,chairId:chair.id,autoChair:true,notes:'private',messages:[
    {by:'you',text:'old topic'},{by:'you',newTopic:true,text:'Where should we build the park?'}
  ]},people)
}

test('independent answers stay hidden until the slowest finishes and challenges are paired with different peers',async()=>{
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
  for (const {prompt} of prompts.slice(3)) {
    for (const id of people) assert.equal(prompt.split('Opening by '+id).length,2)
    assert.equal(prompt.split('Where should we build the park?').length,2)
    assert.match(prompt,/Test the opening position in #\d/)
    assert.ok(!prompt.includes('Counterpoint from'))
    assert.match(prompt,/counterexample/)
  }
  assert.deepEqual(room.messages.slice(5,8).map(m=>m.replyTo),[3,4,2])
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

test('retrying a challenge keeps its peer and excludes later challenges and the verdict',async()=>{
  const room=board()
  let count=0
  await discuss(room,job,signal,async t=>{
    if(++count<=3) return {text:'Opening by '+t.agent}
    return t.agent==='claude'?{error:'timeout'}:{text:'Challenge by '+t.agent}
  },()=>{},async()=>({name:'Atlas',text:'[[settled]] Earlier decision'}))
  const parent=room.messages.find(m=>m.error)?.replyTo
  assert.equal(room.messages[parent!].by,'gemini')
  const calls:Turn[]=[]
  await discuss(room,{...job,continuing:true,retry:'claude'},signal,async turn=>{
    calls.push(turn)
    return {text:'Check the cost.'}
  },()=>{})
  assert.equal(calls.length,1)
  assert.match(calls[0].prompt,/Test the opening position in #4/)
  assert.match(calls[0].prompt,/Opening by gemini/)
  assert.ok(!/Earlier decision|Challenge by|timeout/.test(calls[0].prompt))
  assert.equal(room.messages.at(-1)?.phase,'challenge')
  assert.equal(room.messages.at(-1)?.replyTo,parent)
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

test('bounded chair evidence includes all viewpoints even with long quotes and URLs',()=>{
  const messages:Message[] = [{by:'you',text:'"'.repeat(2000)}]
  for (const phase of ['opening','challenge'] as const) for (const by of ids) {
    messages.push({by,phase,text:'"'.repeat(3800)+' https://example.org/test'})
  }
  const discussion = chairDiscussion(messages)
  assert.ok(discussion.length<=8400)
  const lines = discussion.split('\n').map(line=>JSON.parse(line))
  assert.equal(lines.length,1+2*ids.length)
  assert.ok(lines.slice(1).every(line=>line.message.includes('https://example.org/test')))
})

test('Plan sections preserve unstructured replies, Markdown labels, and source links',()=>{
  const parsed = decisionSections('**Recommendation:** Start small.\nEvidence: https://example.org\nDisagreement — Cost\nNext step: Test it.')
  assert.deepEqual(parsed.map(part=>part.text),['Start small.','https://example.org','Cost','Test it.'])
  assert.equal(decisionSections('Plain response.\nMore detail.')[0].text,'Plain response.\nMore detail.')
})
