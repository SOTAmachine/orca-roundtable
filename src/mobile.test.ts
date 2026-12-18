import { assert, test, mountWorker } from 'orca/testing'
import { mobileView, openViewer } from './mobile.ts'
import { restore } from './meeting.ts'
import * as worker from './worker.ts'

function example() {
  return restore({people:['claude','gemini'],models:{claude:'private-model'},chairId:'private-bot-id',
    notes:'Bring chairs',pins:[1],messages:[
      {at:100,by:'you',text:'Library or park?'},
      {by:'claude',text:'Library',phase:'opening'},
      {by:'gemini',text:'Where will everyone sit?',phase:'challenge'},
      {by:'chair',chairName:'Atlas',outcome:'decided',phase:'synthesis',text:'Recommendation — Library\nNext step — Reserve it'}
    ]},['claude','gemini'])
}

test('the mobile view includes notes, pins, chat and the current brief but omits connection settings',()=>{
  const view = mobileView(example())
  assert.equal(view.status,'Decision reached')
  assert.equal(view.notes,'Bring chairs')
  assert.ok(view.messages[1].pinned)
  assert.equal(view.decision?.name,'Atlas')
  assert.equal(view.decision?.sections[1].text,'Reserve it')
  assert.deepEqual(view.perspectives,[1,2])
  assert.deepEqual(view.challenges,[2])
  assert.ok(!JSON.stringify(view).includes('private-'))
})

test('mobile is off by default and cannot open an empty meeting',async()=>{
  const host = await mountWorker(worker)
  try {
    assert.deepEqual(await host.request('room.mobile',{action:'status'}),{active:false})
    assert.ok((await host.request('room.mobile',{action:'open'})).error)
    assert.deepEqual(await host.request('room.mobile',{action:'stop'}),{active:false})
  } finally { await host.deactivate() }
})

test('one loopback tab follows updates and closes before a replacement meeting',async()=>{
  const room = example()
  let ended = 0
  const viewer = await openViewer(room,()=>{ended++})
  try {
    const url = new URL(viewer.url)
    assert.equal(url.hostname,'127.0.0.1')
    const shell = await fetch(url.origin)
    assert.equal(shell.headers.get('cache-control'),'no-store')
    assert.ok(!(await shell.text()).includes(room.notes))
    const live = url.origin+'/live'
    const headers = {Authorization:'Bearer '+url.hash.slice(1)}
    assert.equal((await fetch(live)).status,404)
    assert.equal((await fetch(live,{headers,method:'POST'})).status,403)
    const stream = await fetch(live,{headers,signal:AbortSignal.timeout(5000)})
    assert.equal(stream.status,200)
    const reader = stream.body!.getReader()
    const read = async()=>JSON.parse(new TextDecoder().decode((await reader.read()).value))
    assert.equal((await read()).messages[1].text,'Library')
    assert.equal((await fetch(live,{headers})).status,404)
    viewer.update({...room,notes:'New notes'})
    assert.equal((await read()).notes,'New notes')
    viewer.update({...room,messages:[{by:'you',at:101,text:'Library or park?'}]})
    assert.equal(ended,1)
    viewer.stop()
    assert.equal(ended,1)
  } finally { viewer.stop() }
})

test('an unused viewer times out and releases its listener',async()=>{
  let finish!:()=>void
  const ended = new Promise<void>(resolve=>{finish=resolve})
  const viewer = await openViewer(example(),finish,25)
  try { await ended } finally { viewer.stop() }
})
