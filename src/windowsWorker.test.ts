import { assert, mountWorker, test } from 'orca/testing'
import { mock } from 'node:test'
import child from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { mkdtempSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as worker from './worker.ts'

// Use a non-executable marker file. The stand-in handles only our fixture,
// never forwards a prompt and cannot start the installed Codex CLI.
if(process.platform==='win32') test('Windows worker rechecks a replaced executable before sending a reply',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'roundtable-fixture-'))
  const file=join(dir,'codex.exe')
  const prior=process.env.ROUNDTABLE_CODEX_EXE
  const originalExec=child.execFile, originalSpawn=child.spawn
  const launched:string[]=[]
  const probes:string[]=[]
  const exec=mock.method(child,'execFile',(path:string,args:string[],opts:any,callback:any)=>{
    let text=''
    if(path===file){
      const current=readFileSync(file,'utf8')
      if(args[0]==='--version') text='codex-cli 0.177.4'
      else{
        assert.deepEqual(args,['exec','--no-subagents','--help'])
        assert.equal(opts.shell,false)
        assert.ok(!opts.env.OPENAI_API_KEY && !opts.env.CODEX_HOME)
        assert.ok(opts.timeout && opts.maxBuffer)
        assert.notEqual(opts.cwd,process.cwd())
        assert.deepEqual(readdirSync(opts.cwd),[])
        probes.push(current)
        text=current==='supported'?'  --no-subagents':'  --other'
      }
    } else {
      text=JSON.stringify({ok:true,result:args[0]==='agent'?{agents:[{id:'codex'}]}:{codex:{systemDefault:{hasAuth:true}}}})
    }
    return originalExec(process.execPath,['-e','console.log('+JSON.stringify(text)+')'],opts,callback)
  })
  const spawn=mock.method(child,'spawn',(path:string,args:string[],opts:any)=>{
    launched.push(path)
    assert.equal(path,file)
    assert.ok(args.includes('--no-subagents'))
    return originalSpawn(process.execPath,['-e','process.stdin.resume();console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"ok"}}))'],opts)
  })
  try {
    process.env.ROUNDTABLE_CODEX_EXE=file
    writeFileSync(file,'supported')
    syncBuiltinESMExports()
    const plugin=await mountWorker(worker)
    try {
      const roster=await plugin.request('room.roster')
      assert.ok(['ready','local'].includes(roster.states.codex))
      assert.ok(!JSON.stringify(roster).includes('roundtable-fixture'))
      const turn={agent:'codex' as const,prompt:'synthetic'}
      assert.deepEqual(await plugin.request('room.reply',turn),{text:'ok'})
      writeFileSync(file,'old')
      const result=await plugin.request('room.reply',turn)
      assert.ok('error' in result && result.error.includes('0.177.4') && result.error.includes('--no-subagents'))
      assert.deepEqual(launched,[file])
      assert.deepEqual(probes,['supported','old'])
      assert.ok(!(await plugin.request('room.agents')).includes('codex'))
    } finally {await plugin.deactivate()}
  } finally {
    exec.mock.restore()
    spawn.mock.restore()
    syncBuiltinESMExports()
    if(prior===undefined) delete process.env.ROUNDTABLE_CODEX_EXE
    else process.env.ROUNDTABLE_CODEX_EXE=prior
    unlinkSync(file)
    rmdirSync(dir)
  }
})
