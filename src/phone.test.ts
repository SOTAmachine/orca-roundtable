import { assert, test, mockHost, mountWorker } from 'orca/testing'
import { offeredModels, parseStart, phoneLauncher, phoneOptions } from './phone.ts'
import { mobileController, openViewer } from './mobile.ts'
import { LocalCommandError } from './chair.ts'
import { restore } from './meeting.ts'
import { freeDeepSeek, type Roster } from './protocol.ts'

const roster={states:{codex:'ready',claude:'local',cursor:'ready',deepseek:'ready',gemini:'signin'},
  synced:true,deepSeekInOrca:true,viaOpenCode:['deepseek']} as Roster
const old=restore({people:['claude','codex'],models:{claude:'private-model'},notes:'private note',
  messages:[{by:'you',text:'private question',at:1}]},['claude','codex'])
const options=phoneOptions(old,roster,'Atlas')
const input={text:'Library or park?',people:['codex','claude'],web:false,format:'debate'}

test('when active has no workspace, phone setup accepts only an explicitly selected local workspace',async()=>{
  let close!:()=>void
  const calls:string[]=[]
  const plugin=await mountWorker({default(orca){
    close=mobileController(orca,async args=>{
      if(args[0]==='worktree') return {worktrees:[
        {id:'one',hostId:'local',path:'/work/Board',displayName:'main'},
        {id:'two',hostId:'remote',path:'/work/Remote'},
        {id:'three',hostId:'local',path:'/work/Old',isArchived:true}
      ]}
      const selector=args[args.indexOf('--worktree')+1]
      calls.push(selector)
      if(selector==='active') throw new LocalCommandError('selector_not_found')
      return {browserPageId:'p1'}
    },async()=>roster)
  }})
  try{
    const result=await plugin.request('room.phone',{action:'enable'})
    assert.deepEqual(result.workspaces,[{id:'one',name:'Board · main'}])
    assert.ok(!(await plugin.request('room.phone',{action:'enable',workspace:'two'})).enabled)
    assert.ok((await plugin.request('room.phone',{action:'enable',workspace:'one'})).enabled)
    assert.deepEqual(calls,['active','id:one'])
  } finally {close();await plugin.deactivate()}
})

test('the Start tab offers only usable basic-mode seats and accepts no tool or model overrides',()=>{
  assert.deepEqual(options.people.map(p=>p.id),['codex','claude'])
  assert.ok(!JSON.stringify(options).includes('private'))
  for(const patch of [{text:'  '},{text:'x'.repeat(2001)},{text:'bad\0text'},{format:'full'},{web:'true'},
    {people:['claude']},{people:['codex','codex']},{people:['claude','cursor']},{people:['codex','deepseek']}]){
    assert.equal(parseStart(JSON.stringify({...input,...patch}),options),undefined)
  }
  assert.deepEqual(parseStart(JSON.stringify({...input,access:'full',models:{codex:'custom'},chairId:'custom'}),options),input)
})

test('phone Adaptive offers and dispatch use the same price, ignoring client overrides',()=>{
  for(const automatic of [false,true])for(const web of [false,true]){
    const quote=phoneOptions(old,roster,'Atlas',automatic)
    assert.equal(quote.format,'adaptive')
    const shown=quote.budgets[2]
    assert.equal(shown.minutes,10)
    const parsed=parseStart(JSON.stringify({...input,web,format:'adaptive',ceiling:99}),quote)
    assert.equal(parsed?.ceiling,shown.requests+Number(web))
    assert.equal(parsed?.ceiling,14+Number(web)+Number(automatic))
  }
})

test('phone focus selection accepts only the built-in styles',()=>{
  assert.equal(options.focus,'all')
  for(const focus of ['chair','all','off']){
    assert.deepEqual(parseStart(JSON.stringify({...input,focus}),options),{...input,focus})
  }
  assert.equal(parseStart(JSON.stringify({...input,focus:'custom instructions'}),options),undefined)
})

async function connect(url:URL){
  const response=await fetch(url.origin+'/live',{signal:AbortSignal.timeout(6000),
    headers:{Authorization:'Bearer '+url.hash.slice(1)}})
  const grant=response.headers.get('x-roundtable-send')
  const reader=response.body!.pipeThrough(new TextDecoderStream()).getReader()
  const read=async()=>JSON.parse((await reader.read()).value!)
  const post=(path:string,sequence:number,body=JSON.stringify(input),id?:string)=>fetch(url.origin+'/'+path,{
    method:'POST',body,signal:AbortSignal.timeout(6000),headers:{Origin:url.origin,Authorization:'Bearer '+grant,
    'Content-Type':'text/plain;charset=UTF-8','X-Roundtable-Sequence':String(sequence),...(id?{'X-Roundtable-Message':id}:{})}})
  return {read,post,ticket:response.headers.get('x-roundtable-reconnect'),disconnect:()=>reader.cancel()}
}

test('the phone never offers models needing full tools or accepts unlisted model choices',()=>{
  const models=[freeDeepSeek,'other/model'].map(id=>({id,label:id,fast:false,efforts:[]}))
  assert.deepEqual(offeredModels('opencode',{source:'orca',models}),[{id:freeDeepSeek,label:freeDeepSeek}])
  assert.deepEqual(offeredModels('cursor',{source:'orca',models}),[])
  const form=JSON.stringify({...input,modelChoices:{codex:'not-listed'}})
  assert.equal(parseStart(form,options),undefined)
  assert.equal(parseStart(form,options,new Map([['claude',new Set(['not-listed'])]])),undefined)
})

test('a paused Start tab reconnects with fresh access and never repeats a start, message or control',async()=>{
  let starts=0
  const messages:string[]=[]
  const id=crypto.randomUUID()
  const actions:string[]=[]
  const room=restore({people:input.people,messages:[{by:'you',at:2,text:input.text}]},['codex','claude'])
  const tab=await openViewer(undefined,()=>{},20000,undefined,{
    options,ready(){},joined(){},left(){},async restorePage(){},
    async models(){return {source:'orca',models:[{id:'example',label:'Example',fast:false,efforts:[]}]}},
    async start(request){
      starts++
      assert.deepEqual(request.models,{codex:'example'})
      return {room,participation:{send:async text=>{messages.push(text);return true},activity:'running',control:async action=>{
        actions.push(action)
        return true
      }}}
    }
  })
  try {
    const url=new URL(tab.url)
    const first=await connect(url)
    assert.deepEqual(await first.read(),{setup:options})
    const form=JSON.stringify({...input,modelChoices:{codex:'example'}})
    assert.equal((await first.post('start',1,form)).status,400)
    assert.equal((await first.post('models',2,'cursor')).status,400)
    assert.equal((await first.post('models',3,'codex')).status,200)
    assert.equal((await first.post('start',4,form)).status,204)
    assert.equal((await first.read()).activity,'running')
    assert.equal((await first.post('control',5,'pause')).status,204)
    tab.setActivity('paused')
    assert.equal((await first.read()).activity,'paused')
    assert.equal((await first.post('message',6,'Test reply',id)).status,204)
    assert.equal((await first.read()).receipt,id)
    assert.ok(first.ticket && first.ticket!==url.hash.slice(1))
    await first.disconnect()
    for(let i=0;i<50 && tab.connected();i++) await new Promise(r=>setTimeout(r,10))
    assert.equal(tab.connected(),false)
    const stale=await fetch(url.origin+'/live',{headers:{Authorization:'Bearer '+url.hash.slice(1)},signal:AbortSignal.timeout(2000)})
    assert.equal(stale.status,404)
    url.hash=first.ticket!
    const next=await connect(url)
    assert.ok(next.ticket && next.ticket!==first.ticket)
    const resumed=await next.read()
    assert.equal(resumed.activity,'paused')
    assert.equal(resumed.receipt,id)
    assert.equal((await first.post('control',6,'end')).status,403)
    assert.equal((await next.post('control',1,'unknown')).status,400)
    assert.equal((await next.post('control',2,'resume')).status,204)
    assert.equal((await next.post('control',2,'end')).status,409)
    assert.equal((await next.post('message',3,'Test reply',id)).status,204)
    assert.deepEqual(messages,['Test reply'])
    assert.equal(starts,1)
    assert.deepEqual(actions,['pause','resume'])
  } finally {tab.stop()}
})

test('the Start tab hides unshared meetings and gives each start a fresh lifetime',async()=>{
  let started=0
  const room=restore({people:input.people,messages:[{by:'you',at:2,text:input.text}]},['codex','claude'])
  const tab=await openViewer(undefined,()=>{},500,undefined,{
    options,ready(){},joined(){},left(){},async start(request){
      started++
      assert.deepEqual(request,input)
      return {room,participation:{send:async()=>true}}
    }
  })
  try {
    const {read,post}=await connect(new URL(tab.url))
    assert.deepEqual(await read(),{setup:options})
    tab.update(old)
    assert.equal((await post('message',1,'test')).status,403)
    assert.equal((await post('start',2,'bad')).status,400)
    assert.equal((await post('start',3)).status,204)
    assert.equal((await read()).messages[0].text,input.text)
    assert.equal((await post('start',4)).status,403)
    tab.update(old)
    assert.deepEqual(await read(),{setup:options})
    assert.equal((await post('start',3)).status,409)
    assert.equal((await post('start',5)).status,204)
    assert.equal((await read()).messages[0].text,input.text)
    assert.deepEqual(await read(),{setup:options})
    assert.equal(started,2)
  } finally {tab.stop()}
})

test('leaving hides the room, denies writes and rejoins the same discussion without new requests',async()=>{
  let starts=0,sends=0
  let room={...old,sessionId:'original'}
  const tab=await openViewer(undefined,()=>{},20000,undefined,{
    options,ready(){},joined(){},left(){},async load(){return room},async start(){
      starts++
      return {room,participation:{send:async()=>{sends++;return true},control:async()=>true,activity:'running'}}
    }
  })
  try{
    const {read,post}=await connect(new URL(tab.url))
    await read()
    assert.equal((await post('start',1)).status,204)
    await read()
    assert.equal((await post('leave',2)).status,204)
    const parked=await read()
    assert.ok(parked.rejoin && !JSON.stringify(parked).includes('private'))
    assert.equal((await post('control',3,'continue')).status,403)
    assert.equal((await post('message',4,'send')).status,403)
    assert.equal((await post('start',5)).status,403)
    room={...room,notes:'updated privately'}
    tab.update(room)
    tab.setActivity('paused')
    assert.equal((await post('rejoin',6)).status,204)
    const latest=await read()
    assert.equal(latest.notes,room.notes)
    assert.equal(latest.activity,'paused')
    assert.equal((await post('leave',7)).status,204)
    assert.equal((await read()).deadline,parked.deadline)
    room={...room,sessionId:'different copy'}
    assert.equal((await post('rejoin',8)).status,409)
    assert.deepEqual(await read(),{setup:options})
    assert.equal(starts,1)
    assert.equal(sends,0)
  } finally {tab.stop()}
})

test('desktop offers are read-only by default and revocable while away',async()=>{
  const tab=await openViewer(undefined,()=>{},20000,undefined,{
    options,ready(){},joined(){},left(){},async start(){throw Error('unexpected start')}
  })
  try{
    const {read,post}=await connect(new URL(tab.url))
    await read()
    assert.ok(tab.offer(old))
    assert.equal(tab.offer(old),false)
    const offer=await read()
    assert.ok(offer.rejoin && !offer.canReply && !JSON.stringify(offer).includes('private'))
    assert.equal((await post('rejoin',1)).status,204)
    assert.equal((await read()).editor,undefined)
    assert.equal((await post('message',2,'send')).status,403)
    assert.equal((await post('leave',3)).status,204)
    await read()
    tab.leave()
    assert.deepEqual(await read(),{setup:options})
    assert.equal((await post('rejoin',4)).status,403)
  } finally {tab.stop()}
})

test('a running meeting shared read-only in the Start tab has the desktop status from its first update',async()=>{
  // The chair has answered and the fact check has not begun. Only the desktop knows the meeting is still running.
  const answered=restore({people:['claude','codex'],messages:[{by:'you',text:'Which day suits the book swap?',at:1},
    {by:'chair',chairName:'Atlas',at:2,outcome:'decided',summary:true,text:'Recommendation — Choose Saturday.\nNext action — Reserve the room.'}]},['claude','codex'])
  for(const [activity,status,shown] of [['running','Discussing','running'],['checking','Checking facts','running'],['idle','Done','idle']] as const){
    let url!:URL
    let close!:()=>void
    const plugin=await mountWorker({default(orca){
      close=mobileController(orca,async args=>{
        if(args[1]==='show') return {tab:{worktreeId:'sample'}}
        url=new URL(args[args.indexOf('--url')+1])
        return {browserPageId:'mine'}
      },async()=>roster)
    }},{host:mockHost({storage:{'meeting-v1':answered}})})
    try{
      await plugin.request('room.phone',{action:'enable'})
      const phone=await connect(url)
      await phone.read()
      await plugin.request('room.mobile',{action:'offer',firstAt:1,participate:false,manage:false,activity},{panel:'roundtable'})
      await phone.read()
      assert.equal((await phone.post('rejoin',1,'rejoin')).status,204)
      const first=await phone.read()
      assert.deepEqual([first.status,first.activity,first.editor],[status,shown,undefined])
    } finally {close();await plugin.deactivate()}
  }
})

test('two simultaneous Start taps cannot launch two meetings',async()=>{
  let release!:()=>void,started=0
  const pending=new Promise<void>(resolve=>{release=resolve})
  const tab=await openViewer(undefined,()=>{},20000,undefined,{
    options,ready(){},joined(){},left(){},async start(){
      started++
      await pending
      return {room:old,participation:{send:async()=>true}}
    }
  })
  try{
    const {read,post}=await connect(new URL(tab.url))
    await read()
    const first=post('start',1)
    for(let i=0;i<50 && !started;i++) await new Promise(resolve=>setTimeout(resolve,10))
    assert.equal(started,1)
    assert.equal((await post('start',2)).status,409)
    release()
    assert.equal((await first).status,204)
    assert.equal(started,1)
  } finally {release();tab.stop()}
})

test('a desktop invitation preserves the pending setup model only until a successful start',async()=>{
  const tab=await openViewer(undefined,()=>{},20000,undefined,{
    options,ready(){},joined(){},left(){},
    async models(){return {source:'orca',models:[{id:'example',label:'Example',fast:false,efforts:[]}]}},
    async start(request){
      assert.deepEqual(request.models,{codex:'example'})
      return {room:old,participation:{async send(){return true}}}
    }
  })
  try{
    const {read,post}=await connect(new URL(tab.url))
    await read()
    assert.equal((await post('models',1,'codex')).status,200)
    assert.ok(tab.offer(old))
    assert.ok((await read()).rejoin)
    assert.equal((await post('forget',2,'forget')).status,204)
    await read()
    const form=JSON.stringify({...input,modelChoices:{codex:'example'}})
    assert.equal((await post('start',3,form)).status,204)
    await read()
    tab.leave()
    await read()
    assert.equal((await post('start',4,form)).status,400)
  } finally {tab.stop()}
})

test('a disconnect before desktop claims a reply allows one manual retry of the unchanged draft',async()=>{
  let url!:URL
  let close!:()=>void
  const plugin=await mountWorker({default(orca){
    close=mobileController(orca,async args=>{
      if(args[1]==='show') return {tab:{worktreeId:'sample'}}
      url=new URL(args[args.indexOf('--url')+1])
      return {browserPageId:'mine'}
    },async()=>roster)
  }},{host:mockHost({storage:{'meeting-v1':old}})})
  const owner={panel:'roundtable'}
  const deliveries=()=>plugin.posts.filter(p=>p.event==='room.mobileMessage')
  async function request(index:number){
    for(let i=0;i<100 && !deliveries()[index];i++) await new Promise(r=>setTimeout(r,10))
    return deliveries()[index].payload as {id:string}
  }
  try {
    await plugin.request('room.phone',{action:'enable'})
    const first=await connect(url)
    await first.read()
    await plugin.request('room.mobile',{action:'offer',firstAt:1,participate:true},owner)
    await first.read()
    assert.equal((await first.post('rejoin',1,'rejoin')).status,204)
    await first.read()
    const id=crypto.randomUUID()
    const posted=first.post('message',2,'Any objections?',id)
    const stale=await request(0)
    await first.disconnect()
    const failed=await posted
    assert.equal(failed.status,409)
    assert.equal(await failed.text(),'unclaimed')
    url.hash=first.ticket!
    const next=await connect(url)
    await next.read()
    assert.equal(deliveries().length,1)
    const retry=next.post('message',1,'Any objections?',id)
    const fresh=await request(1)
    assert.equal(await plugin.request('room.mobileClaim',stale,owner),null)
    assert.equal((await plugin.request('room.mobileClaim',fresh,owner))?.text,'Any objections?')
    assert.ok(await plugin.request('room.mobileAck',{...fresh,accepted:true},owner))
    assert.equal((await retry).status,204)
    assert.equal((await next.read()).receipt,id)
    assert.equal((await next.post('message',2,'Any objections?',id)).status,204)
    assert.equal(deliveries().length,2)
  } finally {close();await plugin.deactivate()}
})

test('reconnecting while a claimed reply is saving preserves one delivery and one receipt',async()=>{
  let url!:URL
  let close!:()=>void
  const plugin=await mountWorker({default(orca){
    close=mobileController(orca,async args=>{
      if(args[1]==='show') return {tab:{worktreeId:'sample'}}
      url=new URL(args[args.indexOf('--url')+1])
      return {browserPageId:'mine'}
    },async()=>roster)
  }},{host:mockHost({storage:{'meeting-v1':old}})})
  const owner={panel:'roundtable'}
  const deliveries=()=>plugin.posts.filter(p=>p.event==='room.mobileMessage')
  try {
    await plugin.request('room.phone',{action:'enable'})
    const first=await connect(url)
    await first.read()
    await plugin.request('room.mobile',{action:'offer',firstAt:1,participate:true},owner)
    assert.ok((await first.read()).rejoin)
    assert.equal((await first.post('rejoin',1,'rejoin')).status,204)
    assert.ok((await first.read()).editor)
    const id=crypto.randomUUID()
    const posted=first.post('message',2,'Any objections?',id)
    for(let i=0;i<100 && !deliveries().length;i++) await new Promise(r=>setTimeout(r,10))
    const request=deliveries()[0].payload as {id:string}
    assert.equal((await plugin.request('room.mobileClaim',request,owner))?.text,'Any objections?')
    await first.disconnect()
    for(let i=0;i<100 && (await plugin.request('room.phone',{action:'status'})).ready;i++) await new Promise(r=>setTimeout(r,10))
    url.hash=first.ticket!
    const next=await connect(url)
    assert.equal((await next.read()).receipt,undefined)
    assert.equal((await next.post('message',1,'Any objections?',id)).status,409)
    assert.ok(await plugin.request('room.mobileAck',{...request,accepted:true},owner))
    assert.equal((await posted).status,204)
    assert.equal((await next.read()).receipt,id)
    assert.equal((await next.post('message',2,'Any objections?',id)).status,204)
    assert.equal(deliveries().length,1)
  } finally {close();await plugin.deactivate()}
})

test('phone startup only writes a changed launcher address, never the meeting or ticket',async()=>{
  const key='phone-launcher-v1'
  const config={workspace:'sample',page:'mine',url:'http://127.0.0.1:4000/'}
  const host=mockHost({storage:{'meeting-v1':old,[key]:config}})
  let close!:()=>void
  const writes:string[]=[]
  let url=config.url
  const plugin=await mountWorker({default(orca){
    orca.storage.onDidChange(({key})=>{writes.push(key)})
    close=phoneLauncher(orca,async args=>args[1]==='list'?{tabs:[{browserPageId:'mine',url:config.url}]}:{},
      async()=>old,async()=>roster,async()=>({url:url+'#transient',stop(){},connected:()=>true}))
  }},{host})
  try{
    // An enable on an already enabled launcher waits for startup in its queue.
    assert.ok((await plugin.request('room.phone',{action:'enable'})).ready)
    assert.deepEqual(writes,[])
    url='http://127.0.0.1:4001/'
    assert.ok((await plugin.request('room.phone',{action:'reopen'})).ready)
    assert.deepEqual(writes,[key])
    assert.deepEqual(host.data().storage[key],{...config,url})
    assert.deepEqual(host.data().storage['meeting-v1'],old)
  }finally{close();await plugin.deactivate()}
})

test('persistent phone setup is opt-in, reuses its own workspace tab and revokes unclaimed starts',async()=>{
  let url!:URL
  let close!:()=>void
  const host=mockHost({storage:{'meeting-v1':old}})
  let creates=0,restores=0
  const mount=()=>mountWorker({default(orca){
    close=mobileController(orca,async args=>{
      if(args[1]==='show') return {tab:{worktreeId:'sample'}}
      if(args[1]==='list')return {tabs:[{browserPageId:'mine',url:url.origin+'/'}]}
      if(args[0]==='goto'){
        assert.equal(args[args.indexOf('--page')+1],'mine')
        assert.equal(args[args.indexOf('--expect-url')+1],url.origin+'/')
        restores++
      } else {
        assert.deepEqual(args.slice(0,4),['tab','create','--worktree','active'])
        assert.ok(!args.includes('--focus'))
        creates++
      }
      url=new URL(args[args.indexOf('--url')+1])
      return {browserPageId:'mine'}
    },async()=>roster)
  }},{host})
  let plugin=await mount()
  try {
    assert.deepEqual(await plugin.request('room.phone',{action:'status'}),{enabled:false,ready:false})
    assert.equal(creates,0)
    await plugin.request('room.phone',{action:'enable'})
    assert.equal(creates,1)
    assert.ok(!JSON.stringify(host.data().storage).includes(url.hash.slice(1)))
    const {post,read}=await connect(url)
    assert.ok(!JSON.stringify(await read()).includes('private'))
    assert.deepEqual(await plugin.request('room.phone',{action:'status'}),{enabled:true,ready:true})
    const sent=post('start',1).catch(()=>null)
    for(let i=0;i<50 && !plugin.posts.some(p=>p.event==='room.mobileMessage');i++) await new Promise(r=>setTimeout(r,10))
    const event=plugin.posts.find(p=>p.event==='room.mobileMessage')!
    const request=event.payload as {id:string}
    assert.deepEqual(Object.keys(request),['id'])
    const owner={panel:'roundtable'}
    assert.deepEqual((await plugin.request('room.mobileClaim',request,owner))?.start,input)
    assert.ok(await plugin.request('room.phoneConfirm',request,owner))
    assert.equal(await plugin.request('room.phoneConfirm',request,owner),false)
    close()
    assert.ok(!(await sent)?.ok)
    assert.equal(await plugin.request('room.phoneConfirm',request,owner),false)
    await plugin.deactivate()
    plugin=await mount()
    for(let i=0;i<50 && !restores;i++) await new Promise(r=>setTimeout(r,10))
    assert.equal(creates,1)
    assert.equal(restores,1)
    await plugin.request('room.phone',{action:'disable'})
    assert.equal(host.data().storage['phone-launcher-v1'],undefined)
    assert.deepEqual(host.data().storage['meeting-v1'],old)
  } finally {close();await plugin.deactivate()}
})

test('refresh updates an existing Start grant, rejects stale selections and never enables Full tools',async()=>{
  let starts=0
  let available=options
  const viewer=await openViewer(undefined,()=>{},5000,undefined,{
    options,ready(){},joined(){},left(){},refresh:async()=>available,async start(){starts++;return undefined}
  })
  try{
    const {read,post}=await connect(new URL(viewer.url))
    assert.deepEqual((await read()).setup,options)
    available=phoneOptions(old,{...roster,states:{...roster.states,claude:'signin',gemini:'ready'}},'New chair')
    assert.equal(await (await post('start',1)).text(),'options')
    assert.deepEqual((await read()).setup,available)
    assert.equal((await post('start',2)).status,400)
    assert.equal((await post('start',3,JSON.stringify({...input,people:['codex','cursor']}))).status,400)
    assert.equal(starts,0)
    available=options
    assert.equal((await post('refresh',4,'refresh')).status,204)
    assert.deepEqual((await read()).setup,options)
  }finally{viewer.stop()}
})
