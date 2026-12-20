import { assert, test, mockHost, mountWorker } from 'orca/testing'
import { mobileController, mobileView, openViewer } from './mobile.ts'
import { addressed, restore } from './meeting.ts'
import { freeDeepSeek } from './protocol.ts'
import * as worker from './worker.ts'

function example() {
  return restore({people:['claude','gemini'],models:{claude:'private-model'},chairId:'private-bot-id',
    notes:'Bring chairs',pins:[1],messages:[
      {at:100,by:'you',text:'Library or park?'},
      {by:'claude',text:'Library',phase:'opening'},
      {by:'gemini',text:'Where will everyone sit?',phase:'challenge'},
      {by:'chair',chairName:'Atlas',outcome:'decided',phase:'synthesis',text:'Recommendation — Library\nNext step — Reserve it'}
    ]},['claude','gemini'])
}

test('the mobile view includes notes, pins, chat and the current brief but omits connection settings',()=>{
  const view = mobileView(example())
  assert.equal(view.status,'Decision reached')
  assert.equal(view.notes,'Bring chairs')
  assert.ok(view.messages[1].pinned)
  assert.equal(view.decision?.name,'Atlas')
  assert.equal(view.decision?.sections.find(s=>s.label==='Next action')?.text,'Reserve it')
  assert.deepEqual(view.perspectives,[1,2])
  assert.deepEqual(view.challenges,[2])
  assert.ok(!JSON.stringify(view).includes('private-'))
})

test('phone plan reports total attempts without model names, prices or project details',()=>{
  const room=example()
  room.projectId='private-project'
  room.usage=[{name:'private-provider',model:'private-model',requests:3,failed:1,reported:7.123,priced:2,tokens:345}]
  const view=mobileView(room)
  assert.equal(view.requests,3)
  assert.ok(!/private-|7\.123|reported|priced/.test(JSON.stringify(view)))
})

test('phone source links use transcript positions, even with repeated text, and never point forward',()=>{
  const room=example()
  room.messages[0].replyTo=1
  room.messages[1].replyTo=0
  room.messages[2].text=room.messages[1].text
  room.messages[2].replyTo=1
  room.messages[3].replyTo=-1
  const view=mobileView(room)
  assert.deepEqual(view.messages.map(m=>m.replyTo),[undefined,0,1,undefined])
  assert.equal(view.decision?.source,3)
  assert.deepEqual(view.perspectives,[1,2])
})

test('mobile is off by default and cannot open an empty meeting',async()=>{
  const host = await mountWorker(worker)
  try {
    assert.deepEqual(await host.request('room.mobile',{action:'status'}),{active:false})
    assert.ok((await host.request('room.mobile',{action:'open'})).error)
    assert.deepEqual(await host.request('room.mobile',{action:'stop'}),{active:false})
  } finally { await host.deactivate() }
})

test('one loopback tab follows updates and closes before a replacement meeting',async()=>{
  const room = example()
  let ended = 0
  const viewer = await openViewer(room,()=>{ended++})
  try {
    const url = new URL(viewer.url)
    assert.equal(url.hostname,'127.0.0.1')
    const shell = await fetch(url.origin)
    assert.equal(shell.headers.get('cache-control'),'no-store')
    const page=await shell.text()
    assert.ok(!page.includes(room.notes))
    assert.ok(page.includes('<symbol id="claude"') && page.includes('<symbol id="roundtable"'))
    assert.ok(!page.includes('__SYMBOLS__') && !page.includes('orca.plugin.request'))
    const live = url.origin+'/live'
    const headers = {Authorization:'Bearer '+url.hash.slice(1)}
    assert.equal((await fetch(live)).status,404)
    assert.equal((await fetch(live,{headers,method:'POST'})).status,403)
    const stream = await fetch(live,{headers,signal:AbortSignal.timeout(5000)})
    assert.equal(stream.status,200)
    assert.equal(stream.headers.get('x-roundtable-send'),null)
    assert.equal((await post(url,url.hash.slice(1))).status,403)
    const reader = stream.body!.getReader()
    const read = async()=>JSON.parse(new TextDecoder().decode((await reader.read()).value))
    assert.equal((await read()).messages[1].text,'Library')
    assert.equal((await fetch(live,{headers})).status,404)
    viewer.update({...room,notes:'New notes'})
    assert.equal((await read()).notes,'New notes')
    viewer.update({...room,messages:[{by:'you',at:101,text:'Library or park?'}]})
    assert.equal(ended,1)
    viewer.stop()
    assert.equal(ended,1)
  } finally { viewer.stop() }
})

function post(url:URL,grant:string,text='@Atlas Any objections?',sequence=1,origin=url.origin,id?:string) {
  return fetch(url.origin+'/message',{method:'POST',body:text,signal:AbortSignal.timeout(5000),headers:{
    Authorization:'Bearer '+grant, Origin:origin, 'Content-Type':'text/plain;charset=UTF-8',
    'X-Roundtable-Sequence':String(sequence),...(id?{'X-Roundtable-Message':id}:{})
  }})
}

test('a retried mobile send with a new sequence reuses its receipt, intentional repeats remain possible',async()=>{
  const sent:string[]=[]
  const viewer=await openViewer(example(),()=>{},undefined,{async send(text){sent.push(text);return text!=='Uncertain'}})
  try{
    const url=new URL(viewer.url)
    const {grant}=await join(url)
    const submit=(text:string,n:number,id:string)=>post(url,grant,text,n,url.origin,id)
    const id=crypto.randomUUID()
    assert.equal((await submit('Same',1,id)).status,204)
    assert.equal((await submit('Same',2,id)).status,204)
    assert.equal((await submit('Different',3,id)).status,409)
    assert.equal((await submit('Same',4,crypto.randomUUID())).status,204)
    const uncertain=crypto.randomUUID()
    assert.equal((await submit('Uncertain',5,uncertain)).status,409)
    assert.equal((await submit('Uncertain',6,uncertain)).status,409)
    assert.deepEqual(sent,['Same','Same','Uncertain'])
  }finally{viewer.stop()}
})

async function join(url:URL) {
  const stream = await fetch(url.origin+'/live',{headers:{Authorization:'Bearer '+url.hash.slice(1)},signal:AbortSignal.timeout(5000)})
  const grant = stream.headers.get('x-roundtable-send')!
  assert.ok(grant && grant!==url.hash.slice(1))
  const reader = stream.body!.getReader()
  const view = JSON.parse(new TextDecoder().decode((await reader.read()).value))
  return {grant,view,reader}
}

test('a lost confirmation can be recovered after the final reply fills the meeting',async()=>{
  const room=example()
  while(room.messages.length<58) room.messages.push({by:'you',text:'Earlier'})
  let sent=0
  const viewer=await openViewer(room,()=>{},undefined,{async send(){sent++;return true}})
  try {
    const url=new URL(viewer.url)
    const {grant}=await join(url)
    const id=crypto.randomUUID()
    const submit=(seq:number,messageId=id)=>post(url,grant,'Last message',seq,url.origin,messageId)
    assert.equal((await submit(1)).status,204)
    viewer.update({...room,messages:[...room.messages,{by:'you',text:'Last message'},{by:'claude',text:'Done'}]})
    assert.equal((await submit(2)).status,204)
    assert.equal((await submit(3,crypto.randomUUID())).status,409)
    assert.equal((await post(url,grant,'Different',4,url.origin,id)).status,409)
    assert.equal(sent,1)
  } finally {viewer.stop()}
})

test('phone author buttons retain the correct seat when a namesake requires Full tools',async()=>{
  const room=example()
  room.people.push('opencode','deepseek')
  room.models.opencode=freeDeepSeek
  room.messages.push({by:'opencode',model:freeDeepSeek,text:'Free reply'},
    {by:'deepseek',text:'Other reply'}, {by:'opencode',text:'Different model'})
  const viewer=await openViewer(room,()=>{},undefined,{viaOpenCode:['deepseek'],async send(){return true}})
  try{
    const {view}=await join(new URL(viewer.url))
    const {authors,mentions}=view.editor
    const free=mentions[authors[4]]
    assert.equal(free.insert,'@DeepSeek (OpenCode) ')
    assert.deepEqual(addressed(free.insert,room.people,room.models),['opencode'])
    assert.deepEqual(authors.slice(5),[-1,-1])
    assert.ok(!JSON.stringify(view).includes(freeDeepSeek))
  }finally{viewer.stop()}
})

test('idle account and chair changes refresh phone mentions without changing the saved board',async()=>{
  const room=example()
  room.people.push('deepseek')
  const viewer=await openViewer(room,()=>{},undefined,{chair:'Atlas',activity:'idle',async control(){return true},async send(){return true}})
  try {
    const {reader,view}=await join(new URL(viewer.url))
    const read=async()=>JSON.parse(new TextDecoder().decode((await reader.read()).value))
    assert.equal(view.editor.mentions.length,4)
    viewer.setActivity('idle',{people:['gemini','deepseek'],chair:'',viaOpenCode:['deepseek']})
    const hidden=await read()
    assert.deepEqual(hidden.editor.mentions.map((row:{name:string})=>row.name),['Gemini'])
    assert.deepEqual(hidden.editor.authors,[-1,-1,0,-1])
    viewer.setActivity('idle',{people:room.people,chair:'Atlas',viaOpenCode:[]})
    assert.deepEqual((await read()).editor,view.editor)
    assert.deepEqual(room.people,['claude','gemini','deepseek'])
  } finally { viewer.stop() }
})

test('only the joined tab can submit bounded text once, with no model IDs, settings or tools',async()=>{
  const room=example()
  room.people.push('cursor','deepseek')
  const sent:string[]=[]
  const viewer=await openViewer(room,()=>{},undefined,{chair:'Atlas',viaOpenCode:['deepseek'],async send(text){ sent.push(text); return true }})
  try {
    const url=new URL(viewer.url)
    const {grant,view}=await join(url)
    assert.deepEqual(view.editor.mentions.map((row:{name:string})=>row.name),['Atlas','Claude','Gemini'])
    assert.ok(!JSON.stringify(view).includes('private-'))
    assert.ok(!JSON.stringify(view).includes(grant))
    assert.equal((await post(url,url.hash.slice(1))).status,403)
    assert.equal((await post(url,grant,'wrong origin',1,'https://example.org')).status,403)
    for (const [i,invalid] of [' ', 'a\0b', 'a'.repeat(2001), 'a'.repeat(8001)].entries()) {
      assert.equal((await post(url,grant,invalid,i+1)).status,400)
    }
    assert.equal((await post(url,grant,'  @Atlas Any objections?  ',10)).status,204)
    assert.equal((await post(url,grant,'duplicate',10)).status,409)
    viewer.update({...room,state:'archived'})
    assert.equal((await post(url,grant,'archived',11)).status,409)
    assert.deepEqual(sent,['@Atlas Any objections?'])
  } finally { viewer.stop() }
})

test('only the original panel can claim and acknowledge a reply while the session is active',async()=>{
  let url!:URL
  let close!:()=>void
  const host=await mountWorker({default(orca){
    close=mobileController(orca,async args=>{url=new URL(args[args.indexOf('--url')+1])})
  }},{host:mockHost({storage:{'meeting-v1':example()}})})
  const owner={panel:'roundtable'}
  const notification=async(index:number)=>{
    for(let i=0;i<100 && !host.posts[index];i++) await new Promise(resolve=>setTimeout(resolve,10))
    const event=host.posts[index]
    assert.equal(event.event,'room.mobileMessage')
    assert.ok(event.panel)
    assert.deepEqual(Object.keys(event.payload as object),['id'])
    return event.payload as {id:string}
  }
  try {
    assert.deepEqual(await host.request('room.mobile',{action:'open',firstAt:100,participate:true},owner),{active:true,participate:true})
    const {grant,reader}=await join(url)
    const delivery=post(url,grant)
    const request=await notification(0)
    assert.equal((await post(url,grant,'concurrent',2)).status,409)
    assert.equal(await host.request('room.mobileClaim',request,{panel:'elsewhere'}),null)
    assert.equal(await host.request('room.mobileAck',{...request,accepted:true},owner),false)
    const claim=await host.request('room.mobileClaim',request,owner)
    assert.equal(claim?.text,'@Atlas Any objections?')
    assert.equal(claim?.firstAt,100)
    assert.equal(await host.request('room.mobileClaim',request,owner),null)
    assert.ok(await host.request('room.mobileAck',{...request,accepted:true},owner))
    assert.equal((await delivery).status,204)
    const dropped=post(url,grant,'Do not deliver',3).catch(()=>null)
    const stale=await notification(1)
    await reader.cancel()
    assert.ok(!(await dropped)?.ok)
    assert.equal(await host.request('room.mobileClaim',stale,owner),null)
    assert.deepEqual(await host.request('room.mobile',{action:'status'},owner),{active:false})
  } finally {close();await host.deactivate()}
})

test('only the claiming panel can confirm a timed-out send once and only while still shared',async()=>{
  let url!:URL
  let close!:()=>void
  const host=await mountWorker({default(orca){
    close=mobileController(orca,async args=>{url=new URL(args[args.indexOf('--url')+1])},undefined,undefined,300)
  }},{host:mockHost({storage:{'meeting-v1':example()}})})
  const owner={panel:'roundtable'}
  try {
    await host.request('room.mobile',{action:'open',firstAt:100,participate:true},owner)
    const {grant,reader}=await join(url)
    for(const index of [0,1]){
      const id=crypto.randomUUID()
      const send=(seq:number)=>post(url,grant,'Question '+index,seq+index*3,url.origin,id)
      const delivery=send(1)
      for(let i=0;i<50 && !host.posts[index];i++) await new Promise(r=>setTimeout(r,5))
      const request=host.posts[index].payload as {id:string}
      assert.ok(await host.request('room.mobileClaim',request,owner))
      assert.equal(await (await delivery).text(),'uncertain')
      assert.equal((await send(2)).status,409)
      const ack={...request,accepted:true}
      assert.equal(await host.request('room.mobileAck',ack,{panel:'elsewhere'}),false)
      if(index===0){
        assert.equal(await host.request('room.mobileAck',ack,owner),true)
        assert.equal(JSON.parse(new TextDecoder().decode((await reader.read()).value)).receipt,id)
        assert.equal((await send(3)).status,204)
      } else await host.request('room.mobile',{action:'stop'},owner)
      assert.equal(await host.request('room.mobileAck',ack,owner),false)
      assert.equal(host.posts.filter(p=>p.event==='room.mobileMessage').length,index+1)
    }
  } finally {close();await host.deactivate()}
})

test('an unused viewer times out and releases its listener',async()=>{
  let finish!:()=>void
  const ended = new Promise<void>(resolve=>{finish=resolve})
  const viewer = await openViewer(example(),finish,25)
  try { await ended } finally { viewer.stop() }
})

test('the phone shares only current-topic HTTPS links and visual and topic indicators',()=>{
  const room=example()
  room.messages[0].text='Old https://old.example/'
  room.messages.push({by:'you',text:'Review [site](https://new.example/)',newTopic:true},
    {by:'claude',text:'**Main point** https://new.example/ http://other.example/',visual:true})
  const view=mobileView(room)
  assert.deepEqual(view.links,['https://new.example/'])
  assert.ok(view.messages.at(-2)?.newTopic && view.messages.at(-1)?.visual)
})

test('a participating manager can retry only the current failed eligible seat or request a brief',async()=>{
  const room=example()
  room.messages.push({by:'claude',text:'offline',error:true})
  const actions:string[]=[]
  const viewer=await openViewer(room,()=>{},undefined,{activity:'idle',chair:'Atlas',send:async()=>true,
    control:async action=>{actions.push(action);return true}})
  try{
    const url=new URL(viewer.url)
    const response=await fetch(url.origin+'/live',{headers:{Authorization:'Bearer '+url.hash.slice(1)}})
    const grant=response.headers.get('x-roundtable-send')
    const reader=response.body!.pipeThrough(new TextDecoderStream()).getReader()
    const view=JSON.parse((await reader.read()).value!)
    assert.deepEqual(view.editor.retries,[{index:4,name:'Claude'}])
    const send=(body:string,n:number)=>fetch(url.origin+'/control',{method:'POST',body,
      headers:{Origin:url.origin,Authorization:'Bearer '+grant,'Content-Type':'text/plain;charset=UTF-8','X-Roundtable-Sequence':String(n)}})
    assert.equal((await send('retryAdvisor:1',1)).status,400)
    assert.equal((await send('retryAdvisor:4',2)).status,204)
    room.messages.push({by:'you',text:'New question'})
    viewer.update(room)
    assert.equal((await send('retryAdvisor:4',3)).status,400)
    assert.equal((await send('brief',4)).status,204)
    assert.deepEqual(actions,['retryAdvisor:4','brief'])
  }finally{viewer.stop()}
})

test('phone brief requires a usable chair or eligible chat fallback and labels earlier reviews',async()=>{
  for(const mode of ['missing','linked','full','offline','chat']){
    const room=example()
    room.messages[3].earlierReview=true
    room.messages[0].text='@Claude email me at test@Claude.org'
    if(!['missing','linked'].includes(mode)) room.chairId=''
    if(mode==='full') room.people=['glm','cursor']
    const viewer=await openViewer(room,()=>{},undefined,{activity:'idle',chair:mode==='linked'?'Atlas':undefined,
      people:mode==='offline'?[]:room.people,send:async()=>true,control:async()=>true})
    try{
      const url=new URL(viewer.url)
      const response=await fetch(url.origin+'/live',{headers:{Authorization:'Bearer '+url.hash.slice(1)}})
      const reader=response.body!.pipeThrough(new TextDecoderStream()).getReader()
      const view=JSON.parse((await reader.read()).value!)
      assert.equal(view.editor.canBrief,['linked','chat'].includes(mode))
      assert.equal(view.messages[3].label,'Earlier review')
      assert.deepEqual(view.messages[0].handles,['@Claude'])
    }finally{viewer.stop()}
  }
})
