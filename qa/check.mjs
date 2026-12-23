// Run every group even if one fails. Missing tools, unexecuted suites and skipped tests fail the check.
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {readdirSync} from 'node:fs'
import {createRequire} from 'node:module'
import {dirname, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {promisify, stripVTControlCharacters} from 'node:util'

const require = createRequire(import.meta.url)
const cwd = fileURLToPath(new URL('../',import.meta.url))
const exec = promisify(execFile)
async function run(program,args) {
  return exec(program,args,{cwd,windowsHide:true,timeout:120000,maxBuffer:8*1024*1024})
}
const node = (...args)=>run(process.execPath,args)
async function orca(command) {
  const {stdout,stderr}=await run(process.env.ORCA_CLI_COMMAND || 'orca',['plugin',command,'.','--json'])
  const report=JSON.parse(stdout)
  assert.equal(report.ok,true,stdout.slice(-1500))
  if(command!=='test') return
  const tests=readdirSync(resolve(cwd,'src'),{recursive:true})
    .filter(file=>file.endsWith('.test.ts')).map(file=>'src/'+file.replaceAll('\\','/')).sort()
  assert.deepEqual(report.result.files.map(file=>file.replaceAll('\\','/')).sort(),tests)
  const summary=stripVTControlCharacters(stderr)
  const count=name=>{
    const match=summary.match(new RegExp('\\b'+name+' (\\d+)\\s*$','m'))
    assert(match,'Missing test summary for '+name+'\n'+summary.slice(-600))
    return Number(match[1])
  }
  const total=count('tests')
  assert(total>0)
  assert.equal(count('pass'),total)
  for(const key of ['fail','cancelled','skipped','todo']) assert.equal(count(key),0,key)
  return total+' tests in '+tests.length+' files'
}
async function typecheck(){
  const types=dirname(dirname(require.resolve('@types/node/package.json')))
  await node(require.resolve('typescript/bin/tsc'),'-p','.','--typeRoots','.orca/types,'+types,'--noEmit')
}
const groups = {
  manifest:()=>orca('validate'),
  plugin:()=>orca('check'),
  tests:()=>orca('test'),
  types:typecheck,
  matrix:async()=>(await node('qa/matrix.mjs')).stdout,
  // A full meeting, the first setup of a brand-new user, and the phone page tapped the way Orca's phone app taps it.
  browser:async()=>(await Promise.all(['qa/browser.cjs','qa/setup.cjs','qa/tap.cjs'].map(file=>node(file)))).map(({stdout})=>stdout).join(''),
  // Concise brief and automatic research fixtures. Previews go to a temporary folder.
  brief:async()=>(await node('qa/atlas-ui.cjs')).stdout.split('\n').filter(line=>line.startsWith('PASS')).join(' | '),
  research:async()=>(await node('qa/automatic-research.cjs')).stdout,
  // Independent evidence review and adaptive meeting length on desktop and phone fixtures.
  adaptive:async()=>(await node('qa/adaptive.cjs')).stdout.split('\n').filter(line=>line.startsWith('PASS')).join(' | '),
  // The four statuses on desktop and phone, Archive and the Advisors panel at three widths. Pictures go to a temporary folder.
  status:async()=>(await node('qa/status.cjs')).stdout.split('\n').filter(line=>line.startsWith('PASS')).join(' | '),
  // The typed-in reveal and the look of the desktop panel and the phone tab. Pictures go to a temporary folder.
  visual:async()=>(await node('qa/visual-pass.cjs')).stdout.split('\n').filter(line=>line.startsWith('PASS')).join(' | ')
}
await Promise.all(Object.entries(groups).map(async ([name,check])=>{
  try{
    const details=await check()
    console.log('PASS',name,details?.trim()??'')
  }catch(error){
    process.exitCode=1
    console.error('FAIL',name,error.message.slice(-2000),error.stdout?.slice(-2000)??'',error.stderr?.slice(-2000)??'')
  }
}))
if(!process.exitCode) console.log('All local regression groups passed.')
