import { assert, test } from 'orca/testing'
import { Discussion } from './discussion.ts'

test('Stop releases stalled requests and preflight checks before the provider responds',async()=>{
  for(const phase of ['preflight','provider']){
    let release!:(value:boolean)=>void
    const blocked=new Promise<boolean>(resolve=>{release=resolve})
    const discussion=new Discussion(phase==='preflight'?()=>blocked:undefined)
    let sent=0
    const turns=Array.from({length:14},()=>discussion.request(async()=>{sent++;return blocked}))
    discussion.abort()
    const results=await Promise.race([Promise.allSettled(turns),new Promise<null>(resolve=>setTimeout(()=>resolve(null),50))])
    release(true)
    assert.ok(results && results.every(result=>result.status==='rejected' && result.reason.name==='AbortError'))
    assert.equal(sent,phase==='provider'?14:0)
  }
})

test('a quick pause and resume invalidates an unfinished project check',async()=>{
  let release!:(value:boolean)=>void
  const check=new Promise<boolean>(resolve=>{release=resolve})
  let attempts=0, sent=false
  const discussion=new Discussion(async()=>++attempts===1?check:false)
  const pending=discussion.request(async()=>{sent=true})
  discussion.pause()
  discussion.resume()
  release(true)
  const [result]=await Promise.allSettled([pending])
  assert.equal(result.status,'rejected')
  assert.equal(attempts,2)
  assert.ok(!sent)
})

test('a paused request rechecks shared project memory before it can send',async()=>{
  let allowed=true
  let checks=0,sends=0
  const discussion=new Discussion(async()=>{checks++;return allowed})
  const turn=discussion.request(async()=>++sends)
  discussion.pause()
  await Promise.resolve()
  allowed=false
  discussion.resume()
  const result=await Promise.allSettled([turn])
  assert.equal(result[0].status,'rejected')
  assert.equal(checks,2)
  assert.equal(sends,0)
  assert.ok(discussion.signal.aborted)
})

test('a pause holds the current reply and queues new work without repeating calls',async()=>{
  const discussion=new Discussion()
  let calls=0
  const results:number[]=[]
  const ask=()=>discussion.request(async()=>++calls).then(n=>results.push(n))
  const first=ask()
  discussion.pause()
  discussion.pause()
  const second=ask()
  await new Promise(resolve=>setTimeout(resolve,0))
  assert.equal(calls,1)
  assert.deepEqual(results,[])
  discussion.resume()
  await Promise.all([first,second])
  assert.deepEqual(results,[1,2])
  assert.equal(calls,2)
})

test('ending a paused discussion discards responses and cancels queued calls',async()=>{
  const discussion=new Discussion()
  let calls=0
  const ask=()=>discussion.request(async()=>++calls)
  const first=ask()
  discussion.pause()
  const second=ask()
  discussion.abort()
  assert.equal(discussion.paused,false)
  const results=await Promise.allSettled([first,second,ask()])
  assert.ok(results.every(result=>result.status==='rejected' && result.reason.name==='AbortError'))
  assert.equal(calls,1)
})
