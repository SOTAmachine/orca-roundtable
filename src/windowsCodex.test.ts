import { assert, test } from 'orca/testing'
import { resolve } from 'node:path'
import { invalidateCodex, nativeCandidates, probe, resolveCodex, type Selection } from './windowsCodex.ts'
import { discover } from './roster.ts'
import { execute, flags, locate, type Command } from './providers.ts'
import { discuss, restore } from './meeting.ts'
import { selectable } from './protocol.ts'

const signal=new AbortController().signal
const standalone='C:\\tools\\codex.exe', desktop='D:\\app\\resources\\codex.exe'
function fixture() {
  invalidateCodex(standalone)
  invalidateCodex(desktop)
  return {
    candidates:[standalone],explicit:false,
    desktop:async ():Promise<string|undefined>=>desktop,
    identify:async (file:string):Promise<string|undefined>=>file+'-1',
    check:async (file:string):ReturnType<typeof probe>=>file===desktop?'ok':'unsupported',
    version:async ()=>'codex-cli 0.177.4'
  }
}
function roster(choice:Selection) {
  return discover(false,signal,async args=>args[0]==='agent'?{agents:[{id:'codex'}]}:
    {codex:{activeAccountId:'selected',accounts:[{id:'selected',home:resolve('private-home')}]}},
    async()=>[],undefined,async()=>choice)
}

test('Windows candidates use absolute native paths and honor a single explicit choice',()=>{
  const files=nativeCandidates({PATH:'relative;C:\\tools;.;\\\\server\\bin'},'D:\\home','x64')
  assert.equal(files[0],standalone)
  assert.ok(files.every(file=>/^[CD]:\\.*\\codex\.exe$/.test(file)))
  assert.ok(files.some(file=>file.includes('\\@openai\\codex\\node_modules\\@openai\\codex-win32-x64\\')))
  assert.deepEqual(nativeCandidates({PATH:'C:\\tools',ROUNDTABLE_CODEX_EXE:desktop}),[desktop])
})

test('help requires successful parsing and the exact option, with no prompt',async()=>{
  for(const [text,ok] of [['  --no-subagents\r\n',true],['--no-subagents-extra',false],
    ['tip: try --no-subagents',false],['',false]] as const){
    assert.equal(await probe(standalone,signal,async(file,args,s,timeout)=>{
      assert.equal(file,standalone)
      assert.deepEqual(args,['exec','--no-subagents','--help'])
      assert.equal(s,signal)
      assert.ok(timeout>0 && timeout<=2000)
      return text
    }),ok?'ok':'unsupported')
  }
  assert.equal(await probe(standalone,signal,async()=>{throw {stdout:'--no-subagents',stderr:"unexpected argument '--no-subagents'"}}),'unsupported')
  assert.equal(await probe(standalone,signal,async()=>{throw {killed:true}}),'timeout')
})

test('an older PATH hit falls back to the registered app and preserves the selected account in all modes',async()=>{
  const selected=await resolveCodex(signal,fixture())
  const result=await roster(selected)
  assert.equal(result.roster.states.codex,'ready')
  assert.equal(result.codex?.file,desktop)
  assert.equal(result.homes.codex,resolve('private-home'))
  assert.ok(!/private-home|codex\.exe/.test(JSON.stringify(result.roster)))
  for(const access of ['chat','web','full'] as const){
    const command:Command=locate('codex',access,'model',undefined,result.codex?.file)!
    assert.equal(command.file,desktop)
    assert.deepEqual(command.args,flags('codex',access,'model'))
    const args=command.args
    assert.ok(args.includes('--no-subagents') && args.includes('--ephemeral'))
    assert.equal(args[args.indexOf('--sandbox')+1],'read-only')
    assert.ok(args.includes(access==='chat'?'web_search="disabled"':'web_search="live"'))
    for(const restriction of ['--ignore-user-config','shell_tool','apps']) assert.equal(args.includes(restriction),access!=='full')
    assert.equal(args.at(-1),'-')
  }
})

test('unsupported candidates, inaccessible package and timed out probes fail closed with private diagnostics',async()=>{
  for(const mode of ['absent','inaccessible','old','timeout','explicit'] as const){
    const options=fixture()
    let lookups=0
    options.explicit=mode==='explicit'
    options.desktop=async()=>{
      lookups++
      if(mode==='inaccessible') throw Error('private path')
      return mode==='absent'?undefined:desktop
    }
    options.check=async file=> mode==='timeout'?'timeout':file===desktop && options.explicit?'ok':'unsupported'
    const result=await roster(await resolveCodex(signal,options))
    assert.equal(lookups,options.explicit?0:1)
    assert.ok(!result.codex && !selectable(result.roster.states.codex))
    assert.equal(result.roster.states.codex,'incompatible')
    assert.match(result.roster.codexIssue!,/0\.177\.4 .*--no-subagents.*[Uu]pdate/)
    assert.ok(!/private|codex\.exe.*[\\/]/.test(JSON.stringify(result.roster)))
    if(mode==='timeout') assert.match(result.roster.codexIssue!,/timed out/)
  }
})

test('a compatible standalone skips the package lookup, replacements and failures invalidate success',async()=>{
  const options=fixture()
  let calls=0, lookups=0, identity='one'
  options.desktop=async()=>{lookups++;return undefined}
  options.identify=async()=>identity
  options.check=async()=>{calls++;return identity==='one'?'ok':'unsupported'}
  for(let i=0;i<2;i++) assert.deepEqual(await resolveCodex(signal,options),{file:standalone,identity})
  assert.equal(calls,1)
  assert.equal(lookups,0)
  invalidateCodex(standalone)
  await resolveCodex(signal,options)
  assert.equal(calls,2)
  identity='two'
  for(let i=0;i<2;i++) assert.ok('issue' in (await resolveCodex(signal,options))!)
  assert.equal(calls,4)
})

test('a synthetic two-turn discussion keeps the verified executable and parses both Codex events',async()=>{
  const result=await roster(await resolveCodex(signal,fixture()))
  const room=restore({messages:[],people:['codex'],web:false},['codex'])
  const script=[
    "let text='';process.stdin.on('data',c=>text+=c).on('end',()=>{",
    "if(!process.argv.includes('--no-subagents') || !process.env.CODEX_HOME.endsWith('private-home'))process.exit(1)",
    "const answer=text.includes('double it') && text.includes('23')?'46':text.includes('14 + 9')?'23':'?'",
    "console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:answer}}))})"
  ].join('\n')
  for(const [question,expected] of [['14 + 9','23'],['double it','46']]){
    room.messages.push({by:'you',text:question})
    await discuss(room,{people:['codex'],summary:false,limit:1},signal,async turn=>{
      const command=locate('codex',turn.access,turn.model,turn,result.codex?.file)!
      assert.equal(command.file,desktop)
      return execute('codex',{...command,file:process.execPath,accountHome:result.homes.codex,
        args:['-e',script,'--',...command.args]},turn.prompt,signal)
    },()=>{})
    assert.equal(room.messages.at(-1)?.text,expected)
  }
})
