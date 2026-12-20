import { assert, test } from 'orca/testing'
import fs, { existsSync, realpathSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { mock } from 'node:test'
import { basename } from 'node:path'
import { tmpdir } from 'node:os'
import { execute, locate, parseOutput, stopProvider, watchProvider } from './providers.ts'
import type { CliAgent as Agent } from './protocol.ts'

// Observe process arguments and cwd inside a harmless stand-in, without calling any model.
const inspect = `
  const fs = require('node:fs')
  const observation = JSON.stringify({
    cwd: process.cwd(), parent: fs.realpathSync('..'),
    files: fs.readdirSync('.'), args: process.argv.slice(1)
  })
  console.log(process.argv.includes('--output-format') ? JSON.stringify({response: observation}) : observation)
`

async function probe(agent: Agent, args: string[]) {
  const answer = await execute(agent, { file: process.execPath, args }, 'test', new AbortController().signal)
  assert.ok('text' in answer)
  return JSON.parse(answer.text) as { cwd: string; parent: string; files: string[]; args: string[] }
}

test('Gemini only gets session trust at spawn in a fresh empty turn directory and retains plan mode', async () => {
  const installed = locate('gemini')
  const base = installed?.args.slice(installed.args.indexOf('--approval-mode')) ??
    ['--approval-mode', 'plan', '--output-format', 'json']
  assert.ok(!installed?.args.includes('--skip-trust'))
  assert.deepEqual(base.slice(0, 4), ['--approval-mode', 'plan', '--output-format', 'json'])
  const args = ['-e', inspect, '--', ...base]
  const first = await probe('gemini', args)
  const second = await probe('gemini', args)
  assert.notEqual(first.cwd, second.cwd)
  for (const turn of [first, second]) {
    assert.equal(turn.parent, realpathSync(tmpdir()))
    assert.notEqual(turn.cwd, process.cwd())
    assert.match(basename(turn.cwd), /^roundtable-/)
    assert.deepEqual(turn.files, [])
    assert.deepEqual(turn.args, [...base, '--skip-trust'])
    assert.ok(!existsSync(turn.cwd))
  }
  assert.ok(!args.includes('--skip-trust'))
})

test('Codex, Claude and Grok never get a trust exception', async () => {
  for (const id of ['codex', 'claude', 'grok'] as const) {
    const result = await probe(id, ['-e', inspect, '--', 'original'])
    assert.deepEqual(result.args, ['original'])
    assert.ok(!locate(id)?.args.includes('--skip-trust'))
  }
})

test('Gemini refuses to launch if the turn directory no longer appears empty', async () => {
  // Simulate another process populating the directory between creation and launch.
  const listing = mock.method(fs, 'readdirSync', () => ['unexpected-file'])
  try {
    syncBuiltinESMExports()
    const result = await execute('gemini', { file: process.execPath, args: ['-e', inspect, '--'] },
      'test', new AbortController().signal)
    assert.ok('error' in result)
    assert.match(result.error, /requires an empty temporary directory/)
  } finally {
    listing.mock.restore()
    syncBuiltinESMExports()
  }
})

test('Grok strips only a known progress preamble and never slices off an answer at an embedded tag',()=>{
  const parse=(result:string)=>parseOutput('grok',JSON.stringify({type:'result',result}),true)
  for(const text of ['Use A. [[resolved]]','Use B. [[pass]]','Mention [[pass]] in the guide.',
    'Keep the first sentence. [[resolved]] Keep the second.','[[pass]]','[[resolved]] Yes.']){
    assert.deepEqual(parse(text),{text})
  }
  assert.deepEqual(parse('Searching the web…\n[[resolved]] Done.'),{text:'[[resolved]] Done.'})
  assert.deepEqual(parse('Looking it up.[[pass]]'),{text:'[[pass]]'})
})

test('Windows stop and timeout only request cleanup for the owned running tree, with direct fallback',()=>{
  const calls:string[]=[]
  const child={pid:735,exitCode:null as number|null,signalCode:null,kill:()=>{calls.push('direct');return true}}
  stopProvider(child,'win32',pid=>calls.push('tree '+pid))
  stopProvider(child,'win32',(pid,fallback)=>{calls.push('tree '+pid);fallback()})
  stopProvider(child,'win32',(_,fallback)=>{child.exitCode=0;fallback()})
  stopProvider(child,'win32',()=>calls.push('reused'))
  assert.deepEqual(calls,['tree 735','tree 735','direct'])
})

test('explicit cancellation and provider deadline both reach the Windows cleanup path with mocked children',async()=>{
  for(const abort of [true,false]){
    const controller=new AbortController()
    const calls:string[]=[]
    const child={pid:1001,exitCode:null,signalCode:null,kill:()=>{throw Error('unexpected direct kill')}}
    const unwatch=watchProvider(controller.signal,abort?1000:1,'grok',reason=>{
      stopProvider(child,'win32',pid=>calls.push(pid+' '+reason))
    })
    if(abort) controller.abort()
    else await new Promise(resolve=>setTimeout(resolve,12))
    unwatch()
    controller.abort()
    assert.deepEqual(calls,[abort?'1001 Stopped.':'1001 Grok timed out. Try a shorter question.'])
  }
})
