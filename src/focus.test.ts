import { assert, test } from 'orca/testing'
import { focusCommand, defaultFocus, focusLayout } from './focus.ts'
import { discuss, makePrompt, restore } from './meeting.ts'
import { ids, type Agent, type ChairRequest, type Turn } from './protocol.ts'

test('all providers get one block for each answer and one for the gaps in focused reviews',()=>{
  const peer={by:'codex' as const,phase:'opening' as const,text:'Choose Monday.'}
  for(const id of ids){
    for(const mode of ['all','off','chair',undefined] as const){
      const prompt=makePrompt(id,[{by:'you',text:'When?'},peer],false,false,[id],'chat',undefined,false,{},'challenge',undefined,mode)
      const on=mode===undefined || mode==='all'
      assert.equal(prompt.includes('short blocks separated by blank lines, one for each answer and one for the gaps'),on)
      assert.equal(prompt.includes('clear paragraphs'),!on)
    }
  }
})

test('dense replies get a readable layout without editing quotes, code or host messages',()=>{
  const points=['Codex, I disagree with the proposed venue.','Dr. Lee measured 8.5 m at https://example.org/test.html and found that the two tables will not fit through the door.','I would change my mind if the tables fold.']
  const text=points.join(' ')
  const m={by:'antigravity' as const,text}
  const layout={lead:points[0].length,text:points.join('\n\n')}
  assert.deepEqual(focusLayout(m),layout)
  assert.deepEqual(focusLayout({...m,by:'chair'},'chair'),layout)
  assert.deepEqual(focusLayout({...m,summary:true},'chair'),layout)
  assert.deepEqual(focusLayout(m,'chair'),{text})
  assert.deepEqual(focusLayout(m,'off'),{text})
  assert.deepEqual(focusLayout({...m,by:'you'}),{text})
  for(const value of ['> '+text,'1. '+text,points.join('\n'),'**Point** '+text,'Short. Answer.',JSON.stringify({text})]){
    assert.deepEqual(focusLayout({...m,text:value}),{text:value})
  }
  assert.equal(m.text,text)
})

const people:Agent[]=['codex','claude']
const chair={name:'Atlas',id:'chair',agent:'codex'}
const signal=new AbortController().signal

test('every supported advisor receives the default guidance in a legacy meeting and on retry',async()=>{
  for(const agent of ids){
    const room=restore({people:[agent],messages:[{by:'you',text:'Choose a venue.'}]},[agent])
    const turns:Turn[]=[]
    for(const retry of [undefined,agent]){
      await discuss(room,{people:[agent],full:true,summary:false,retry},signal,
        async turn=>{turns.push(turn);return retry?{text:'[[resolved]] Library.'}:{error:'Try again'}},()=>{})
    }
    assert.equal(turns.length,2)
    for(const turn of turns){
      assert.equal(turn.agent,agent)
      assert.match(turn.prompt,/^Focus Mode\. Keep your own voice/m)
      assert.match(turn.prompt,/under two minutes/)
    }
  }
})

test('only standalone Focus Mode commands switch the meeting style',()=>{
  assert.equal(focusCommand('  Normal mode '),'off')
  assert.equal(focusCommand('stop adhd mode'),'off')
  assert.equal(defaultFocus,'all')
  assert.equal(focusCommand('Focus Mode'),'all')
  assert.equal(focusCommand('$i-have-adhd'),defaultFocus)
  assert.equal(focusCommand('focus mode all'),'all')
  assert.equal(focusCommand('Should we build focus mode?'),undefined)
  assert.equal(focusCommand('@Atlas normal mode'),undefined)
  assert.equal(restore({focus:'arbitrary text'},people).focus,undefined)
})

test('focus follows the meeting through openings, challenges, summaries and open chat',async()=>{
  for(const focus of [undefined,'off','all','chair'] as const){
    for(const kind of ['debate','summary','chat']){
      const room=restore({focus,people,autoChair:true,chairId:chair.id,web:false,
        messages:[{by:'you',text:'Park or library?'}]},people)
      assert.equal(restore(room,people).focus,focus)
      const turns:Turn[]=[]
      const reviews:ChairRequest[]=[]
      await discuss(room,{people,summary:kind==='summary',debate:kind==='debate',chair},signal,
        async turn=>{turns.push(turn); return {text:'Library'}},()=>{},
        async request=>{reviews.push(request);return {name:'Atlas',text:'[[settled]] Use the library.'}})
      assert.equal(turns.length,kind==='summary'?1:kind==='debate'?4:2)
      for(const turn of turns){
        const enabled=focus!=='off' && (kind==='summary' || focus!=='chair')
        assert.equal(turn.prompt.includes('Focus Mode'),enabled)
        assert.equal(turn.prompt.includes('under two minutes'),enabled)
        assert.equal(turn.access,'chat')
      }
      if(kind!=='summary'){
        assert.equal(reviews.length,1)
        assert.equal(reviews[0].focus,focus)
        assert.ok(!reviews[0].discussion.includes('Focus Mode'))
      }
    }
  }
})
