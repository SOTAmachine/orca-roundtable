import { assert, mountWorker, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { registerLauncher } from './launcher.ts'

const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json',import.meta.url),'utf8'))
const active = (pluginKey:string)=>({pluginKey,status:'running',panels:manifest.contributes.panels,
  commands:manifest.contributes.commands})

async function launch(plugins:unknown[], fail=false) {
  const calls:string[][]=[]
  const host = await mountWorker({default(orca){
    registerLauncher(orca,async args=>{
      calls.push(args)
      if(fail) throw Error('Private diagnostic')
      return {plugins}
    })
  }})
  try {
    assert.deepEqual(calls,[])
    const result=await host.command('roundtable.open',{pluginKey:'other.roundtable'})
    return {calls,result}
  } finally { await host.deactivate() }
}

test('the status bar and command palette open the approved Ariadne’s Wake panel only on request',async()=>{
  const {commands,statusBarItems,panels} = manifest.contributes
  assert.equal(manifest.id,'roundtable')
  assert.equal(manifest.name,'Ariadne’s Wake')
  assert.equal(panels[0].id,'roundtable')
  assert.equal(panels[0].title,manifest.name)
  assert.equal(statusBarItems[0].text,commands[0].title)
  assert.equal(statusBarItems[0].command,commands[0].id)
  assert.equal(commands[0].title,'Open Ariadne’s Wake')
  assert.equal(commands[0].when,'workspace')
  for(const key of ['local.roundtable','sotamachine.roundtable','SOTAmachine.roundtable']){
    const {calls}=await launch([active('other.roundtable'),active(key)])
    assert.deepEqual(calls,[['plugin','list'],['plugin','open',key,'--panel','roundtable']])
  }
})

test('unavailable or ambiguous installations get sidebar instructions without exposing CLI output',async()=>{
  const listed=active('sotamachine.roundtable')
  for(const rows of [[],[{...listed,status:'disabled'}],[listed,active('local.roundtable')],[{...listed,panels:[]}]]){
    const {calls,result}=await launch(rows)
    assert.deepEqual(calls,[['plugin','list']])
    assert.match(String(result),/More sidebar tabs/)
  }
  const {result}=await launch([],true)
  assert.match(String(result),/local workspace/)
  assert.ok(!String(result).includes('Private'))
})
