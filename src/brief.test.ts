import { assert, test } from 'orca/testing'
import { matchingMessages } from './brief.ts'
import type { Message } from './protocol.ts'

const messages:Message[] = [
  {by:'you',text:'@Atlas, which plan?'},
  {by:'opencode',model:'opencode/deepseek-v4.1-flash-free',text:'I prefer plan [A].'},
  {by:'chair',chairName:'Atlas',summary:true,text:'Plan [A] reduces costs.'},
  {by:'gemini',newTopic:true,text:'A different question.'}
]

test('chat search finds names as displayed, including a named chair and an OpenCode model',()=>{
  assert.deepEqual(matchingMessages(messages,' AtLaS '),[0,2])
  assert.deepEqual(matchingMessages(messages,'deepseek'),[1])
  assert.deepEqual(matchingMessages(messages,'opencode'),[])
})
test('chat search returns one result per message across topics and treats the query literally',()=>{
  assert.deepEqual(matchingMessages(messages,' '),[])
  assert.deepEqual(matchingMessages(messages,'[a]'),[1,2])
  assert.deepEqual(matchingMessages(messages,'.'),[1,2,3])
  assert.deepEqual(matchingMessages(messages,'a'),[0,1,2,3])
})
