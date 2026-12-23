import { assert, test } from 'orca/testing'
import { capacity, chairDiscussion, discuss, makePrompt, restore, startsTopic, website } from './meeting.ts'
import { title, brief, handoff } from './brief.ts'
import { chairRoom, ids, maxPrompt, type Message } from './protocol.ts'
import { projectEvidence } from './project.ts'
import { mobileView } from './mobile.ts'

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
    assert.ok(discussion.length<=chairRoom)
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

test('ordinary chair questions never hide context or links through legacy topic detection',()=>{
  for(const text of ['@Atlas should we switch gears?', '@Atlas what about a new topic for the blog?',
    '@Atlas can you switch topics for us','@team the new topic sentence needs work','@Board Lead should we switch gears?']){
    assert.ok(!startsTopic(text,'Atlas') && !startsTopic(text))
    const room=restore({messages:[{by:'you',text:'Original https://example.org/'},
      {by:'codex',text:'Evidence'},{by:'you',text},{by:'you',text:'Check the website'}]},[])
    assert.equal(website(room.messages),'https://example.org/')
    for(const view of [title(room),brief(room),handoff(room),chairDiscussion(room.messages),makePrompt('codex',room.messages,false)])
      assert.ok(view.includes('Original'))
  }
  assert.ok(startsTopic('@Board Lead new topic: Hosting','Board Lead'))
  assert.ok(startsTopic('@My Board Lead: new topic: Hosting'))
  assert.ok(startsTopic('@Board Lead /topic Hosting'))
})

test('unknown handles need an explicit subject, not a comma in prose',()=>{
  for(const chairName of [undefined,'Atlas']){
    for(const text of ['@Zed should we, new topic for the blog','@Zed should we, new topic: pricing?',
      '@Unknown, switch gears','@Unknown: new topic','@Unknown: new topic for the blog',
      '@Unknown new topic for the blog','@Zed should we switch gears?']){
      assert.equal(startsTopic(text,chairName),false,text)
    }
    for(const text of ['@Zed new topic: pricing','@Atlas new topic: pricing','@Bob, New Topic: Pricing',
      '@Grand Chair Atlas: switch gears to pricing','@Board Lead new topic: Hosting','@Unknown /topic Plans']){
      assert.ok(startsTopic(text,chairName),text)
    }
  }
})

test('restored host commands align the phone, plan, links and prompts without changing stored quote indexes',()=>{
  for(const text of ['/topic Hosting','New topic: Hosting','@Board Lead new topic: Hosting','@board lead switch gears']){
    const room=restore({messages:[{by:'you',text:'Old question https://old.example/'},{by:'codex',text:'Old answer'},
      {by:'you',text,newTopic:false,replyTo:1},{by:'chair',chairName:'Board Lead',text:'Review',replyTo:2},
      {by:'you',text:'Check the website',replyTo:1}]},[])
    const view=mobileView(room)
    assert.equal(title(room),text)
    assert.equal(view.question,text)
    assert.equal(view.messages[2].newTopic,true)
    assert.deepEqual(view.messages.map(m=>m.replyTo),[undefined,undefined,undefined,2,undefined])
    assert.equal(room.messages[2].replyTo,1)
    assert.deepEqual(view.links,[])
    assert.equal(website(room.messages),undefined)
    for(const value of [brief(room),handoff(room),chairDiscussion(room.messages),makePrompt('codex',room.messages,false)]){
      assert.ok(!value.includes('Old answer') && !value.includes('old.example') && !value.includes('in reply to #'))
    }
  }
})
