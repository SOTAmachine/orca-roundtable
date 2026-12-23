// Fictional sites and providers. Run the normal Adaptive controller and
// the saved-topic worker handler without any model, network or disk writes.
import {adaptiveMeeting} from '../src/adaptive.ts'
import {restore} from '../src/meeting.ts'
import {registerResearch} from '../src/researchWorker.ts'
import {documentRead} from '../src/document.ts'
import {citations} from '../src/pageProof.ts'
import type {Agent,Turn} from '../src/protocol.ts'

export const examples=[
  {id:'price',question:'Which is cheaper, Iris or Lark?',
    claims:['Iris costs $12 per month.','Lark costs $18 per month.']},
  {id:'how',question:'How do I enable preview in SkyEdit?',
    claims:['In SkyEdit, select View and then Preview to open the preview pane.']},
  {id:'news',question:'What did the city announce today about the North Bridge?',
    claims:['The North Bridge reopened on December 21, 2026.']},
  {id:'taste',question:'Do you prefer blue or green for the logo?',claims:[]},
  {id:'conflict',question:'How much does Iris cost per month?',claims:['Iris costs $12 per month.','Iris costs $19 per month.']},
  {id:'capital',question:'What is the capital of Australia?',claims:['Canberra is the capital city of Australia.']},
  {id:'migration',question:'Should we migrate from Postgres 14 to 16 this quarter?',claims:['Postgres 14 receives security fixes until November 2026.']},
  {id:'coffee',question:'Is it safe to take ibuprofen with coffee?',claims:['Absorption alone cannot establish whether ibuprofen with coffee is safe.']},
  {id:'hours',question:'When does the Berlin office open on Saturdays?',claims:['The Berlin office opens at 10am on Saturdays.']},
  {id:'error',question:'Why is my build failing with error E42?',claims:['Error E42 means the cache directory is not writable.']},
  {id:'apollo',question:'What year did the Apollo 11 landing happen?',claims:['Apollo 11 landed on the Moon in July 1969.']},
  {id:'return',question:'Can I return a laptop after 30 days?',claims:['Laptops can be returned within 14 days of delivery.']}
]
const headlines:Record<string,string>={
  price:'For the lower price, choose Iris.',how:'Select View, then Preview.',news:'The North Bridge reopened on December 21, 2026.',
  taste:'Blue for the logo.',conflict:'The two pages disagree about the Iris price.',
  capital:'Canberra is the capital of Australia.',migration:'Plan around the November 2026 deadline for Postgres 14 security fixes.',
  coffee:'Absorption alone cannot establish safety.',hours:'The Berlin office opens at 10am on Saturdays.',
  error:'The cache directory is not writable.',apollo:'Apollo 11 landed in 1969.',return:'No, the return limit is 14 days.'
}
// The advisors' fixed final structure, and the card Atlas writes from it.
export const position=(id:string)=>['Recommendation — '+headlines[id],'Reason 1 — It fits the question.','Reason 2 — The advisors agree on it.',
  'Choose differently if — your needs are different.','First step — Decide today.','Sources — None'].join('\n')
export function simulatedDraft(example:typeof examples[number],data:string){
  const calculation=example.id==='return'?{left:'30 days',right:'14 days',op:'compare'}:
    example.id==='price'?{left:'$12',right:'$18',op:'compare'}:undefined
  const {facts}=JSON.parse(data.slice(data.lastIndexOf('\n{')+1)) as {facts:{id:number;text:string}[]}
  return JSON.stringify({answer:headlines[example.id],why:['It fits the question.','The advisors agree on it.'],change:'Choose differently if your needs are different.',
    first:'Decide today.',...(example.id==='conflict'?{split:'Claude would trust the second page.'}:{}),
    ...(example.id==='how'?{full:[[headlines.how,'It works in every window.'],['Close the pane the same way.']]}:{}),
    ...(example.id==='price'?{full:[{label:'How to do it',steps:true,points:[headlines.price,'Open the plan page.','Try it before you commit.']},{label:'Watch out for',steps:false,points:['Both plans cover the basics.']}]}:{}),checked:facts.map(f=>({id:f.id,text:f.text})),cited:[],calculation})
}
// Approve everything a reviewer is asked about.
export const approve=(prompt:string)=>{
  const data=JSON.parse(prompt.split('\n').at(-1)!)
  return {text:JSON.stringify(Array.isArray(data)?data.map(({id}:{id:number})=>({id,verdict:'supports',caveat:false})):data.lines.map(({id}:{id:number})=>({id,ok:true})))}
}
export const context='Details below apply to the current edition available to all visitors on this page.'
export const site=(claim:string)=>'<main><h1>Public information</h1><p>'+context+'</p><p>'+claim+'</p></main>'
export async function scenario(example:typeof examples[number],offline=false){
  const people:Agent[]=['codex','claude']
  const at=Date.now()-10000,chair={id:'atlas',name:'Atlas',agent:'codex'}
  const room=restore({people,sessionId:'test-'+example.id,web:!offline,format:'debate',length:'adaptive',chairId:'atlas',autoChair:true,
    messages:[{by:'you',at,text:example.question,dispatch:{people,debate:true,access:offline?'chat':'web'}}]},people)
  room.factCheck={topic:0,at,reason:offline?'offline':'unsupported'}
  const urls=example.claims.map((_,i)=>'https://'+['primary','second'][i]+'.example.org/'+example.id)
  const handlers:Record<string,Function>={}
  const api={storage:{get:async()=>structuredClone(room)},panels:{handle:(name:string,fn:Function)=>handlers[name]=fn}}
  const calls:Turn[]=[],reads:string[]=[]
  let chairs=0
  registerResearch(api as never,async()=>{throw Error('Unexpected provider')},undefined,async url=>{
    reads.push(url)
    return urls.includes(url)?documentRead(url,site(example.claims[urls.indexOf(url)])):null
  })
  const signal=new AbortController().signal
  const run=await adaptiveMeeting({room,job:{people,debate:true,summary:false,chair},signal,positions:true,research:!offline,
    changed(){},sources:()=>[],lookup:(c,signal)=>handlers['room.passage']({session:room.sessionId,topic:0,at,generation:0,index:citations(room).findIndex(x=>x.url===c.url)},
      {panel:{contributionId:'roundtable'},signal}),
    reply:async(turn,_signal,_done,kind)=>{
      calls.push(turn)
      if(/^Independent (?:passage|answer) review/.test(turn.prompt)){
        return approve(turn.prompt)
      }
      if(kind==='recheck')return {text:'[]',searched:true}
      if(kind==='review')return {text:'[]'}
      if(turn.prompt.includes('Final position round'))return {text:position(example.id)}
      if(!example.claims.length)return {text:'Recommendation — Blue.'}
      if(turn.prompt.includes('Anonymous peer review'))return {text:'I would compare the two sources.'}
      return {text:turn.agent==='codex'?example.claims.map((c,i)=>'Source: '+urls[i]+' | '+c).join('\n'):'I would wait.'}
    },consult:async request=>{
      chairs++
      if(request.passageAnswer)return {name:'Atlas',text:simulatedDraft(example,request.discussion)}
      return {name:'Atlas',text:'[[settled]] Recommendation — Proceed.\nNext action — Proceed.'}
    }})
  return {room,run,calls,reads,chairs}
}
