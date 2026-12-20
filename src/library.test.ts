import { assert, test } from 'orca/testing'
import { boardFrom, libraryFrom, projectEvidence } from './project.ts'
import { usageSummary, record, meter, type UsageRow } from './usage.ts'
import { parseOutput } from './providers.ts'
import { discuss, restore } from './meeting.ts'
import { handoff } from './brief.ts'
import { mobileView } from './mobile.ts'
import { localSpeech } from './speech.ts'
import { windowsRecognizer, resampleSpeech } from './localRecognizer.ts'
import { join, parse } from 'node:path'
import type { Agent, ChairRequest, Turn } from './protocol.ts'

const people:Agent[]=['codex','claude']
const signal=new AbortController().signal
const bot={name:'Atlas',id:'atlas',agent:'codex'}
const original=()=>restore({chairId:bot.id,autoChair:true,people,notes:'PRIVATE_NOTES',projectId:'private-id',web:false,
  messages:[{by:'you',text:'Where shall we meet?'},{by:'claude',text:'Use the library.'}]},people)

test('board presets retain invited models and supported tuning without access, chats, accounts or other seats',()=>{
  const room=original()
  const board=boardFrom({...room,name:'  Planning  ',models:{...room.models,codex:'example',claude:'--bad',gemini:'uninvited'},
    preferences:{codex:{effort:'high'},claude:{fast:true}},format:'debate',focus:'all'})
  assert.equal(board.name,'Planning')
  assert.equal(board.models.codex,'example')
  assert.equal(board.models.claude,'')
  assert.equal(board.preferences.codex?.effort,'high')
  assert.deepEqual(Object.keys(board).sort(),['focus','format','models','name','people','preferences'])
  assert.ok(!JSON.stringify(board).includes('uninvited'))
  const library=libraryFrom({boards:[board],projects:[{id:'one',name:'Launch',context:'Shared'}],rate:0.03})
  assert.deepEqual(libraryFrom(JSON.parse(JSON.stringify(library))),library)
  assert.deepEqual(libraryFrom({rate:-3,projects:[{id:'two'}]}),{boards:[],projects:[]})
})

test('project context is opt-in, bounded and kept separate from notes and chair transcript',async()=>{
  assert.equal(projectEvidence(), '')
  assert.ok(projectEvidence('z'.repeat(2000)).length<2050)
  for(const project of [undefined,'Team capacity is twelve.']){
    const room=original()
    room.messages.splice(1)
    const turns:Turn[]=[]
    const reviews:ChairRequest[]=[]
    await discuss(room,{chair:bot,people,summary:false,debate:true,project},signal,
      async turn=>{turns.push(turn);return {text:'Library'}},()=>{},async request=>{
        reviews.push(request)
        return {name:bot.name,text:'[[settled]] Library.'}
      })
    assert.equal(turns.length,4)
    for(const turn of turns){
      assert.equal(turn.prompt.includes('Team capacity'),!!project)
      assert.ok(!turn.prompt.includes('PRIVATE_NOTES'))
      assert.equal(turn.access,'chat')
    }
    assert.equal(reviews[0].project,project)
    assert.ok(!/PRIVATE_NOTES|Team capacity/.test(reviews[0].discussion))
    assert.ok(!JSON.stringify(mobileView(room)).includes('private-id'))
  }
})

test('the handoff carries decisions, blockers and current pins without notes, private IDs, provider costs or earlier topics',()=>{
  const room=original()
  room.messages.push({by:'you',newTopic:true,text:'Choose an entrance'},{by:'codex',text:'East is accessible.'},
    {by:'chair',chairName:'Atlas',outcome:'waiting',text:'How wide is the doorway?'})
  room.pins=[1,3]
  const draft=handoff(room,'Accessibility')
  assert.match(draft,/East is accessible/)
  assert.match(draft,/How wide is the doorway/)
  assert.match(draft,/Acceptance criteria/)
  assert.ok(!/library|private-id|PRIVATE_NOTES/.test(draft))
})

test('metering counts each attempt once and separates estimates, missing prices and provider-reported zero',()=>{
  const rows:UsageRow[]=[]
  const finish=record(rows,'Claude','example')
  finish(false,meter({input_tokens:10,output_tokens:5},0.12).meter)
  finish(false,{usd:9})
  record(rows,'Claude','example')(true)
  record(rows,'Codex','')(false,{usd:0})
  assert.equal(rows[0].requests,2)
  assert.equal(rows[0].failed,1)
  assert.equal(rows[0].tokens,15)
  assert.equal(rows[0].reported,0.12)
  assert.match(usageSummary(rows),/1 unpriced/)
  assert.match(usageSummary(rows,0.03),/0.15 combined estimate/)
  assert.deepEqual(restore({...original(),usage:rows},people).usage,rows)
  assert.deepEqual(meter({total_tokens:'bad'},-1),{})
  const claude=parseOutput('claude',JSON.stringify({type:'result',result:'ok',total_cost_usd:0.07,usage:{input_tokens:12,output_tokens:5}}),true)
  assert.deepEqual(claude,{text:'ok',meter:{tokens:17,usd:0.07}})
  const codex=parseOutput('codex','{"type":"item.completed","item":{"type":"agent_message","text":"ok"}}\n{"type":"turn.completed","usage":{"input_tokens":8,"output_tokens":5}}',true)
  assert.deepEqual(codex,{text:'ok',meter:{tokens:13}})
})

test('attempt coverage separates missing, explicit zero, partial, failed and retried chair calls',()=>{
  const rows:UsageRow[]=[]
  assert.equal(usageSummary(rows),'0 requests')
  record(rows,'Claude','')(false,{tokens:0,usd:0})
  assert.match(usageSummary(rows),/1\/1 priced.*\$0.00 reported subtotal.*0 reported tokens.*Token coverage 1\/1/)
  const failed=record(rows,'Atlas · Chair','codex')
  failed(true)
  failed(false,{tokens:123,usd:99})
  record(rows,'Atlas · Chair','codex')(false)
  assert.match(usageSummary([rows[1]]),/2 requests.*1 failed.*0\/2 priced.*2 unpriced.*Token coverage 0\/2/)
  assert.ok(!usageSummary([rows[1]]).includes('$'))
  record(rows,'Claude','')(false,{tokens:2300,usd:0.2007754})
  record(rows,'Codex','')(false,{tokens:100})
  assert.match(usageSummary(rows),/2\/5 priced.*\$0.2007754 reported subtotal.*3 unpriced.*2,400 reported tokens.*Token coverage 3\/5/)
  const room=restore(JSON.parse(JSON.stringify({...original(),usage:rows})),people)
  assert.deepEqual(room.usage,rows)
  assert.equal(handoff(room),handoff(original()))
  assert.equal(JSON.stringify(mobileView(room)).includes('0.2007754'),false)
})

test('legacy token totals survive new requests without inventing historical coverage',()=>{
  const rows:UsageRow[]=[{name:'Claude',model:'',requests:4,failed:0,reported:0,priced:0,tokens:120}]
  assert.match(usageSummary(rows),/120 reported tokens.*unknown for 4 earlier/)
  record(rows,'Claude','')(false,{tokens:5})
  record(rows,'Claude','')(true,{usd:0.05})
  const saved=restore({...original(),usage:rows},people).usage!
  assert.match(usageSummary(saved),/1\/6 priced.*125 reported tokens.*1\/2 newer.*unknown for 4 earlier/)
  assert.deepEqual(restore({...original(),usage:[{...rows[0],tokenRequests:7}]},people).usage,[])
})

test('a terminal error retains reported metadata without exposing text or counting intermediate results',()=>{
  const failure=parseOutput('claude',[
    {type:'assistant',usage:{total_tokens:100}},
    {type:'result',is_error:true,result:'private diagnostic',usage:{total_tokens:18},total_cost_usd:0.04}
  ].map(row=>JSON.stringify(row)).join('\n'),true)
  assert.ok('error' in failure && !JSON.stringify(failure).includes('private diagnostic'))
  assert.deepEqual(failure.meter,{tokens:18,usd:0.04})
})

test('Gemini model totals are counted once and partial or placeholder stats stay unknown',()=>{
  const parse=(models:unknown)=>parseOutput('gemini',JSON.stringify({response:'Yes',stats:{models}}))
  const a={tokens:{total:123,cached:20,thoughts:3}}
  assert.deepEqual(parse({a,b:{tokens:{total:7}}}),{text:'Yes',meter:{tokens:130}})
  for(const total of [undefined,null,'12',-1,0,1.5]) assert.deepEqual(parse({a,b:{tokens:{total}}}),{text:'Yes'})
  assert.deepEqual(parse({}),{text:'Yes'})
})

test('denied dictation offers Windows settings without opening them automatically or recording again',async()=>{
  const calls:string[]=[]
  const result=await localSpeech({action:'listen',id:'permission'},signal,async script=>{
    calls.push(script)
    throw Object.assign(Error('private diagnostic'),{code:33})
  })
  assert.ok(result.permissionDenied && !result.error?.includes('private'))
  assert.equal(calls.length,1)
  assert.ok(!calls[0].includes('ms-settings:'))
  const opened=await localSpeech({action:'microphoneSettings'},signal,async script=>{
    calls.push(script)
    return ''
  })
  assert.deepEqual(opened,{})
  assert.equal(calls.length,2)
  assert.ok(calls[1].includes('ms-settings:privacy-microphone') && !calls[1].includes('Recognize'))
})

test('Orca worker finds the installed recognizer without ProgramFiles or the CLI environment variable',()=>{
  const root=parse(process.cwd()).root
  const env={APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),SystemRoot:join(root,'Windows')}
  const exe=join(root,'host','Orca.exe')
  const node=join(root,'Program Files','nodejs','node.exe')
  const config=windowsRecognizer(env,exe,p=>p===node || p.endsWith('.gguf') ||
    p===join(env.LOCALAPPDATA,'Programs','orca','resources','node_modules','transcribe-cpp','dist','index.js'))
  assert.equal(config?.node,node)
  assert.equal(windowsRecognizer(env,exe,p=>p!==node),undefined)
  assert.equal(windowsRecognizer(env,exe,p=>!p.endsWith('.gguf')),undefined)
})

test('convert mono signed speech to 16 kHz samples and reject malformed audio',()=>{
  const audio=Buffer.from([0,128,0,0,0,64,0,0])
  assert.deepEqual(Array.from(resampleSpeech(audio,32000)),[-1,0.5])
  assert.deepEqual(Array.from(resampleSpeech(audio,8000)),[-1,-0.5,0,0.25,0.5,0.25,0,0])
  assert.throws(()=>resampleSpeech(audio,0))
  assert.throws(()=>resampleSpeech(audio.subarray(1),16000))
})

test('dictation levels and Finish belong to the originating panel and recording',async()=>{
  const levels:number[]=[]
  let finishes=0
  const response=localSpeech({action:'listen',id:'test'},signal,async(_script,_data,_signal,_timeout,recording)=>{
    recording!.level(17)
    return new Promise<string>(resolve=>{
      recording!.finish=()=>{finishes++;resolve('First phrase. Second phrase.')}
    })
  },'panel-one',(id,value)=>{if(id==='test')levels.push(value)})
  const finish=(owner:string,id:string)=>localSpeech({action:'finish',id},signal,undefined,owner)
  assert.deepEqual(levels,[17])
  assert.ok((await finish('panel-two','test')).error)
  assert.ok((await finish('panel-one','stale')).error)
  assert.equal(finishes,0)
  assert.deepEqual(await finish('panel-one','test'),{})
  assert.deepEqual(await response,{text:'First phrase. Second phrase.'})
  assert.ok((await finish('panel-one','test')).error)
  assert.equal(finishes,1)
})

test('only the recording owner can explicitly discard a pending native capture',async()=>{
  let aborted=false
  const pending=localSpeech({action:'listen',id:'first'},signal,async(_script,_data,workerSignal)=>{
    return new Promise<string>(resolve=>{
      workerSignal.addEventListener('abort',()=>{aborted=true;resolve('discard this')})
    })
  },'owner')
  const cancel=(id:string,owner:string)=>localSpeech({action:'cancel',id},signal,undefined,owner)
  await cancel('first','other')
  await cancel('old','owner')
  assert.equal(aborted,false)
  await cancel('first','owner')
  assert.equal(aborted,true)
  assert.deepEqual(await pending,{error:'Stopped.'})
})

test('aborting a capture discards late words and levels, then releases the microphone',async()=>{
  const controller=new AbortController()
  let emitted=0
  const result=await localSpeech({action:'listen',id:'cancel'},controller.signal,async(_script,_data,_signal,_timeout,recording)=>{
    controller.abort()
    recording!.level(10)
    return 'Late words'
  },'panel',()=>{emitted++})
  assert.equal(emitted,0)
  assert.deepEqual(result,{error:'Stopped.'})
  assert.deepEqual(await localSpeech({action:'listen',id:'next'},signal,async()=>'New words'),{text:'New words'})
})

test('speech sends reply text as data only, bounds dictation and never starts a second capture',async()=>{
  const sample='This exact reply stays in standard input.'
  const spoken=await localSpeech({action:'speak',text:sample},signal,async(script,data)=>{
    assert.equal(data,sample)
    assert.ok(!script.includes(sample))
    return ''
  })
  assert.deepEqual(spoken,{})
  const result=await localSpeech({action:'listen',id:'sample'},signal,async(_script,data)=>{
    assert.equal(data,'')
    const denied=await localSpeech({action:'listen',id:'second'},signal,async()=>{throw Error('unexpected')})
    assert.match(denied.error!,/Stop/)
    return 'x'.repeat(2200)
  })
  assert.deepEqual(result,{text:'x'.repeat(2200)})
  const failure=await localSpeech({action:'listen',id:'failure'},signal,async()=>{throw Error('device secret')})
  assert.ok(failure.error && !failure.error.includes('secret'))
})

test('long dictation reports clipping without splitting a character',async()=>{
  const text='x'.repeat(3999)
  const result=await localSpeech({action:'listen',id:'long'},signal,async()=>text+'😀')
  assert.deepEqual(result,{text,truncated:true})
})
