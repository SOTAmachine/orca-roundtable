// The phone page, tapped the way Orca's phone app taps it. The app shows a picture of the desktop's tab and sends
// each tap as a point and a radius. Orca looks for a control around that point, then focuses and clicks it by script.
// Typing goes to the focused field. All content is invented.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const {openViewer}=require('../src/mobile.ts')
const {phoneOptions}=require('../src/phone.ts')
const {restore}=require('../src/meeting.ts')

/* orcaTap is copied from Orca v1.4.319, src/main/browser/cdp/input/cdp-pointer-targets.ts (mobileTouchClickExpression).

MIT License

Copyright (c) 2026 Lovecast Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
const orcaTap=({inputX,inputY,radius})=>{
    const allowDomActivation = true;
    const selector = [
      'a[href]',
      'button',
      'input',
      'textarea',
      'select',
      'summary',
      'label',
      '[role="button"]',
      '[role="link"]',
      '[role="menuitem"]',
      '[role="tab"]',
      '[role="checkbox"]',
      '[role="radio"]',
      '[role="switch"]',
      '[onclick]',
      '[tabindex]:not([tabindex="-1"])'
    ].join(',');
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const isUsable = (el) => {
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' &&
        style.visibility !== 'hidden' && style.pointerEvents !== 'none';
    };
    const dispatchClick = (target, clickX, clickY) => {
      try {
        if (typeof target.focus === 'function') {
          target.focus({ preventScroll: true });
        }
      } catch {
        try { target.focus(); } catch {}
      }
      if (typeof target.click === 'function') {
        target.click();
        return true;
      }
      const init = {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: window,
        clientX: clickX,
        clientY: clickY,
        screenX: clickX,
        screenY: clickY,
        button: 0,
        buttons: 1
      };
      try {
        if (typeof PointerEvent === 'function') {
          target.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerType: 'touch', pointerId: 1 }));
          target.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0, pointerType: 'touch', pointerId: 1 }));
        }
      } catch {}
      target.dispatchEvent(new MouseEvent('mousedown', init));
      target.dispatchEvent(new MouseEvent('mouseup', { ...init, buttons: 0 }));
      target.dispatchEvent(new MouseEvent('click', { ...init, buttons: 0 }));
      return true;
    };
    const clickableFor = (el) => {
      for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
        if (node.matches(selector)) return node;
        if (window.getComputedStyle(node).cursor === 'pointer') return node;
      }
      return null;
    };
    const offsets = [[0, 0]];
    for (const distance of [radius * 0.45, radius, radius * 1.35]) {
      for (const angle of [0, Math.PI / 4, Math.PI / 2, Math.PI * 3 / 4, Math.PI,
        Math.PI * 5 / 4, Math.PI * 3 / 2, Math.PI * 7 / 4]) {
        offsets.push([Math.cos(angle) * distance, Math.sin(angle) * distance]);
      }
    }
    let best = null;
    for (const [dx, dy] of offsets) {
      const px = inputX + dx;
      const py = inputY + dy;
      if (px < 0 || py < 0 || px > window.innerWidth || py > window.innerHeight) continue;
      // Only the topmost hit counts, so a control covered by an overlay never steals the tap.
      const hit = document.elementFromPoint(px, py);
      const target = hit && clickableFor(hit);
      if (!target || !isUsable(target)) continue;
      const rect = target.getBoundingClientRect();
      const clickX = clamp(inputX, rect.left + 1, rect.right - 1);
      const clickY = clamp(inputY, rect.top + 1, rect.bottom - 1);
      const score = Math.hypot(clickX - inputX, clickY - inputY) + Math.hypot(dx, dy) * 0.25;
      if (!best || score < best.score) best = { score, x: clickX, y: clickY, target };
      // Exact direct hit at [0, 0] has score 0 and cannot be beaten by any ring offset.
      if (score === 0) break;
    }
    if (best && allowDomActivation && dispatchClick(best.target, best.x, best.y)) {
      return { x: best.x, y: best.y, adjusted: true, handled: true };
    }
    if (best) {
      return { x: best.x, y: best.y, adjusted: true, handled: false };
    }
    return { x: inputX, y: inputY, adjusted: false, handled: false };
}

const people=['codex','claude']
const ask={by:'you',text:'Which day suits the book swap?',at:1}
const chair={by:'chair',chairName:'Atlas',at:3,outcome:'decided',summary:true,text:'Recommendation — Choose Saturday.\nNext action — Reserve the room.'}
const room=restore({people,notes:'Bring boxes.',messages:[ask,{by:'codex',text:'Saturday suits families.',phase:'opening',at:2},chair]},people)
const options=phoneOptions(restore({people,messages:[]},people),{states:{codex:'ready',claude:'ready',gemini:'ready'},synced:true,deepSeekInOrca:false},'Atlas')
const hint='No keyboard? Tap the keyboard icon in Orca’s bottom bar.'

module.exports=async function(){
  const browser=await chromium.launch({headless:true,executablePath:process.env.ROUNDTABLE_CHROMIUM||undefined})
  const page=await browser.newPage({viewport:{width:390,height:640},isMobile:true,hasTouch:true,colorScheme:'dark'})
  const errors=[],sent=[],started=[]
  page.setDefaultTimeout(6000)
  page.on('pageerror',e=>errors.push(e.message))
  // Orca's radius for the Mobile view at 390 points wide is 14. off taps that far below the control instead of on it.
  const tap=async(selector,off=0)=>{
    await page.waitForSelector(selector)
    const [inputX,inputY]=await page.$eval(selector,(e,off)=>{
      e.scrollIntoView({block:'center'})
      const r=e.getBoundingClientRect()
      return [r.left+r.width/2,off?r.bottom+off:r.top+r.height/2]
    },off)
    await page.evaluate(orcaTap,{inputX,inputY,radius:14})
    await page.waitForTimeout(60)
  }
  // Lets the check cut the page off from the desktop.
  await page.addInitScript(()=>{
    const real=window.fetch
    window.cut=new AbortController()
    window.fetch=(url,options)=>real(url,{...options,signal:AbortSignal.any([options.signal,window.cut.signal])})
  })
  const pressed=()=>page.$eval('nav [aria-pressed=true]',e=>e.textContent.trim())
  const hints=()=>page.evaluate(text=>[...document.querySelectorAll('small,p')].filter(e=>e.textContent===text && e.checkVisibility()).map(e=>e.parentElement.id||e.parentElement.className),hint)
  const part={chair:'Atlas',people,activity:'idle',async control(){return true},async send(text){sent.push(text);return true}}
  const lobby=()=>({options,ready(){},joined(){},left(){},async restorePage(){},async models(){return {source:'orca',models:[{id:'one',label:'Model one'}]}},
    async start(input){started.push(input);return {room,participation:part}}})
  const views=[]
  const open=async(...args)=>{const view=await openViewer(...args);views.push(view);await page.goto(view.url);return view}
  try{
    // New meeting. A dropdown cannot open from a scripted click, so each tap moves it on.
    await open(undefined,()=>{},undefined,undefined,lobby())
    await tap('#opening')
    assert.deepEqual(await hints(),['question'])
    await page.keyboard.insertText('Which day suits the book swap?')
    for(const id of ['format','tools','focusMode']){
      const values=await page.$$eval('#'+id+' option',list=>list.map(o=>o.value)),before=await page.inputValue('#'+id)
      const seen=[]
      for(const _ of values){await tap('#'+id);seen.push(await page.inputValue('#'+id))}
      assert.deepEqual([...seen].sort(),[...values].sort(),id)
      assert.equal(seen.at(-1),before,id)
    }
    await tap('#format')
    // The limits under the form follow the new choice.
    assert.doesNotMatch(await page.innerText('#usage'),/min limit/)
    await tap('#seats .seat:nth-child(3) label')
    assert.match(await page.innerText('#usage'),/^3 invited/)
    await tap('#seats .seat:nth-child(1) button')
    await tap('#models button:last-child')
    assert.match(await page.innerText('#seats .seat:nth-child(1) button'),/Model one/)
    await tap('#size');await tap('[data-size=large]');await tap('#size');await tap('[data-size=auto]')
    await tap('#startMeeting')
    await page.waitForSelector('#composer:visible')
    assert.deepEqual(started.map(s=>[s.text,s.format,s.people.length,s.models?.codex]),[['Which day suits the book swap?','debate',3,'one']])

    // Replies on. The same page takes a message.
    assert.deepEqual(await hints(),['composer'])
    await tap('#draft')
    await page.keyboard.insertText('Sunday is taken.')
    await tap('#send')
    assert.deepEqual(sent,['Sunday is taken.'])

    // Read-only. A finger that lands just below a tab still reaches it, from every tab.
    await open(room,()=>{})
    await page.waitForSelector('#briefTalk')
    assert.deepEqual(await hints(),[])
    for(const off of [0,9]) for(const [n,name] of [[2,'Notes'],[3,'Plan'],[1,'Chat']]){
      await tap(`nav button:nth-child(${n})`,off)
      assert.equal(await pressed(),name,name+' '+off)
    }
    await tap('#briefTalk')
    assert.equal(await page.getAttribute('#briefTalk','aria-expanded'),'true')

    // Read-only while the meeting runs: the desktop's status, no early answer and no controls.
    const running=await openViewer(restore({...room,sessionId:'run',length:'adaptive',adaptive:undefined},people),()=>{})
    views.push(running)
    running.setActivity('running')
    await page.goto(running.url)
    await page.waitForSelector('#outcome[data-status=Discussing]')
    assert.match(await page.innerText('#briefBody'),/Discussing…/)
    assert.doesNotMatch(await page.innerText('#briefBody'),/Choose Saturday/)
    assert.equal(await page.isVisible('#actions'),false)
    assert.equal(await page.isVisible('#composer'),false)

    // Connection lost. Nothing that needs the desktop still looks usable.
    const usable=()=>page.$$eval('button',all=>all.filter(e=>e.checkVisibility() && !e.matches(':disabled')).map(e=>e.id||e.textContent))
    for(const args of [[room,()=>{},undefined,part,lobby()],[undefined,()=>{},undefined,undefined,lobby()]]){
      await open(...args)
      await page.waitForSelector(args[0]?'#composer:visible':'#opening:visible')
      await page.evaluate(()=>cut.abort())
      await page.waitForSelector('#retry:visible')
      assert.deepEqual(await usable(),['size','retry'])
    }
    assert.deepEqual(errors,[])
    console.log('Phone taps passed: every control by Orca’s own tap, near misses, typing, read-only while running and a lost connection.')
  }finally{views.forEach(v=>v.stop());await browser.close()}
}
if(require.main===module) module.exports().catch(error=>{console.error(error);process.exitCode=1})
