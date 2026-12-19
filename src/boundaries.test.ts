import { assert, test } from 'orca/testing'
import { capacity, chairDiscussion, discuss, makePrompt, restore, startsTopic, website } from './meeting.ts'
import { ids, maxPrompt, type Message } from './protocol.ts'
import { projectEvidence } from './project.ts'

const chair={id:'test',name:'Atlas',agent:'codex'}

test('co-mentions reserve room for all requested replies before calling anyone',async()=>{
  for(const withChair of [true,false]) for(const remaining of [1,2,3]){
    const messages:Message[]=Array.from({length:capacity-remaining-1},()=>({by:'you',text:'Old'}))
    messages.push({by:'you',text:'@Codex @Claude '+(withChair?'@Atlas ':'')+'Thoughts?',newTopic:true})
    const room=restore({messages,people:['codex','claude'],chairId:chair.id,autoChair:withChair},[...ids])
    const calls:string[]=[]
    const result=await discuss(room,{people:room.people,summary:false,chair},new AbortController().signal,
      async turn=>{calls.push(turn.agent);return {text:'[[resolved]] '+turn.agent}},()=>{},
      async()=>{calls.push('chair');return {name:chair.name,text:'[[settled]] Done'}})
    const expected=withChair?['codex','claude','chair']:['codex','claude']
    if(remaining<expected.length){
      assert.equal(result,'paused')
      assert.deepEqual(calls,[])
      assert.equal(room.messages.length,capacity-remaining)
    } else assert.deepEqual(calls,expected)
  }
})

test('a small invitation on a large board stays within the chair review limit',async()=>{
  for(const text of ['@Claude Review','@Codex @Claude Review','Review']){
    const room=restore({messages:[{by:'you',text}],people:ids,chairId:chair.id,autoChair:true},[...ids])
    const reviews:number[]=[]
    await discuss(room,{people:room.people,summary:false,chair,full:true},new AbortController().signal,
      async turn=>({text:turn.agent}),()=>{},async request=>{
        reviews.push(request.remaining??-1)
        return {name:chair.name,text:'[[settled]] Done'}
      })
    assert.equal(reviews.length,1)
    assert.ok(reviews[0]>=0 && reviews[0]<=12)
  }
})

test('escaped input preserves valid evidence and the opening, newest host and newest reply',()=>{
  for(const unit of ['"', '\\', '😃', '\r\n', '\u0001']){
    const body=unit.repeat(1800/unit.length)
    const messages:Message[]=[{by:'you',text:'OPEN '+body}]
    for(let i=0;i<27;i++) messages.push({by:'claude',text:'Peer '+i+body})
    messages.push({by:'you',text:'LATEST '+body,replyTo:1},{by:'codex',text:'LAST '+body})
    const discussion=chairDiscussion(messages)
    assert.ok(discussion.length<=8400)
    const parsed=discussion.split('\n').map(line=>JSON.parse(line).message)
    const page={url:'https://example.org/',text:body.repeat(3)}
    const prompt=makePrompt('claude',messages,false,false,[...ids],'web',page,false,{},undefined,undefined,'all',body)
    assert.ok(prompt.length<=maxPrompt)
    for(const token of ['OPEN','LATEST','LAST']){
      assert.ok(parsed.some(text=>text.startsWith(token)))
      assert.ok(prompt.includes(token))
    }
    const excerpt=JSON.parse(prompt.split('\n').find(line=>line.startsWith('{"url"'))!)
    assert.equal(excerpt.url,page.url)
    const background=projectEvidence(body)
    assert.ok(background.length<=4000 && prompt.includes(background))
    for(const text of [...parsed,excerpt.text,JSON.parse(background.split('\n')[1])]){
      assert.ok(!/[\uD800-\uDFFF]/u.test(text))
    }
  }
})

test('a topic command after multiple or qualified handles isolates human links and model context',()=>{
  for(const prefix of ['@Codex @Claude','@Claude, @Codex:', '@DeepSeek (OpenCode Go)', '@GitHub Copilot']){
    const messages:Message[]=[
      {by:'you',text:'Old question https://example.org/'},
      {by:'claude',text:'Earlier advice'},
      {by:'you',text:prefix+' /topic How should we design a website?'}
    ]
    assert.equal(website(messages),undefined)
    for(const input of [chairDiscussion(messages),makePrompt('claude',messages,false)]){
      assert.ok(input.includes('design a website'))
      assert.ok(!input.includes('Earlier advice') && !input.includes('Old question'))
    }
  }
  assert.ok(startsTopic('@Board Lead @Claude /topic Discuss fees','Board Lead'))
  assert.ok(!startsTopic('@Claude explain @Codex /topic'))
  assert.ok(!startsTopic('@Claude/topic'))
})
