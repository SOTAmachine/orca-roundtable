import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { installedVersion as installed } from './protocol.ts'
import { offeredRelease, registerUpdates } from './updates.ts'

const owner={panel:'roundtable'}
const day=86400000
const catalog=(...releases:unknown[])=>({plugins:[
  {id:'other.roundtable',releases:[{version:'10.0.0'}]},
  {id:'sotamachine.roundtable',releases}
]})

test('the panel version matches both published metadata files',()=>{
  for(const file of ['orca-plugin.json','package.json'])
    assert.equal(JSON.parse(readFileSync(new URL('../'+file,import.meta.url),'utf8')).version,installed)
})

test('only newer stable Ariadne’s Wake releases compatible with a known host are offered',()=>{
  const data=catalog(null,{version:'0.1.10'},{version:'0.1.9'},{version:'0.2.0',minimumOrca:'1.5.0'},
    {version:'1.0.0-rc.1'},{version:'1.0.0/other'},{version:'2.0.0',minimumOrca:12},{version:'01.0.0'})
  assert.equal(offeredRelease(data,'0.1.8','1.4.291'),'0.1.10')
  assert.equal(offeredRelease(data,'0.1.10','1.4.291'),undefined)
  assert.equal(offeredRelease(data,'0.1.10','1.5.0'),'0.2.0')
  for(const bad of [undefined,null,{},data,{plugins:[null,{}]}])
    assert.equal(offeredRelease(bad,'1.0.0'),undefined)
})

test('concurrent panels share one check, cached actions survive restart and Later lasts a full day',async()=>{
  let now=100000000, checks=0, opened=0
  const host=mockHost()
  const start=()=>mountWorker({default(orca){
    registerUpdates(orca,async()=>{checks++;return catalog({version:'1.2.3'})},()=>now,async()=>{opened++;return true})
  }},{host})
  let worker=await start()
  const page=(version='1.2.3',panel=owner)=>worker.request('room.updatePage',{version},panel)
  const check=(later?:string)=>worker.request('room.updates',later?{later}:{},owner)
  try{
    assert.equal(await page(),false)
    assert.equal(checks,0)
    const [a,b]=await Promise.all([check(),check()])
    assert.deepEqual(a,b)
    assert.deepEqual(a,{installed,latest:'1.2.3',nextCheck:now+day})
    await worker.deactivate()
    worker=await start()
    assert.deepEqual(await check('9.0.0'),a)
    assert.equal(checks,1)
    assert.equal(await page('9.0.0'),false)
    assert.equal(await page('1.2.3',{panel:'other'}),false)
    assert.equal(await page(),true)
    now+=60000
    const later=await check('1.2.3')
    assert.equal(later.laterUntil,now+day)
    assert.equal(await page(),false)
    await worker.deactivate()
    worker=await start()
    now+=day-1000
    assert.equal((await check()).laterUntil,later.laterUntil)
    assert.equal(await page(),false)
    now+=1000
    assert.equal(await page(),true)
    assert.equal(opened,2)
    assert.equal(checks,2)
  }finally{await worker.deactivate()}
})

test('offline checks stay quiet, a new version clears Later and a failed refresh drops stale offers',async()=>{
  let now=100000000, checks=0
  const worker=await mountWorker({default(orca){
    registerUpdates(orca,async()=>{
      checks++
      if(checks===1 || checks===4) throw Error('offline')
      return catalog({version:'1.0.'+checks})
    },()=>now)
  }})
  try{
    const check=()=>worker.request('room.updates',{},owner)
    assert.deepEqual(await check(),{installed,nextCheck:now+day})
    await check()
    assert.equal(checks,1)
    now+=day
    assert.equal((await check()).latest,'1.0.2')
    now+=1000
    await worker.request('room.updates',{later:'1.0.2'},owner)
    now+=day-1000
    assert.deepEqual(await check(),{installed,nextCheck:now+day,latest:'1.0.3'})
    now+=day
    assert.deepEqual(await check(),{installed,nextCheck:now+day})
  }finally{await worker.deactivate()}
})
