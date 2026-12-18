import { assert, test, mockHost, mountWorker } from 'orca/testing'
import { mobileController, mobileView, openViewer } from './mobile.ts'
import { restore } from './meeting.ts'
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
  assert.equal(view.decision?.sections[1].text,'Reserve it')
  assert.deepEqual(view.perspectives,[1,2])
  assert.deepEqual(view.challenges,[2])
  assert.ok(!JSON.stringify(view).includes('private-'))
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
    assert.ok(!(await shell.text()).includes(room.notes))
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

function post(url:URL,grant:string,text='@Atlas Any objections?',sequence=1,origin=url.origin) {
  return fetch(url.origin+'/message',{method:'POST',body:text,signal:AbortSignal.timeout(5000),headers:{
    Authorization:'Bearer '+grant, Origin:origin, 'Content-Type':'text/plain;charset=UTF-8',
    'X-Roundtable-Sequence':String(sequence)
  }})
}

async function join(url:URL) {
  const stream = await fetch(url.origin+'/live',{headers:{Authorization:'Bearer '+url.hash.slice(1)},signal:AbortSignal.timeout(5000)})
  const grant = stream.headers.get('x-roundtable-send')!
  assert.ok(grant && grant!==url.hash.slice(1))
  const reader = stream.body!.getReader()
  const view = JSON.parse(new TextDecoder().decode((await reader.read()).value))
  return {grant,view,reader}
}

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

test('an unused viewer times out and releases its listener',async()=>{
  let finish!:()=>void
  const ended = new Promise<void>(resolve=>{finish=resolve})
  const viewer = await openViewer(example(),finish,25)
  try { await ended } finally { viewer.stop() }
})
