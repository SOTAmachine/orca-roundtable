import { assert, test } from 'orca/testing'
import { mentionKey, mentionOptions, mentions, mentionsChair } from './mentions.ts'
import { addressed } from './meeting.ts'
import type { Agent } from './protocol.ts'

const people:Agent[] = ['codex','claude','opencode']
const models = {opencode:'opencode/deepseek-v4.1-flash-free'}
const options = (text:string, start=text.length, end=start) => mentionOptions(text,start,end,people,models,2000)

test('the linked chair can be selected by name, including custom and multi-word names',()=>{
  for (const name of ['Atlas','Test Chair','Étoile','Nova-2']) {
    const query = '@'+name.slice(0,2).toLowerCase()
    const row = mentionOptions(query,query.length,query.length,people,models,2000,name)[0]
    assert.equal(row.id,'chair')
    assert.equal(row.insert,'@'+name+' ')
    assert.ok(mentionsChair(row.insert+'question?',name))
  }
  assert.equal(options('@at').length,0)
  assert.ok(!mentionsChair('email@atlas.example.org @AtlasOne @Atlas-2','Atlas'))
  assert.ok(!mentionsChair('@Claude','Claude'))
  assert.ok(mentionsChair('@Chair','Claude'))
})

test('highlight spans preserve punctuation, casing, email addresses and qualified names',()=>{
  const text = 'Hi @ATLAS, ask @Claude and @DeepSeek (OpenCode). me@atlas.example.org @unknown'
  assert.deepEqual(mentions(text,'Atlas').map(m=>[m.id,text.slice(m.start,m.end)]),[
    ['chair','@ATLAS'],['claude','@Claude'],['opencode','@DeepSeek (OpenCode)']
  ])
})

test('mention menu filters invited chat names, including DeepSeek via OpenCode',()=>{
  assert.deepEqual(options('@').map(row=>row.name),['Codex','Claude','DeepSeek'])
  assert.deepEqual(options('Compare\n@cL').map(row=>row.id),['claude'])
  assert.equal(options('@gem').length,0)
  for (const query of ['@Dee','@open']) {
    const row = options(query)[0]
    assert.equal(row.identity,'deepseek')
    assert.equal(row.insert,'@DeepSeek ')
    assert.deepEqual(addressed(row.insert,people,models),['opencode'])
  }
})

test('mention menu ignores email, selected text, and completed mentions',()=>{
  for (const text of ['me@c','@Codex ','@Claude,','@@','@xyz','@c!']) assert.equal(options(text).length,0)
  assert.equal(options('@codex',2,6).length,0)
  assert.equal(options('x'.repeat(1997)+' @').length,0)
})

test('mention insertion preserves nearby words and punctuation and positions the caret',()=>{
  for (const [text,expected] of [['@cl|','@Claude |'],['Try @cL| please','Try @Claude |please'],
      ['@Codex and @cl|aude, thoughts?','@Codex and @Claude|, thoughts?']]) {
    const raw = text.replace('|','')
    const row = options(raw,text.indexOf('|'))[0]
    const edited = raw.slice(0,row.from)+row.insert+raw.slice(row.to)
    assert.equal(edited.slice(0,row.caret)+'|'+edited.slice(row.caret),expected)
  }
})

test('editing a qualified DeepSeek mention replaces the entire handle',()=>{
  const invited:Agent[] = [...people,'deepseek']
  const text = '@DeepSeek (OpenCode) thoughts?'
  const list = mentionOptions(text,4,4,invited,models,2000)
  assert.deepEqual(list.map(row=>row.name),['DeepSeek (OpenCode)','DeepSeek'])
  const direct = list[1]
  assert.equal(direct.insert+text.slice(direct.to),'@DeepSeek thoughts?')
})

test('mention keyboard selection wraps in both directions and releases Enter when closed',()=>{
  assert.equal(mentionKey('ArrowUp',0,3),2)
  assert.equal(mentionKey('ArrowDown',2,3),0)
  assert.equal(mentionKey('ArrowDown',0,3),1)
  assert.equal(mentionKey('Enter',1,3),'choose')
  assert.equal(mentionKey('Escape',0,3),'close')
  assert.equal(mentionKey('Enter',0,0),undefined)
})
