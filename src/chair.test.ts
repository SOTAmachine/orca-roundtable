import { assert, test, mountWorker, mockHost } from 'orca/testing'
import { configuredChair, consultChair, listChairs, setupChair } from './chair.ts'
import * as worker from './worker.ts'
import { restore, chairDiscussion, makePrompt, transcript, discuss } from './meeting.ts'
import { brief, perspectives } from './brief.ts'
import { ids, chairIdentity, type ChairRequest } from './protocol.ts'
import { prepareNativeChair } from './nativeChair.ts'

const id = '11111111-1111-4111-8111-111111111111'
const chat = '22222222-2222-4222-8222-222222222222'
const requestId = '33333333-3333-4333-8333-333333333333'
const bot = {id, name:'Test Chair', agent:'codex',paused:false,chats:{home:true}, specialty:'private'}
const signal = new AbortController().signal
const question:ChairRequest = {botId:id, purpose:'guide',discussion:'Example meeting'}

function simulate(options:{busy?:boolean; shared?:boolean; stale?:boolean; wrong?:boolean; closed?:boolean} = {}) {
  const commands:string[][] = []
  let prompt = ''
  async function call(args:string[]) {
    commands.push(args)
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

test('only local active bots appear with minimal metadata', async () => {
  assert.deepEqual(await listChairs(signal,simulate().call),{bots:[{id,name:bot.name,agent:bot.agent}]})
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

test('dedicated setup resumes, checks the new owner chat and never returns other bots or sends a prompt',async ()=>{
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
  for (const candidate of [{...personal,name:bot.name},{...bot,paused:true},{...bot,chats:{home:false}}]) {
    bots=[candidate]
    assert.ok('error' in await connect())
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
  assert.ok('error' in await setupChair(db,{action:'unlink',id},signal,call))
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

test('native setup prepares the form once, waits for owner creation and links only the new verified chair',async ()=>{
  const db=store()
  const ui=desktop()
  let created=false
  let specialty='Different purpose'
  const call=async (args:string[])=>{
    if (args[0]==='computer') return ui.call(args)
    if (args[1]==='list') return {bots:created?[{...bot,specialty,linked:[]}]:[]}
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
  assert.ok('error' in await check())
  assert.equal(await configuredChair(db),undefined)
  specialty=chairIdentity(bot.name)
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
  assert.deepEqual(commands.map(c=>c[1]),['list','chats','read','send','wait','read'])
  assert.equal(commands[3][2],chat)
  assert.equal(commands[4][2],requestId)
  assert.ok(commands[3][3].includes('Example meeting') && !commands[3][3].includes('private content'))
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
    const prompt = commands[3][3]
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
