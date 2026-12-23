import { assert, test } from 'orca/testing'
import { chatIdentity, chatName, speaker, needsFull, freeDeepSeek, type Agent, type Turn } from './protocol.ts'
import { freeLimit, restrictedAdvisor } from './providers.ts'
import { addressed, chairDiscussion, discuss, resolveTargets, restore, transcript } from './meeting.ts'
import { brief } from './brief.ts'

const model = 'opencode/deepseek-v4.1-flash-free'
const people:Agent[] = ['codex','opencode']

test('DeepSeek answers an @mention through OpenCode and keeps its identity after switching models',async()=>{
  const room = restore({people,models:{opencode:model},messages:[{by:'you',text:'@DeepSeek pick a park.'}]},people)
  const calls:Turn[] = []
  await discuss(room,{people,summary:false,full:true},new AbortController().signal,async turn=>{
    calls.push(turn)
    return {text:'[[resolved]] The park with shade.'}
  },()=>{})
  assert.equal(calls.length,1)
  assert.equal(calls[0].agent,'opencode')
  assert.equal(calls[0].model,model)
  assert.match(calls[0].prompt,/You are DeepSeek in a chat/)
  const answer = room.messages[1]
  assert.equal(answer.by,'opencode')
  assert.equal(answer.replyTo,0)
  assert.equal(speaker(answer),'DeepSeek')
  assert.equal(chatIdentity(answer.by,answer.model),'deepseek')
  room.models.opencode='opencode/another-model'
  const saved = restore(JSON.parse(JSON.stringify(room)),people)
  assert.equal(chatName('opencode',saved.models,people),'OpenCode')
  assert.match(transcript(saved.messages),/## DeepSeek/)
  assert.match(brief(saved),/\*\*DeepSeek\*\*/)
  assert.match(chairDiscussion(saved.messages),/"speaker":"DeepSeek"/)
  assert.equal(speaker({by:'opencode'}),'OpenCode')
})

test('chat labels distinguish two DeepSeek connections and preserve original handles',()=>{
  const models = {opencode:model}
  const both:Agent[] = [...people,'deepseek']
  assert.equal(chatName('opencode',models,both),'DeepSeek (OpenCode)')
  assert.equal(chatName('deepseek',models,both),'DeepSeek')
  assert.deepEqual(addressed('@DeepSeek thoughts?',both,models),['deepseek'])
  assert.deepEqual(addressed('@DeepSeek (OpenCode) thoughts?',both,models),['opencode'])
  assert.deepEqual(addressed('@OpenCode thoughts?',people,models),['opencode'])
  assert.deepEqual(addressed('@deepseek thoughts?',people,models),['opencode'])
  assert.equal(chatIdentity('opencode','opencode/not-deepseek'),'opencode')
  assert.equal(chatIdentity('opencodego','deepseek-v4-pro'),'deepseek')
  assert.equal(chatIdentity('codex',model),'codex')
})

test('a bare DeepSeek mention cannot spend quota on two connections or follow a replaced model',()=>{
  const seats:Agent[]=['opencode','opencodego','claude']
  const models={opencode:model,opencodego:''}
  assert.equal(resolveTargets('@DeepSeek thoughts?',seats,models).issue,'ambiguous')
  assert.deepEqual(addressed('@DeepSeek (OpenCode)',seats,models),['opencode'])
  assert.deepEqual(addressed('@DeepSeek (OpenCode Go)',seats,models),['opencodego'])
  assert.deepEqual(addressed('@DeepSeek (OpenCode),@DeepSeek (OpenCode Go)',seats,models),seats.slice(0,2))
  assert.deepEqual(addressed('@DeepSeek',[...seats,'deepseek'],models),['deepseek'])
  assert.equal(resolveTargets('@DeepSeek (OpenCode Go)',seats,{...models,opencodego:'glm-5.3'}).issue,'missing')
})

test('a missing or restricted co-mention keeps the entire request out of advisor and chair calls',async()=>{
  const seats:Agent[]=['codex','claude','opencode']
  const chair={id:'chair',name:'Atlas',agent:'codex'}
  for(const text of ['@Claude,@Grok help','@Atlas @Gemini review','@Codex @OpenCode review']){
    const room=restore({people:seats,chairId:chair.id,autoChair:true,messages:[{by:'you',text}]},seats)
    let calls=0
    await discuss(room,{people:seats,chair,summary:false},new AbortController().signal,
      async()=>{calls++;return {text:'[[pass]]'}},()=>{},async()=>{calls++;return {name:'Atlas',text:'Done'}})
    assert.equal(calls,0)
    assert.equal(room.messages.length,1)
  }
})

test('a failed direct connection does not redirect peer mentions to a different DeepSeek seat',async()=>{
  const seats:Agent[]=['deepseek','codex','opencode']
  const room=restore({people:seats,models:{opencode:model},messages:[{by:'you',text:'@DeepSeek @Codex advise'}]},seats)
  const calls:Agent[]=[]
  await discuss(room,{people:seats,summary:false},new AbortController().signal,async turn=>{
    calls.push(turn.agent)
    return turn.agent==='deepseek'?{error:'Unavailable'}:{text:'@DeepSeek is there another option?'}
  },()=>{})
  assert.deepEqual(calls,['deepseek','codex'])
})

test('other OpenCode models keep their Full tools requirement and DeepSeek byline',async()=>{
  const room = restore({people,models:{opencode:'deepseek/deepseek-flash'},messages:[{by:'you',text:'@Codex ask your peer.'}]},people)
  const turns:Turn[]=[]
  const reply = async (turn:Turn)=>{
    turns.push(turn)
    return turn.agent==='codex' ? {text:'@DeepSeek why this park?'} : {error:'Timeout'}
  }
  const signal=new AbortController().signal
  await discuss(room,{people,summary:false},signal,reply,()=>{})
  assert.ok(turns.every(t=>t.agent!=='opencode'))
  room.messages.splice(1)
  turns.length=0
  await discuss(room,{people,summary:false,full:true},signal,reply,()=>{})
  assert.match(turns[0].prompt,/and DeepSeek\./)
  assert.equal(turns[1].agent,'opencode')
  assert.equal(speaker(room.messages.at(-1)!),'DeepSeek')
  assert.ok(room.messages.at(-1)?.error)
})

test('only the exact free model joins chat and web debate with text only',async()=>{
  assert.equal(model,freeDeepSeek)
  for (const m of ['',model+'-copy','deepseek/deepseek-flash','opencode/deepseek-v4.1-flash']) {
    assert.ok(needsFull('opencode',m))
  }
  assert.ok(needsFull('glm',freeDeepSeek))
  for (const web of [true,false]) {
    const room = restore({people,models:{opencode:model},web,messages:[{by:'you',text:'Pick a venue.'}]},people)
    const turns:Turn[]=[]
    await discuss(room,{people,summary:false,debate:true,page:{url:'https://example.org',text:'park',capture:'handle'}},
      new AbortController().signal,async turn=>{
        if (turn.agent==='opencode') turns.push(turn)
        return {text:'The park.'}
      },()=>{})
    assert.equal(turns.length,2)
    for (const turn of turns) {
      assert.equal(turn.model,freeDeepSeek)
      assert.ok(!turn.capture && !turn.viaOpenCode)
      assert.match(turn.prompt,/Web search is (?:ON|OFF) for this turn: this seat has no tools/)
      // The opening may know its own seat. A reviewer is told nobody's name, its own included.
      if(turn.prompt.includes('Anonymous peer review')) assert.ok(!/DeepSeek|OpenCode/i.test(turn.prompt))
      else assert.match(turn.prompt,/You are DeepSeek/)
    }
  }
})

test('only a verified primary advisor with a final blanket denial may run',()=>{
  const allow={action:'*',resource:'*',effect:'allow'}
  const deny={...allow,effect:'deny'}
  const profile={id:'advisor',mode:'primary',permissions:[allow,deny,{...deny,action:'browser'}]}
  assert.ok(restrictedAdvisor([profile],'advisor'))
  for (const rows of [null,[],[profile,profile],[{...profile,id:'build'}],[{...profile,mode:'subagent'}],
    [{...profile,permissions:[allow]}],[{...profile,permissions:[deny,{...allow,action:'read'}]}],
    [{...profile,permissions:[{...deny,resource:'some'}]}]]) assert.ok(!restrictedAdvisor(rows,'advisor'))
})

test('OpenCode free quota has a safe retry hint and never exposes raw diagnostics',()=>{
  const line=(retryAfterMs:unknown)=>JSON.stringify({type:'error',error:{type:'provider.free-limit',message:'private',retryAfterMs}})
  const result=freeLimit('ignored\n'+line(3990000))
  assert.match(result!.error,/67 min/)
  assert.match(result!.error,/No paid model/)
  assert.ok(!result!.error.includes('private'))
  assert.match(freeLimit(line('private'))!.error,/later/)
  assert.equal(freeLimit('{"type":"text"}'),undefined)
})
