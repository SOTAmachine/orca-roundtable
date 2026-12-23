// The typed-in reveal: pace and cap, skipping, what is never written in again, reduced motion, and that nothing
// waits for it. The drawing itself is checked in a real browser by qa/visual-pass.cjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { arrivals, revealPace, revealRate, typer, wordChunks } from './reveal.ts'

const source=(name:string)=>readFileSync(new URL('./'+name,import.meta.url),'utf8')
// A page whose clock and frames the test drives. Each frame is 16 ms.
function page(still=false){
  let now=0
  const frames:(()=>void)[]=[]
  const state={still}
  const pen=typer({now:()=>now,frame:(step=()=>{})=>{frames.push(step)},still:()=>state.still})
  // Run frames until nothing is scheduled. Returns the milliseconds that passed.
  const run=(limit=10000)=>{
    const began=now
    while(frames.length && now-began<limit){now+=16;frames.shift()!()}
    return now-began
  }
  return {pen,frames,state,run,tick:()=>{now+=16;frames.shift()?.()}}
}
const sizes=(text:string)=>wordChunks(text).map(word=>word.length)
const prose=(words:number)=>Array.from({length:words},(_,i)=>'word'+i).join(' ')

test('a reply is cut into whole words and nothing is lost',()=>{
  for(const text of ['One two  three.\n\n- four\n- five','  leading space','trailing space  ','single','','   ','**Facts:** [a link](https://example.com) and `code`.','日本語の文 と 単語'])
    assert.equal(wordChunks(text).join(''),text)
  assert.deepEqual(wordChunks('One two  three.\nfour'),['One ','two  ','three.\n','four'])
  // No step can end inside a word, so markup that was drawn as one word appears as one.
  assert.ok(wordChunks('alpha beta gamma').every(word=>/^\S+\s*$/.test(word)))
})

test('short replies keep a steady pace and long ones speed up, so nothing takes longer than the cap',()=>{
  assert.deepEqual([revealPace.perSecond,revealPace.capMs],[600,3200])
  assert.equal(revealRate(200),600)
  assert.equal(revealRate(1920),600)
  assert.equal(revealRate(6400),2000)
  for(const length of [40,400,1900,4000,12000,60000]){
    const text=prose(Math.ceil(length/6))
    const p=page()
    let shown=0,done=false
    p.pen.add(sizes(text),(count=0,finished=false)=>{shown=count;done=finished})
    const ms=p.run()
    assert.ok(done && shown===sizes(text).length,'all of '+length+' characters are written')
    assert.ok(ms<=revealPace.capMs+64,length+' characters took '+ms+' ms')
    // Roughly the stated pace for anything short enough: not instant.
    if(text.length<=1900) assert.ok(Math.abs(ms-text.length/600*1000)<=64,length+' characters took '+ms+' ms')
    assert.equal(p.frames.length,0,'no frame is left scheduled once the text is written')
    assert.equal(p.pen.busy(),false)
  }
})

test('text only ever grows, one or two words a frame',()=>{
  const p=page()
  const seen:number[]=[]
  p.pen.add(sizes(prose(120)),(count=0)=>seen.push(count))
  p.run()
  assert.equal(seen[0],0,'It starts empty, so the layout never shows the whole text and then hides it')
  assert.ok(seen.every((count,i)=>!i || count>seen[i-1]),'Each draw adds words')
  assert.ok(seen.every((count,i)=>!i || count-seen[i-1]<=3),'Small steps')
  assert.equal(seen.at(-1),120)
})

test('replies that arrive together are written one after the other within the same cap',()=>{
  const p=page()
  const order:string[]=[]
  let first=0,second=0
  p.pen.add(sizes(prose(700)),(count=0,done=false)=>{first=count;if(done) order.push('first')})
  p.pen.add(sizes(prose(700)),(count=0,done=false)=>{second=count;if(done) order.push('second')})
  p.tick();p.tick();p.tick()
  assert.ok(first>0 && second===0,'The second waits until the first is written')
  const ms=p.run()
  assert.deepEqual(order,['first','second'])
  assert.ok(ms<=revealPace.capMs+64,'Both took '+ms+' ms')
  // One that joins later never slows down the one being written.
  const q=page()
  let done=0
  q.pen.add(sizes(prose(1200)),(_=0,finished=false)=>{if(finished) done++})
  for(let i=0;i<100;i++) q.tick()
  q.pen.add(sizes('A short one.'),(_=0,finished=false)=>{if(finished) done++})
  assert.ok(q.run()<=revealPace.capMs-1600+64)
  assert.equal(done,2)
})

test('a press or any new input finishes everything at once',()=>{
  const p=page()
  const state={a:0,b:0,doneA:false,doneB:false}
  p.pen.add(sizes(prose(300)),(count=0,done=false)=>{state.a=count;state.doneA=done})
  p.pen.add(sizes(prose(50)),(count=0,done=false)=>{state.b=count;state.doneB=done})
  p.tick()
  assert.ok(state.a<300 && !state.doneA)
  p.pen.finish()
  assert.deepEqual(state,{a:300,b:50,doneA:true,doneB:true})
  assert.equal(p.pen.busy(),false)
  // The frame that was already scheduled does nothing more.
  p.run()
  assert.deepEqual(state,{a:300,b:50,doneA:true,doneB:true})
  // The message itself, any key, typing or pasting, and the page going out of view all finish it.
  const reveal=source('reveal.ts')
  assert.match(reveal,/message\.addEventListener\('pointerdown', press, true\)/)
  for(const event of ["'keydown', finish, true","'input', finish, true","'visibilitychange', finish"]) assert.ok(reveal.includes('document.addEventListener('+event+')'),event)
  // A new message from the host finishes it too, on the desktop and on the phone.
  assert.match(source('panel.ts'),/if\(m\.by==='you'\) pen\.finish\(\)/)
  assert.match(source('mobile.html'),/if\(m\.role==='host'\) pen\.finish\(\)/)
})

test('reduced motion and a hidden page show a reply whole, at once',()=>{
  const p=page(true)
  const draws:[number,boolean][]=[]
  p.pen.add(sizes(prose(400)),(count=0,done=false)=>draws.push([count,done]))
  assert.deepEqual(draws,[[400,true]],'One draw, no steps')
  assert.equal(p.frames.length,0,'Nothing is scheduled')
  // Turning it on while a reply is being written finishes that reply on the next frame.
  const q=page()
  let last:[number,boolean]=[0,false]
  q.pen.add(sizes(prose(400)),(count=0,done=false)=>{last=[count,done]})
  q.tick()
  q.state.still=true
  q.tick()
  assert.deepEqual(last,[400,true])
  const reveal=source('reveal.ts')
  assert.match(reveal,/matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches \|\| document\.hidden/)
  assert.match(reveal,/if \(pen\.still\(\) \|\| !body\.getClientRects\(\)\.length\) return/,'A body that is not on screen is left as it is')
  // The fade and the breathing mark stop as well.
  assert.match(source('brand.css'),/@media\(prefers-reduced-motion:reduce\) \{[^}]*\}\s*\.ink:not\(\.unwritten\),:is\(\.writer,#writingNow\) svg \{ animation:none \}/)
})

test('a restore, a reload, saved history and what was already seen are never written in again',()=>{
  assert.deepEqual(arrivals(0,6,true),[],'A first draw shows everything whole, even in a running meeting')
  assert.deepEqual(arrivals(4,6,false),[],'A meeting this page is not running')
  assert.deepEqual(arrivals(6,6,true),[],'Nothing new')
  assert.deepEqual(arrivals(6,4,true),[],'A shorter list')
  assert.deepEqual(arrivals(4,6,true),[4,5],'Only what arrived just now')
  const panel=source('panel.ts')
  // Desktop: only refresh() passes live, and only while this panel runs the meeting. Every other draw is whole.
  assert.match(panel,/const fresh=arrivals\(log\.childElementCount,room\.messages\.length,live && !!active\)/)
  assert.equal(panel.match(/appendMessages\(true\)/g)?.length,1)
  assert.match(panel,/if \(log\.childElementCount !== room\.messages\.length\) \{\s*appendMessages\(true\)/)
  assert.ok((panel.match(/appendMessages\(\)/g)?.length ?? 0)>=3,'Opening, history and a failed start redraw without writing in')
  assert.match(panel,/else if\(fresh\.includes\(i\) && !m\.error\) typeIn\(/,'Errors are shown whole')
  // Changing Focus Mode redraws every message. None is written in.
  assert.match(panel,/function changeFocus\(mode:FocusMode\) \{\s*pen\.finish\(\)/)
  // Phone: the first update of a page, of a reconnect and of another meeting is whole. A redrawn card is too.
  const phone=source('mobile.html')
  assert.match(phone,/const fresh=arrivals\(written\.meeting===meeting\?written\.count:0,data\.messages\.length,true\)/)
  assert.match(phone,/written=\{meeting:undefined,count:0\}\s*pen\.finish\(\)\s*reconnect=response\.headers/)
  assert.match(phone,/written=\{meeting,count:data\.messages\.length\}/)
  assert.match(phone,/else if\(fresh\.includes\(i\) && m\.label!=='Unavailable'\) cards\.push\(card\)/)
})

test('markup is drawn first and only then written in, and a screen reader gets the whole reply once',()=>{
  const reveal=source('reveal.ts')
  // The body handed over is the rendered paragraph. Only its text nodes are cut into words.
  assert.match(reveal,/document\.createTreeWalker\(body, NodeFilter\.SHOW_TEXT\)/)
  assert.match(source('panel.ts'),/typeIn\(article\.querySelector\('p'\)!,pen,\{scroller:feed,slack:80\}\)/)
  assert.match(source('mobile.html'),/typeIn\(card\.querySelector\('p'\),pen,\{scroller:chat,slack:64\}\)/)
  // Words keep their place in the document, without size, so the text is complete from the start.
  assert.match(source('brand.css'),/\.unwritten,\.unwritten \* \{ font-size:0 !important; white-space:nowrap !important \}/)
  assert.ok(!/display:none|visibility:hidden/.test(source('brand.css').split('The typed-in reveal')[1]),'Unwritten words are not hidden from a screen reader')
  // The steps are not announced, and the body is left exactly as it was drawn.
  assert.match(reveal,/body\.setAttribute\('aria-live', 'off'\)/)
  assert.match(reveal,/span\.replaceWith\(span\.textContent \?\? ''\)\s*body\.normalize\(\)\s*body\.classList\.remove\('typing'\)\s*body\.removeAttribute\('aria-live'\)/)
  // The view follows only a reader who is at the bottom.
  assert.match(reveal,/const follow = scroller\.scrollHeight - scroller\.clientHeight - scroller\.scrollTop < slack/)
  assert.match(reveal,/if \(follow\) scroller\.scrollTop = scroller\.scrollHeight/)
  // The lines that say who is writing are for the eye. The status line already says it to a screen reader.
  assert.match(source('panel.html'),/<div id="writing" aria-hidden="true"><\/div>/)
  assert.match(source('mobile.html'),/<p id="writingNow" aria-hidden="true" hidden>/)
})

test('nothing waits for the writing: no timer, no promise, and requests, counters and Stop are untouched',()=>{
  const reveal=source('reveal.ts')
  assert.ok(!/setTimeout|setInterval|await |async |Promise|\.then\(/.test(reveal),'The reveal holds no timer and no promise')
  // A pen with nothing to write schedules nothing, and one that is busy uses a single frame at a time.
  const p=page()
  assert.equal(p.frames.length,0)
  p.pen.add(sizes(prose(30)),()=>{})
  p.pen.add(sizes(prose(30)),()=>{})
  assert.equal(p.frames.length,1)
  p.run()
  assert.equal(p.frames.length,0)
  // The panel never waits for the pen, and what the pen draws never reaches a request.
  const panel=source('panel.ts')
  assert.ok(!/await\s+(?:typeIn|pen\.)/.test(panel))
  assert.equal(panel.match(/typeIn\(/g)?.length,1)
  // Who is writing is kept beside the request, not inside it: the same request, the same answer.
  assert.match(panel,/const written=nowWriting\(now\.agent,[^\n]*\n\s*return measured\([^\n]*\n\s*\(\)=>orca\.plugin\.request\('room\.reply', now, \{ signal, timeoutMs: 115000 \}\)\)\.finally\(written\)/)
  assert.match(panel,/const rows=active\?\[\.\.\.writers\.values\(\)\]:\[\]/,'Nobody is shown writing once the meeting has stopped')
})

test('the phone page carries the same reveal as the desktop, as plain script under its own policy',()=>{
  const reveal=source('reveal.ts')
  const inlined=reveal.replace(/^export /gm,'')
  // No type annotations and no imports: it parses as it is.
  assert.doesNotThrow(()=>new Function(inlined))
  assert.ok(!/^import /m.test(reveal) && !inlined.includes('</script'))
  assert.match(source('mobile.ts'),/\.replace\('__REVEAL_JS__',\(\)=>readFileSync\(new URL\('\.\/reveal\.ts',import\.meta\.url\),'utf8'\)\.replace\(\/\^export \/gm,''\)\)/)
  assert.equal(source('mobile.html').match(/__REVEAL_JS__/g)?.length,1)
  // Its names do not collide with the page's own.
  const page=source('mobile.html')
  for(const name of ['revealPace','revealRate','wordChunks','arrivals','typer','typeIn','finishOnInput'])
    assert.ok(!new RegExp('(?:function|const|let|var) '+name+'\\b').test(page),name)
})
