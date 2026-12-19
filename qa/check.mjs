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
  browser:async()=>(await node('qa/browser.cjs')).stdout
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
