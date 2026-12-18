import { assert, test } from 'orca/testing'
import { catalog, options } from './catalog.ts'
import { discuss, restore } from './meeting.ts'
import { flags } from './providers.ts'
import type { Turn } from './protocol.ts'

const signal = new AbortController().signal
const example = {id:'model-a',label:'Model A',isDefault:true,supportsFastMode:true,
  defaultEffort:'high',efforts:[{value:'high'},{value:'low'},{value:'persistent'}]}

test('Orca discovery returns only usable unique choices and supported controls',async ()=>{
  const result = await catalog('codex',signal,async ()=>{throw Error()},async args=>{
    assert.deepEqual(args,['agent','models','--agent','codex'])
    return {models:[example,null,example,{id:'--flag'},{id:'bad model'},{id:'default'}]}
  })
  assert.deepEqual(result,{source:'orca',models:[{id:'model-a',label:'Model A',isDefault:true,
    efforts:['low','high'],defaultEffort:'high',fast:true}]})
  assert.deepEqual(options('gemini',[example])[0],{id:'model-a',label:'Model A',isDefault:true,efforts:[],fast:false})
})

test('missing model catalogs fall back to suggestions without exposing errors',async ()=>{
  const result = await catalog('gemini',signal,async ()=>null,async ()=>{throw Error('private')})
  assert.equal(result.source,'suggestions')
  assert.ok(result.models.some(row=>row.id==='auto'))
  assert.ok(!JSON.stringify(result).includes('private'))
})

test('restored model choices and tuning are specific to the selected participant',async ()=>{
  const room = restore({people:['codex','gemini','claude'],models:{codex:'model-a',gemini:'auto',claude:'--flag'},
    preferences:{codex:{effort:'high',fast:true},gemini:{effort:'low',fast:true},claude:{fast:true}},
    messages:[{by:'you',text:'Which park?'}]},['codex','gemini','claude'])
  const turns:Turn[] = []
  await discuss(room,{people:room.people,summary:false},signal,async turn=>{
    turns.push(turn)
    return {text:'[[pass]]'}
  },()=>{})
  assert.deepEqual(turns.map(t=>[t.model,t.effort,t.fast]),[['model-a','high',true],['auto',undefined,undefined],['',undefined,undefined]])
})

test('tuning uses the provider flags and keeps existing tool restrictions',()=>{
  const settings = {effort:'high' as const,fast:true}
  const codex = flags('codex','web','model-a',settings)
  assert.ok(codex.includes('model_reasoning_effort="high"') && codex.includes('service_tier="priority"'))
  assert.ok(codex.includes('read-only') && codex.includes('--ignore-user-config'))
  const claude = flags('claude','web','opus',settings)
  assert.ok(claude.includes('--restricted') && claude.includes('--effort') && claude.includes('{"fastMode":true}'))
  const agy = flags('antigravity','chat','model-a',settings)
  assert.ok(agy.includes('--effort') && agy.includes('--sandbox') && !agy.join().includes('fastMode'))
  assert.deepEqual(flags('gemini','web','auto',settings),flags('gemini','web','auto'))
})
