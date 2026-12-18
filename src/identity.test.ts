import { assert, test } from 'orca/testing'
import { chatIdentity, chatName, speaker, type Agent, type Turn } from './protocol.ts'
import { addressed, chairDiscussion, discuss, restore, transcript } from './meeting.ts'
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

test('peer requests and failure bylines use DeepSeek without granting additional tools',async()=>{
  const room = restore({people,models:{opencode:model},messages:[{by:'you',text:'@Codex ask your peer.'}]},people)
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
