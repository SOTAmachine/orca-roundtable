import { assert, test, mountWorker, mockHost } from 'orca/testing'
import { chairStatus, configuredChair, consultChair, listChairs, LocalCommandError, setupChair } from './chair.ts'
import * as worker from './worker.ts'
import { restore, chairDiscussion, chairRetry, makePrompt, transcript, discuss } from './meeting.ts'
import { brief, perspectives } from './brief.ts'
import { ids, chairIdentity, type ChairRequest } from './protocol.ts'
import { prepareNativeChair } from './nativeChair.ts'

const id = '11111111-1111-4111-8111-111111111111'
const chat = '22222222-2222-4222-8222-222222222222'
const requestId = '33333333-3333-4333-8333-333333333333'
const bot = {id, name:'Test Chair', agent:'codex',paused:false,chats:{home:true}, specialty:'private'}
const signal = new AbortController().signal
const question:ChairRequest = {botId:id, purpose:'guide',discussion:'Example meeting'}
const place={kind:'chat',orcaSessionId:chat,hostId:'local',agent:'codex',state:'done'}
const failedTurn=[
  {kind:'message',role:'user',text:'Roundtable chair request '+requestId+'\nprivate content'},
  {kind:'error',text:'Another Codex window, terminal or chat has this conversation open. private details'}
]

function simulate(options:{busy?:boolean; shared?:boolean; stale?:boolean; wrong?:boolean; closed?:boolean} = {}) {
  const commands:string[][] = []
  let prompt = ''
  async function call(args:string[]) {
    commands.push(args)
    if(args[1]==='show') return {kind:'chat',orcaSessionId:chat,places:[place]}
    if (args[1] === 'list') return {bots:[bot,{...bot,paused:true},{...bot,server:{name:'remote'}}]}
    if (args[1] === 'chats') return {bot:bot.name,chats:[
      {id:chat,home:true,homeOf:'owner',closed:!!options.closed},
      {id,home:true,homeOf:'teammate',closed:false,lastSaid:'private'}
    ]}
    if (args[1] === 'read') return {kind:'chat',orcaSessionId:chat,state:options.busy?'working':'done',entries:[
      {kind:'message',role:'assistant',text:'private'},
      {kind:'message',role:'user',text:options.stale?'other conversation':prompt},
      {kind:'message',role:'assistant',text:'Focus on risk.'}
    ]}
    if (args[1] === 'send') {
      prompt = args[3]
      return {status:'accepted',receipt:{requestId,orcaSessionId:chat}}
    }
    if (args[1] === 'wait') return {status:'done',outcome:'success',turn:options.shared?'shared':'own',
      orcaSessionId:chat,requestId:options.wrong?'wrong':requestId}
    throw Error()
  }
  return {commands,call}
}

test('the chairman connection check is read-only, rejects a busy chat and never exposes its messages',async()=>{
  for(const busy of [true,false]){
    const {call,commands}=simulate({busy})
    const status=await chairStatus(id,signal,call)
    assert.equal(status.ready,!busy)
    assert.ok(!status.message.includes('private'))
    assert.ok(commands.every(args=>['list','chats','read','show'].includes(args[1])))
  }
  const plugin=await mountWorker(worker)
  try{
    assert.equal((await plugin.request('room.chairStatus',{botId:id})).ready,false)
  }finally{await plugin.deactivate()}
})

test('a missing wait result or late chat history can recover without another send',async()=>{
  for(const delay of ['wait','timeout','history']){
    const {call,commands}=simulate()
    let waits=0,reads=0
    const answer=await consultChair(question,signal,async args=>{
      const result=await call(args)
      if(args[1]==='wait' && ++waits===1){
        if(delay==='wait') throw Error('lost receipt')
        if(delay==='timeout') return {status:'timed_out'}
      }
      if(args[1]==='read' && args.at(-1)==='18' && ++reads===1 && delay==='history')
        return {...result,state:'working'}
      return result
    })
    assert.deepEqual(answer,{name:bot.name,text:'Focus on risk.'})
    assert.equal(commands.filter(c=>c[1]==='send').length,1)
    assert.equal(waits,delay==='history'?1:2)
    assert.equal(reads,delay==='history'?2:1)
    assert.ok(commands.filter(c=>c[1]==='wait').every(c=>c[2]===requestId))
  }
})

test('only a known pre-send failure offers a chair-only retry, never an uncertain send',async()=>{
  for(const busy of [true,false]){
    const room=board()
    const {commands,call}=simulate({busy})
    let advisors=0
    await discuss(room,{people:room.people,summary:false,chair:bot},signal,
      async turn=>{advisors++;return {text:turn.agent}},()=>{},async request=>consultChair(request,signal,async args=>{
        const result=await call(args)
        if(args[1]==='send') throw Error('confirmation lost')
        return result
      }))
    assert.equal(!!chairRetry(room,bot),busy)
    if(busy) assert.equal(advisors,2)
    assert.equal(commands.filter(c=>c[1]==='send').length,busy?0:1)
  }
})

test('only a verified conflict on this request produces a specific chair error, with no automatic resend',async()=>{
  for(const stale of [false,true]){
    const {call,commands}=simulate({stale})
    const result=await consultChair(question,signal,async args=>{
      const data=await call(args)
      if(args[1]==='wait') return {...data,outcome:'failed'}
      if(args[1]==='read' && args.at(-1)==='18') return {...data,state:undefined,entries:[...data.entries!.slice(0,2),
        {kind:'error',text:'Another Codex window, terminal or chat has this conversation open. private details'}]}
      return data
    })
    assert.ok('error' in result)
    assert.equal(JSON.stringify(result).includes('open elsewhere'),!stale)
    assert.ok(!JSON.stringify(result).includes('private'))
    assert.equal(commands.filter(row=>row[1]==='send').length,1)
  }
})

test('one verified idle owner chat recovers from a Codex conflict without changing the chat',async()=>{
  const {call,commands}=simulate()
  const answer=await consultChair(question,signal,async args=>{
    const data=await call(args)
    if(args[1]==='read' && args.at(-1)==='8') return {...data,state:undefined,entries:failedTurn}
    return data
  })
  assert.deepEqual(answer,{name:bot.name,text:'Focus on risk.'})
  assert.deepEqual(commands.map(c=>c[1]),['list','chats','read','show','send','wait','read'])
  assert.equal(commands[3][2],chat)
  assert.ok(!commands[4][3].includes('private content'))
  assert.ok(commands[4][3].startsWith('Nexus chair request '))
})

for(const name of ['Nexus','Parallax','Ariadne’s Wake']) test(name+' chair requests recover from an idle conflict',async()=>{
  const {call}=simulate()
  const entries=[{...failedTurn[0],text:name+' chair request '+requestId},failedTurn[1]]
  const answer=await consultChair(question,signal,async args=>{
    const data=await call(args)
    return args[1]==='read' && args.at(-1)==='8'?{...data,state:undefined,entries}:data
  })
  assert.deepEqual(answer,{name:bot.name,text:'Focus on risk.'})
})

test('an active, ambiguous, missing, remote or mismatched Codex session never receives a request',async()=>{
  for(const places of [[],[place,place],[{...place,state:'working'}],[{...place,state:undefined}],
      [{...place,hostId:'remote'}],[{...place,orcaSessionId:id}],[{...place,kind:'terminal'}]]){
    const {call,commands}=simulate()
    const result=await consultChair(question,signal,async args=>{
      const data=await call(args)
      return args[1]==='show'?{...data,places}:data
    })
    assert.ok('error' in result)
    assert.ok(!commands.some(c=>c[1]==='send'))
  }
})

test('unknown history cannot be treated as idle based on agent status alone',async()=>{
  for(const entries of [[],failedTurn.slice(1),[failedTurn[0],{kind:'error',text:'different failure'}],
      [{kind:'message',role:'user',text:'Not Roundtable'},failedTurn[1]]]){
    const {call,commands}=simulate()
    const result=await consultChair(question,signal,async args=>{
      const data=await call(args)
      return args[1]==='read'?{...data,entries,state:undefined}:data
    })
    assert.ok('error' in result)
    assert.ok(!commands.some(c=>c[1]==='send'))
  }
})

test('retrying a failed synthesis rebuilds the same public debate for only the original chair',async()=>{
  const room=board()
  let original:ChairRequest|undefined
  let turns=0
  await discuss(room,{people:room.people,summary:false,chair:bot,debate:true},signal,
    async()=>({text:'View '+ ++turns}),()=>{},async request=>{
      original=request
      return {error:'Conflict',conflict:true}
    })
  assert.ok(original)
  assert.equal(turns,4)
  assert.deepEqual(chairRetry(room,bot),original)
  assert.equal(chairRetry(room,{...bot,id:chat}),undefined)
  assert.equal(chairRetry({...room,autoChair:false},bot),undefined)
  assert.equal(chairRetry({...room,state:'archived'},bot),undefined)
  room.messages.push({by:'you',text:'Another question'})
  assert.equal(chairRetry(room,bot),undefined)
})

test('usable local bots are listed with minimal metadata and the rest with a plain reason', async () => {
  const bots=[bot,{...bot,name:'Ember',paused:true},{...bot,name:'Rook',server:{name:'remote'}},{...bot,name:'Wren',chats:{home:false}},{...bot,id:'odd'}]
  assert.deepEqual(await listChairs(signal,async()=>({bots})),{bots:[{id,name:bot.name,agent:bot.agent}],
    others:['Ember is paused in Orca','Rook is on another server','Wren has no Home Chat yet']})
  assert.deepEqual(await listChairs(signal,async()=>({bots:[bot]})),{bots:[{id,name:bot.name,agent:bot.agent}]})
  assert.match((await listChairs(signal,async()=>{throw Error('private')})).error!,/^Nexus could not get your bots from Orca/)
})

test('a Codex conflict pauses open chat before another advisor can bury the retry',async()=>{
  const room=board()
  let turns=0
  await discuss(room,{people:room.people,summary:false,chair:bot},signal,
    async()=>({text:'Idea '+ ++turns}),()=>{},async()=>({error:'Conflict',conflict:true}))
  assert.equal(turns,2)
  assert.equal(chairRetry(room,bot)?.remaining,0)
})

test('a healthy non-Codex chair still uses the ordinary verified chat path',async()=>{
  const {call,commands}=simulate()
  const result=await consultChair(question,signal,async args=>{
    const data=await call(args)
    return args[1]==='list'?{bots:[{...bot,agent:'claude'}]}:data
  })
  assert.deepEqual(result,{name:bot.name,text:'Focus on risk.'})
  assert.deepEqual(commands.map(c=>c[1]),['list','chats','read','send','wait','read'])
})

test('Focus Mode gives the chairman an actionable brief without changing tool permissions or tags',async()=>{
  for(const focus of [undefined,'off','all','chair'] as const) {
    const {call,commands}=simulate()
    await consultChair({...question,focus,purpose:'moderate',remaining:0},signal,call)
    const prompt=commands.find(c=>c[1]==='send')![3]
    assert.equal(prompt.includes('Focus Mode'),focus!=='off')
    assert.equal(prompt.includes('under two minutes'),focus!=='off')
    assert.match(prompt,/No tools, files/)
    assert.match(prompt,/\[\[ask-host\]\]/)
    assert.match(prompt,/\[\[settled\]\]/)
  }
})

function store() {
  type Value = Parameters<Parameters<typeof setupChair>[0]['set']>[1]
  const map = new Map<string,Value>()
  return {
    async get(key:string) { return map.get(key) ?? null },
    async set(key:string,value:Value) { map.set(key,value) }
  }
}

test('setup asks once, remembers no and refuses unsolicited chair requests',async ()=>{
  const host = mockHost()
  const plugin = await mountWorker(worker,{host})
  try {
    const status = () => plugin.request('room.chairSetup',{action:'status'})
    assert.deepEqual(await status(),{step:'welcome'})
    assert.deepEqual(await plugin.request('room.chairSetup',{action:'skip'}),{step:'off'})
    assert.deepEqual(await status(),{step:'off'})
    assert.ok('error' in await plugin.request('room.chair',question))
    assert.deepEqual(host.data().storage,{'chairman-v1':{step:'off'}})
  } finally {await plugin.deactivate()}
})

test('setup for a new bot resumes, checks the owner chat and never sends a prompt',async ()=>{
  const db=store()
  const personal={...bot,id:requestId,name:'Personal'}
  let bots=[personal]
  const calls:string[]=[]
  const call = async (args:string[])=>{
    calls.push(args[1])
    if (args[1]==='list') return {bots}
    if (args[1]==='chats' && args[3]===id) return {bot:bot.name,chats:[{id:chat,home:true,homeOf:'owner',closed:false}]}
    throw Error()
  }
  const begin = (name:string)=>setupChair(db,{action:'begin',name,automatic:true},signal,call)
  const connect = ()=>setupChair(db,{action:'connect',name:bot.name,automatic:true},signal,call)
  for (const name of ['','  ','x\ny','--foo','a'.repeat(41),' personal ']) assert.ok('error' in await begin(name))
  const pending = await begin(bot.name)
  assert.deepEqual(pending,{step:'pending',name:bot.name,automatic:true})
  assert.deepEqual(await setupChair(db,{action:'status'},signal,call),pending)
  assert.ok('error' in await connect())
  for (const [candidate,reason] of [[{...personal,name:bot.name},/^Nexus couldn’t verify/],[{...bot,paused:true},/is paused in Orca/],[{...bot,chats:{home:false}},/has no Home Chat yet/]] as const) {
    bots=[candidate]
    const result=await connect()
    assert.ok('error' in result && reason.test(result.error))
  }
  bots=[bot,bot]
  assert.ok('error' in await connect())
  bots=[personal,bot]
  const result=await connect()
  assert.deepEqual(result,{step:'linked',bot:{id,name:bot.name,agent:bot.agent},enabled:true,automatic:true,available:true})
  assert.ok(calls.every(c=>c==='list'||c==='chats'))
  assert.equal((await configuredChair(db))?.bot.id,id)
  assert.ok('error' in await setupChair(db,{action:'update',id:requestId,enabled:true,automatic:false},signal,call))
  await setupChair(db,{action:'update',id,enabled:false,automatic:true},signal,call)
  assert.equal(await configuredChair(db),undefined)
  await setupChair(db,{action:'update',id,enabled:true,automatic:false},signal,call)
  assert.equal((await configuredChair(db))?.automatic,false)
  assert.ok('error' in await setupChair(db,{action:'unlink',id:requestId},signal,call))
  await setupChair(db,{action:'update',id,enabled:false,automatic:false},signal,call)
  assert.deepEqual(await setupChair(db,{action:'unlink',id},signal,call),{step:'off'})
  assert.ok(calls.every(c=>c==='list'||c==='chats'))
})

test('upgrades preserve the exact native chair and never switch to another bot with its name',async ()=>{
  const db=store()
  const old={chairId:id,autoChair:true,notes:'private'}
  await db.set('meeting-v1',old)
  const {call,commands}=simulate()
  const initial=await setupChair(db,{action:'status'},signal,call)
  assert.deepEqual(initial,{step:'linked',bot:{id,name:bot.name,agent:bot.agent},enabled:true,automatic:true,available:true})
  assert.deepEqual(commands,[['bot','list']])
  assert.deepEqual(await db.get('meeting-v1'),old)
  await db.set('meeting-v1',{messages:[]})
  const restored=await setupChair(db,{action:'status'},signal,async ()=>({bots:[{...bot,id:requestId}]}))
  assert.deepEqual(restored,{...initial,available:false})
  assert.equal((await configuredChair(db))?.bot.id,id)
})

function desktop(options:{draft?:boolean;remote?:boolean;differentWindow?:boolean}={}) {
  const commands:string[][]=[]
  const form = (name:string,identity:string)=>[
    '31 dialog New bot','32 heading New bot','35 edit Name'+name+', Secondary Actions: SetValue',
    '36 edit Identity'+identity+', Secondary Actions: SetValue',options.remote?'39 text Remote':'39 text Local Windows',
    '45 button Link to a project, Secondary Actions: Expand','46 button Create'
  ]
  const screens = [
    ['0 window Orca','21 button Workspaces'],
    ['36 text Bots','40 button New bot or group, Secondary Actions: Expand'],
    ['31 menu New bot or group','32 menu item New bot, Secondary Actions: Expand'],
    form(options.draft?' Draft':'',''),form(' '+bot.name,''),form(' '+bot.name,' '+chairIdentity(bot.name))
  ]
  const call=async (args:string[])=>{
    commands.push(args)
    return {snapshot:{window:{id:options.differentWindow && commands.length>1?'other':'main'},treeText:screens.shift()!.join('\n')}}
  }
  return {commands,call}
}

test('a setup left unfinished by an older version still connects its new bot',async()=>{
  const db=store()
  const input={name:bot.name,automatic:true}
  await db.set('chairman-v1',{step:'pending',...input,existing:['old'],prepared:true,identityVersion:3})
  assert.deepEqual(await setupChair(db,{action:'status'},signal,async()=>({bots:[]})),{step:'pending',...input,prepared:true})
  const result=await setupChair(db,{...input,action:'check'},signal,async args=>{
    if(args[1]==='list') return {bots:[{...bot,specialty:'You are Test Chair, the advisory chair for Parallax.'}]}
    if(args[1]==='chats') return {bot:bot.name,chats:[{home:true,homeOf:'owner',closed:false,id:chat}]}
    throw Error('Unexpected action')
  })
  assert.ok('step' in result && result.step==='linked')
  assert.equal((await configuredChair(db))?.bot.id,id)
})

test('native setup prepares the form once, waits for owner creation and accepts an edited identity',async ()=>{
  const db=store()
  const ui=desktop()
  let created=false
  const call=async (args:string[])=>{
    if (args[0]==='computer') return ui.call(args)
    if (args[1]==='list') return {bots:created?[{...bot,specialty:'My own wording',linked:['project']}]:[]}
    if (args[1]==='chats') return {bot:bot.name,chats:[{home:true,homeOf:'owner',closed:false,id:chat}]}
    throw Error('Unexpected action')
  }
  const input = {name:bot.name,automatic:true}
  const prepare=()=>setupChair(db,{...input,action:'prepare'},signal,call)
  const check=()=>setupChair(db,{...input,action:'check'},signal,call)
  const waiting = {step:'pending',...input,prepared:true}
  assert.deepEqual(await prepare(),waiting)
  assert.deepEqual(ui.commands.map(args=>args[1]),['get-app-state','click','perform-secondary-action','perform-secondary-action','set-value','set-value'])
  assert.deepEqual(ui.commands.slice(1).map(args=>args[args.indexOf('--element-index')+1]),['21','40','32','35','36'])
  assert.ok(ui.commands.at(-1)?.includes(chairIdentity(bot.name)))
  assert.ok(ui.commands.every(args=>args.includes('--no-screenshot') && !args.includes('--restore-window')))
  assert.deepEqual(await setupChair(db,{action:'status'},signal,call),waiting)
  assert.deepEqual(await check(),waiting)
  created=true
  assert.equal('error' in await check(),false)
  assert.equal((await configuredChair(db))?.bot.id,id)
  assert.ok('error' in await prepare())
  assert.equal(ui.commands.length,6)
})

test('native form stops at an existing draft, remote host or window change without typing',async ()=>{
  for (const options of [{draft:true},{remote:true},{differentWindow:true}]) {
    const {call,commands}=desktop(options)
    assert.equal(await prepareNativeChair(bot.name,signal,call),false)
    assert.ok(!commands.some(a=>a[1]==='set-value'))
  }
})

test('chair sends only to the selected owner chat and matches the receipt and answer', async () => {
  const {call,commands} = simulate()
  assert.deepEqual(await consultChair(question,signal,call),{name:bot.name,text:'Focus on risk.'})
  assert.deepEqual(commands.map(c=>c[1]),['list','chats','read','show','send','wait','read'])
  assert.equal(commands[4][2],chat)
  assert.equal(commands[5][2],requestId)
  assert.ok(commands[4][3].includes('Example meeting') && !commands[4][3].includes('private content'))
})

test('no fallback to another bot, paused or busy chat, and no shared, stale or unrelated answers', async () => {
  for (const options of [{closed:true},{busy:true},{shared:true},{stale:true},{wrong:true}]) {
    const {commands,call} = simulate(options)
    const result = await consultChair(question,signal,call)
    assert.ok('error' in result)
    assert.ok(!JSON.stringify(result).includes('private'))
    assert.equal(commands.filter(c=>c[1] === 'send').length,options.busy || options.closed ? 0 : 1)
  }
  const {commands,call} = simulate()
  assert.ok('error' in await consultChair({...question,botId:chat},signal,call))
  assert.ok('error' in await consultChair(question,AbortSignal.abort(),call))
  assert.ok(!commands.some(c=>c[1] === 'send'))
})

test('chair guidance and recommendations keep names and omit notes, errors and past topics', () => {
  const room = restore({chairId:id,notes:'private',messages:[
    {by:'you',text:'earlier'}, {by:'you',text:'Decide',newTopic:true},
    {by:'codex',text:'failure',error:true}, {by:'claude',text:'Choice A'},
    {by:'chair',chairName:bot.name,text:'Risk?'},{by:'chair',chairName:bot.name,text:'Try A',summary:true}
  ]},[...ids])
  const context = chairDiscussion(room.messages)
  assert.ok(!/private|earlier|failure/.test(context))
  assert.match(context,/Decide/)
  assert.match(makePrompt('codex',room.messages,false),/Test Chair/)
  assert.match(transcript(room.messages),/Test Chair · Chair/)
  assert.match(brief(room),/Recommendation · Test Chair/)
  assert.deepEqual(perspectives(room).map(m=>m.by),['claude'])
  assert.equal(room.autoChair,false)
  assert.equal(room.chairId,id)
})

function board() {
  return restore({chairId:id,autoChair:true,people:['codex','claude'],notes:'private note',
    messages:[{by:'you',text:'old topic'},{by:'you',text:'Choose a park',newTopic:true}]},[...ids])
}

test('direct chair mention gets a single advisory reply even with automatic guidance off',async()=>{
  for (const automatic of [true,false]) {
    const room = board()
    room.autoChair = automatic
    room.messages.push({by:'you',text:'@Test Chair, which park?'})
    const {call,commands} = simulate()
    const agents:string[] = []
    await discuss(room,{people:room.people,summary:false,chair:bot},signal,async turn=>{
      agents.push(turn.agent)
      return {text:'unexpected'}
    },()=>{},(request,signal)=>consultChair(request,signal,call))
    assert.deepEqual(agents,[])
    assert.equal(commands.filter(c=>c[1]==='send').length,1)
    const prompt = commands[4][3]
    assert.match(prompt,/addressed you directly/)
    assert.match(prompt,/No tools/)
    assert.match(prompt,/@Test Chair, which park/)
    assert.ok(!/old topic|private note/.test(prompt))
    assert.equal(room.messages.length,4)
    assert.equal(room.messages[3].by,'chair')
    assert.equal(room.messages[3].replyTo,2)
    assert.equal(room.messages[3].text,'Focus on risk.')
  }
})

test('only co-mentioned advisors speak before the chair, with no second moderation round',async()=>{
  const room = board()
  room.messages.push({by:'you',text:'@Atlas @Claude what would you pick?'})
  const calls:string[] = []
  await discuss(room,{people:room.people,summary:false,chair:{...bot,name:'Atlas'}},signal,async turn=>{
    calls.push(turn.agent)
    return {text:'The pavilion. @Codex thoughts?'}
  },()=>{},async request=>{
    calls.push(request.purpose)
    assert.match(request.discussion,/The pavilion/)
    return {name:'Atlas',text:'I agree with @Claude.'}
  })
  assert.deepEqual(calls,['claude','mention'])
  assert.equal(room.messages.at(-1)?.text,'I agree with @Claude.')
  assert.equal(room.messages.at(-1)?.replyTo,2)
})

test('an advisor cannot invoke an on-request chair and a mismatched chair cannot receive the meeting',async()=>{
  for (const [by,chairId] of [['codex',id],['you',chat]] as const) {
    const room = board()
    room.autoChair = false
    room.chairId = chairId
    room.messages.push({by,text:'@Test Chair answer this'})
    let calls = 0
    await discuss(room,{people:room.people,summary:false,chair:bot},signal,async()=>({text:'[[pass]]'}),()=>{},async()=>{
      calls++
      return {name:bot.name,text:'unexpected'}
    })
    assert.equal(calls,0)
  }
})

test('automatic chair sees independent replies and directs the next speaker within the budget', async () => {
  const room = board()
  assert.ok(restore(room,[...ids]).autoChair)
  const calls:string[] = []
  const prompts:string[] = []
  const reviews:ChairRequest[] = []
  await discuss(room,{people:room.people,limit:4,summary:false,chair:bot},signal,async turn=>{
    calls.push(turn.agent)
    prompts.push(turn.prompt)
    return {text:'idea '+calls.length}
  },()=>{},async request=>{
    calls.push('chair')
    reviews.push(request)
    return {name:bot.name,text:'[[redirect]] @Claude what about shade?'}
  })
  assert.deepEqual(calls,['codex','claude','chair','claude'])
  assert.equal(reviews[0].remaining,1)
  assert.equal(reviews[0].purpose,'moderate')
  assert.match(reviews[0].discussion,/idea 1/)
  assert.match(reviews[0].discussion,/idea 2/)
  assert.ok(!/private note|old topic/.test(reviews[0].discussion))
  assert.ok(!prompts[1].includes('idea 1'))
  assert.match(prompts[2],/what about shade/)
  assert.equal(room.messages.at(-1)?.replyTo,room.messages.length-2)
  assert.ok(!transcript(room.messages).includes('[[redirect]]'))
})

test('the chair hears the follow-up before recommending or asking the host',async ()=>{
  for (const action of ['settled','ask-host']) {
    const room = board()
    const reviews:ChairRequest[] = []
    let calls = 0
    const outcome = await discuss(room,{people:room.people,summary:false,chair:bot},signal,
      async turn=>({text:++calls <= 2 ? turn.agent : '[[resolved]] South park has shade.'}),()=>{},
      async request=>{
        reviews.push(request)
        return {name:bot.name,text:request.remaining ? '[[redirect]] @Claude check shade.' :
          action==='settled' ? '[[settled]] Choose South for shade.' : '[[ask-host]] Do you need shade?'}
      })
    assert.equal(outcome,action)
    assert.equal(calls,3)
    assert.equal(reviews.length,2)
    assert.equal(reviews[1].remaining,0)
    assert.match(reviews[1].discussion,/South park has shade/)
    assert.equal(room.messages.at(-1)?.by,'chair')
    assert.equal(brief(room).includes('Choose South for shade.'),action==='settled')
    assert.ok(!transcript(room.messages).includes('[['))
  }
})

test('a talkative full board leaves the final word to the chair and ignores a saved call setting',async ()=>{
  const people = [...ids]
  const room = restore({...board(),people,limit:9},people)
  const events:string[] = []
  const outcome = await discuss(room,{people,summary:false,chair:bot,full:true},signal,async turn=>{
    events.push(turn.agent)
    return {text:'idea '+events.length}
  },()=>{},async request=>{
    events.push('chair')
    return {name:bot.name,text:request.remaining ? '[[redirect]] @Claude costs?' : '[[settled]] Pick South.'}
  })
  assert.equal(outcome,'settled')
  assert.deepEqual(events,[...people,'chair','claude','chair'])
})

test('a chair can stop a tangent or wait for the human without new calls', async () => {
  for (const action of ['settled','ask-host']) {
    const room = board()
    let calls = 0
    const outcome = await discuss(room,{people:room.people,limit:9,summary:false,chair:bot},signal,
      async turn=>{ calls++; return {text:turn.agent} },()=>{},
      async ()=>({name:bot.name,text:'[['+action+']] Focus on cost.'}))
    assert.equal(calls,2)
    assert.equal(outcome,action)
    assert.equal(room.messages.at(-1)?.text,'Focus on cost.')
  }
})

test('repeated open-chat answers go straight to a single chairman review without another round',async()=>{
  const room=board()
  let calls=0
  const reviews:ChairRequest[]=[]
  await discuss(room,{people:room.people,summary:false,chair:bot},signal,
    async()=>({text:++calls===1?'North Park':'north  park'}),()=>{},async request=>{
      reviews.push(request)
      return {name:bot.name,text:'[[research]] Check accessibility.'}
    })
  assert.equal(calls,2)
  assert.equal(reviews.length,1)
  assert.equal(reviews[0].remaining,0)
  assert.equal(reviews[0].discussion.split(/north\s+park/i).length,3)
  assert.equal(room.messages.at(-1)?.outcome,'research')
})

test('automatic chair stays out of manual rooms, wrong bot selections, quiet runs, retries and summaries', async () => {
  let reviews = 0
  for (const scenario of ['off','other','quiet','retry','summary']) {
    const room = board()
    if (scenario === 'off') room.autoChair = false
    if (scenario === 'other') room.chairId = 'other'
    if (scenario === 'retry') room.messages.push({by:'claude',text:'failed',error:true})
    await discuss(room,{people:room.people,limit:6,summary:scenario==='summary',chair:bot,
      retry:scenario==='retry'?'claude':undefined},signal,async turn=>({text:scenario==='quiet'?'[[pass]]':turn.agent}),
      ()=>{},async ()=>{ reviews++; return {name:bot.name,text:'Focus.'} })
  }
  assert.equal(reviews,0)
})

test('interrupting the chair discards late advice and prevents further board calls', async () => {
  const room = board()
  const controller = new AbortController()
  await discuss(room,{people:room.people,limit:9,summary:false,chair:bot},controller.signal,
    async turn=>({text:turn.agent}),()=>{},async ()=>{
      controller.abort()
      return {name:bot.name,text:'[[redirect]] late answer'}
    })
  assert.deepEqual(room.messages.slice(2).map(m=>m.by),room.people)
})

test('a chair failure or pass does not stall peer discussion or leak control markers', async () => {
  for (const failing of [true,false]) {
    const room = board()
    let calls = 0
    await discuss(room,{people:room.people,limit:4,summary:false,chair:bot},signal,
      async ()=>({text:'idea '+ ++calls}),()=>{},async ()=>{
        if (failing) throw Error('private diagnostic')
        return {name:bot.name,text:'[[pass]]'}
      })
    assert.equal(calls,3)
    assert.equal(room.messages.filter(m=>m.by==='chair').length,failing?1:0)
    assert.ok(!/private diagnostic|\[\[pass/.test(transcript(room.messages)))
  }
})

test('the original receipt can recover after 85 seconds without another send or accepting another turn',async()=>{
  for(const wrong of [false,true]){
    const {call,commands}=simulate({wrong})
    let waits=0
    const slow=async(args:string[])=>{
      const response=await call(args)
      if(args[1]==='wait' && waits++<2) return {status:'timed_out'}
      return response
    }
    const first=await consultChair(question,signal,slow)
    assert.ok('error' in first && first.check)
    if(!('error' in first)) throw Error()
    const second=await consultChair({...question,check:first.check},signal,slow)
    assert.equal('text' in second,!wrong)
    assert.deepEqual(commands.filter(c=>c[1]==='wait').map(c=>c[2]),[requestId,requestId,requestId])
    assert.equal(commands.filter(c=>c[1]==='send').length,1)
  }
})

test('chair conflict ignores status notices but never crosses another message',async()=>{
  for(const kind of ['status','notice','message']){
    const {call}=simulate()
    const result=await consultChair(question,signal,async args=>{
      const data=await call(args)
      if(args[1]==='read' && args.at(-1)==='18')
        return {...data,entries:[data.entries![1],{kind,role:'user',text:'Other'},failedTurn[1]]}
      return data
    })
    assert.ok('error' in result && !!result.conflict===(kind!=='message'))
  }
})

test('receipt checks preserve transient waits and stop on definitive failures without resending',async()=>{
  const pending=['working','timeout','read failure','list failure']
  for(const scenario of [...pending,'deleted','failed','shared','wrong','other user','error tail','wrong header']){
    const {call,commands}=simulate()
    let checking=false
    const run=async(args:string[])=>{
      const data=await call(args)
      if(!checking) return args[1]==='wait'?{status:'timed_out'}:data
      if(args[1]==='list' && scenario==='deleted') return {bots:[]}
      if(args[1]==='list' && scenario==='list failure') throw Error()
      if(args[1]==='wait'){
        if(scenario==='failed') return {...data,outcome:'failed'}
        if(scenario==='shared') return {...data,turn:'shared'}
        if(scenario==='wrong') return {...data,requestId:chat}
        if(scenario==='timeout') return {status:'timed_out'}
      }
      if(args[1]==='read'){
        if(scenario==='working') return {...data,state:'working'}
        if(scenario==='read failure') throw Error()
        if(scenario==='wrong header') return {...data,entries:[{kind:'message',role:'user',text:'private'}]}
        if(scenario==='other user') return {...data,entries:[...data.entries!,{kind:'message',role:'user',text:'private'},
          {kind:'message',role:'assistant',text:'private answer'}]}
        if(scenario==='error tail') return {...data,entries:[...data.entries!,{kind:'error',text:'private'},{kind:'notice'}]}
      }
      return data
    }
    const first=await consultChair(question,signal,run)
    if(!('error' in first) || !first.check) throw Error('missing receipt')
    checking=true
    const answer=await consultChair({...question,check:first.check},signal,run)
    if(!('error' in answer)) throw Error(scenario)
    assert.deepEqual(answer.check,pending.includes(scenario)?first.check:undefined)
    assert.ok(!answer.error.includes('private'))
    assert.equal(commands.filter(args=>args[1]==='send').length,1)
  }
})

const picked={step:'linked',bot:{id,name:bot.name,agent:bot.agent},enabled:true,automatic:true,available:true}
test('picking an existing bot connects it by ID in one step, whatever its name, instructions or projects',async()=>{
  const storage=store()
  const {call,commands}=simulate()
  const name='Émile (home) 🌱'
  const result=await setupChair(storage,{action:'pick',id,automatic:true},signal,async args=>
    args[1]==='list'?{bots:[{...bot,id:requestId,name},{...bot,name,specialty:'Plans my garden',linked:['one','two']}]}
      : {...await call(args),bot:name})
  assert.deepEqual(result,{...picked,bot:{...picked.bot,name}})
  assert.equal((await configuredChair(storage))?.bot.id,id)
  // Reading its chat list is the only contact. Nothing is sent or changed.
  assert.deepEqual(commands,[['bot','chats','--bot',id]])
})

test('a bot that disappears, is paused or has no open Home Chat is refused in plain words and saves nothing',async()=>{
  for(const [state,reason] of [['gone',/no longer available in Orca\. Pick another one/],['paused',/no longer available/],
    ['closed',/^Open Test Chair’s Home Chat in Orca once/],['offline',/could not get your bots from Orca/]] as const){
    const storage=store()
    const {call}=simulate({closed:state==='closed'})
    const result=await setupChair(storage,{action:'pick',id,automatic:true},signal,async args=>{
      if(args[1]!=='list') return call(args)
      if(state==='offline') throw Error('private')
      return {bots:state==='gone'?[]:[{...bot,paused:state==='paused'}]}
    })
    assert.ok('error' in result && reason.test(result.error),state)
    assert.deepEqual(await setupChair(storage,{action:'status'},signal,call),{step:'welcome'})
  }
})

test('typing the name of an existing bot offers that bot instead of a dead end',async()=>{
  const ask=(bots:unknown[],storage=store())=>setupChair(storage,{action:'prepare',name:' test chair ',automatic:true},signal,async args=>{
    assert.equal(args[1],'list')
    return {bots}
  })
  assert.deepEqual(await ask([bot]),{error:'You already have a bot called Test Chair.',bot:{id,name:bot.name,agent:bot.agent}})
  const odd={...bot,name:'Émile (home)'}
  const offered=await setupChair(store(),{action:'begin',name:'émile (home)',automatic:true},signal,async()=>({bots:[odd]}))
  assert.ok('error' in offered && offered.bot?.id===id)
  const paused=await ask([{...bot,paused:true}]), twice=await ask([bot,{...bot,id:chat}])
  assert.ok('error' in paused && !paused.bot && /but it is paused in Orca/.test(paused.error))
  assert.ok('error' in twice && !twice.bot && /more than one bot called test chair/.test(twice.error))
  // The same name on another server is someone else's bot and does not block a new one.
  const storage=store()
  const begun=await setupChair(storage,{action:'begin',name:bot.name,automatic:true},signal,async()=>({bots:[{...bot,server:{name:'remote'}}]}))
  assert.deepEqual(begun,{step:'pending',name:bot.name,automatic:true})
})

test('setup left halfway can still pick a bot, and an existing link is never replaced or changed',async()=>{
  const storage=store()
  const {call}=simulate()
  await setupChair(storage,{action:'begin',name:'Somebody new',automatic:true},signal,call)
  assert.deepEqual(await setupChair(storage,{action:'pick',id,automatic:true},signal,call),picked)
  const saved=structuredClone(await storage.get('chairman-v1'))
  const other=async()=>({bots:[bot,{...bot,id:requestId,name:'Other'}]})
  for(const action of ['pick','begin','prepare','connect','check'] as const)
    assert.ok('error' in await setupChair(storage,{action,id:requestId,name:'Other',automatic:false} as Parameters<typeof setupChair>[1],signal,other),action)
  assert.deepEqual(await setupChair(storage,{action:'status'},signal,other),picked)
  assert.deepEqual(await storage.get('chairman-v1'),saved)
  // The bot is deleted in Orca. The link stays until the person disconnects it, then another can be picked.
  const without=async()=>({bots:[{...bot,id:requestId}]})
  assert.deepEqual(await setupChair(storage,{action:'status'},signal,without),{...picked,available:false})
  assert.deepEqual(await storage.get('chairman-v1'),saved)
  assert.deepEqual(await setupChair(storage,{action:'unlink',id},signal,without),{step:'off'})
  assert.deepEqual(await setupChair(storage,{action:'pick',id,automatic:true},signal,call),picked)
})

for(const product of ['Nexus','Parallax','Roundtable','Ariadne’s Wake']) {
  test(product+' receipts require the exact request ID and never resend',async()=>{
    const {call,commands}=simulate()
    const check={headerId:id,requestId}
    for(const suffix of [id,chat,id+' extra']){
      const answer=await consultChair({...question,check},signal,async args=>{
        const data=await call(args)
        if(args[1]!=='read') return data
        const user={kind:'message',role:'user',text:product+' chair request '+suffix+'\r\nExample'}
        return {...data,entries:[user,{kind:'message',role:'assistant',text:'Verified'}]}
      })
      assert.equal('text' in answer,suffix===id)
    }
    assert.ok(!commands.some(args=>args[1]==='send'))
  })
}

test('only a definite lost receipt with empty, idle history ends a failed lookup',async()=>{
  for(const kind of ['not_found','request_expired','unknown_request','network','runtime_unavailable','working','read failure','timeout']){
    const {call,commands}=simulate()
    const check={headerId:id,requestId}
    const answer=await consultChair({...question,check},signal,async args=>{
      if(args[1]==='wait'){
        if(kind==='timeout') return {status:'timed_out'}
        if(kind==='not_found' || kind==='network') throw Error(kind)
        throw new LocalCommandError(kind==='working' || kind==='read failure'?'request_not_found':kind)
      }
      if(args[1]==='read'){
        if(kind==='read failure') throw Error()
        return {kind:'chat',orcaSessionId:chat,state:kind==='working'?'working':'done',entries:[]}
      }
      return call(args)
    })
    if(!('error' in answer)) throw Error(kind)
    assert.deepEqual(answer.check,['not_found','request_expired','unknown_request'].includes(kind)?undefined:check)
    assert.ok(!commands.some(args=>args[1]==='send'))
  }
})
test('every chair prompt carries its own verified request ID, including the page answer',async()=>{
  const seen=new Set<string>()
  for(const request of [question,{...question,purpose:'mention' as const},{...question,purpose:'summary' as const},
    ...[0,2].map(remaining=>({...question,purpose:'moderate' as const,remaining})),
    {...question,purpose:'summary' as const,passageAnswer:true,discussion:'{"facts":[]}'}
  ] as ChairRequest[]){
    const {call,commands}=simulate()
    const result=await consultChair(request,signal,call)
    assert.deepEqual(result,{name:bot.name,text:'Focus on risk.'})
    const prompt=commands.find(c=>c[1]==='send')![3],first=prompt.split('\n')[0]
    assert.match(first,/^Nexus chair request [a-f0-9-]{36}$/)
    assert.ok(!seen.has(first))
    seen.add(first)
    if(request.passageAnswer)assert.ok(prompt.endsWith(request.discussion))
    for(const guard of [{stale:true},{wrong:true},{shared:true}])
      assert.ok('error' in await consultChair(request,signal,simulate(guard).call))
  }
})

