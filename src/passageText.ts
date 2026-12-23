import {decodeHTML} from './vendorEntities.ts'

// Match typography, never part of a sentence. Keep the actual page slice,
// including its own punctuation. “$5per month” and “$5 per month” are the same
// words, because a page can part them by styling alone. Do not normalize decimal or minus signs away.
const segmenter=new Intl.Segmenter('en',{granularity:'sentence'})
export const sentences=(s:string)=>Array.from(segmenter.segment(s),v=>v.segment.trim()).filter(Boolean)
export const normalized=(s:string)=>s.normalize('NFC').replace(/[“”„]/g,'"').replace(/[‘’]/g,"'")
  .replace(/\s*[\u2010-\u2015-]\s*/g,'-').replace(/([\d%])(?=\p{L}{3})/gu,'$1 ').replace(/\s+/gu,' ').trim().replace(/[.!。！]$/u,'').toLowerCase()
export const advisorText=(s:string)=>normalized(decodeHTML(s))
export function matchSentence(text:string,quote:string){
  const key=advisorText(quote)
  if(!key || !normalized(text).includes(key))return
  const parts=sentences(text)
  for(let i=0;i<parts.length;i++){
    let line=''
    for(let j=i;j<parts.length;j++){
      line+=(line?' ':'')+parts[j]
      const value=normalized(line)
      if(value.length>key.length)break
      // The same sentence printed twice is still the same sentence.
      if(key===value)return line
    }
  }
  let found:string|undefined
  // A distinctive fragment can locate one sentence. Never use the
  // fragment itself as evidence or cross a sentence boundary.
  if(key.length<16 || key.split(/\s+/).length<4)return
  for(const part of parts){
    const value=normalized(part),at=value.indexOf(key)
    if(at<0 || /[\p{L}\d]/u.test(value[at-1]??'') || /[\p{L}\d]/u.test(value[at+key.length]??''))continue
    if(found && normalized(found)!==value)return null
    found??=part
  }
  return found
}

// What code can check reliably: figures, their units, dates and an outright
// negation. Everything else about meaning belongs to the independent reviewer.
const small='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
const tens='twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')
const scales:Record<string,number>={hundred:100,thousand:1e3,million:1e6,billion:1e9,trillion:1e12}
const spelled=new Map<string,number>([...small.map((w,i):[string,number]=>[w,i]),...tens.map((w,i):[string,number]=>[w,(i+2)*10])])
const glyph:Record<string,string>={'½':'1/2','¼':'1/4','¾':'3/4','⅓':'1/3','⅔':'2/3','⅛':'1/8'}
const figures=(s:string)=>decodeHTML(s).replace(/(\d?)([½¼¾⅓⅔⅛])/g,(_:string,d:string,g:string)=>d?d+'-'+glyph[g]:glyph[g]).replace(/[‐-―−]/g,'-').replace(/(?<=\d)[,\u00a0\u202f ](?=\d{3}(?!\d))/g,'')
type Figure={text:string;values:number[];index:number;end:number}
function read(input:string):Figure[]{
  const s=figures(input).toLowerCase(),out:Figure[]=[]
  for(const m of s.matchAll(/(\d+)-(\d)\/(\d{1,2})(?!\d)|(?<![\d/])(\d)\/(\d{1,2})(?![\d/])|\d+(?:\.\d+)?/g)){
    const end=m.index+m[0].length
    const whole=m[1]?Number(m[1])+Number(m[2])/Number(m[3]):m[4]?Number(m[4])/Number(m[5]):Number(m[0])
    const next=/^[\s-]*(hundred|thousand|million|billion|trillion|basis points?|bps?)\b/.exec(s.slice(end))?.[1]
    const values=[whole]
    if(next && scales[next])values.push(whole*scales[next])
    else if(next)values.push(whole/100)
    if(m[1])values.push(Number(m[1]))
    out.push({text:m[0],values,index:m.index,end})
  }
  for(const m of s.matchAll(new RegExp('\\b(?:('+tens.join('|')+')[- ])?('+[...spelled.keys()].join('|')+')\\b(?:[\\s-]+(hundred|thousand|million|billion|trillion)\\b)?','g'))){
    const n=(spelled.get(m[2])??0)+(m[1]?spelled.get(m[1])!:0)
    out.push({text:m[0],values:m[3]?[n*scales[m[3]],n]:[n],index:m.index,end:m.index+m[0].length})
  }
  return out
}
const close=(a:number,b:number)=>Math.abs(a-b)<1e-9*Math.max(1,Math.abs(a))
// Figures in a text that none of the sources print. "One" is often a pronoun
// and never decides on its own. Exact commands are compared as written.
export function missingNumbers(text:string,...sources:string[]){
  const known=sources.flatMap(s=>read(s).flatMap(f=>f.values))
  const extra=sources.join(' ')
  if(/\bhal(?:f|ves)\b/i.test(extra))known.push(.5,50)
  if(/\bquarters?\b/i.test(extra))known.push(.25,25)
  return read(text).filter(f=>f.text!=='one' && !f.values.some(v=>known.some(k=>close(v,k)))).map(f=>f.text)
}
// Ordinary counting words such as "two pages" are not figures to look up,
// unless they carry a unit. Their meaning is the reviewer's to judge.
export const withoutCounts=(text:string)=>text.replace(/\b(?:two|three|four|five|six|seven|eight|nine)\b/gi,(word:string,at:number)=>unit.test(text.slice(at+word.length,at+word.length+24))?word:'')
const month=/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/gi
const unit=/^\s*(?:\w+\s+)??(?:(?:per|a|an|each|every|\/)\s*)?-?\s*(day|week|month|year|hour|minute|second|kg|mg|ml|oz|km|cm|mm|gb|mb|kb|tb|percent|%|°c|°f)s?(?![\p{L}])/iu
const negative=/\b(?:no|not|never|neither|nor|none|cannot|\p{L}+n't)\b/iu
// Name a clear disagreement for the reviewer to resolve. Never a verdict.
export function mismatch(claim:string,passage:string){
  const out:string[]=[]
  const plain=(s:string)=>figures(s).replace(/[‘’]/g,"'").toLowerCase()
  const c=plain(claim),p=plain(passage)
  const from=read(claim),against=read(passage)
  const around=(s:string,f:Figure)=>({unit:unit.exec(s.slice(f.end,f.end+24))?.[1]?.replace('percent','%'),money:/([$€£])\s*$/.exec(s.slice(0,f.index))?.[1]})
  for(const f of from){
    const same=against.filter(o=>o.values.some(v=>f.values.some(x=>close(x,v)))).map(o=>around(p,o)),mine=around(c,f)
    if(!same.length)continue
    if(mine.unit && same.every(o=>o.unit && o.unit!==mine.unit))out.push('The claim gives '+f.text+' as '+mine.unit+'. The passage gives it as '+same[0].unit+'.')
    if(mine.money && same.every(o=>o.money && o.money!==mine.money))out.push('The claim gives '+f.text+' in '+mine.money+'. The passage uses '+same[0].money+'.')
  }
  const key=(s:string)=>[...new Set([...s.matchAll(month)].map(m=>m[0].slice(0,3).toLowerCase()))]
  const said=key(claim),printed=key(passage),other=said.filter(d=>!printed.includes(d))
  if(other.length && printed.length)out.push('The claim names a month or weekday that the passage does not.')
  if(negative.test(c)!==negative.test(p))out.push('One of them contains a negation and the other does not.')
  return out
}

// A figure together with what it measures. Units have one name per spelling.
const measures:[string,string][]=[['day','days?|daily'],['week','weeks?|weekly'],['month','months?|monthly'],['year','years?|yearly|annual(?:ly)?'],['hour','hours?|hourly|hrs?'],
  ['minute','minutes?|mins?'],['second','seconds?|secs?'],['kg','kg|kilograms?|kilos?'],['mg','mg|milligrams?'],['g','g|grams?'],['ml','ml|millilit(?:er|re)s?'],['oz','oz|ounces?'],
  ['km','km|kilomet(?:er|re)s?'],['cm','cm|centimet(?:er|re)s?'],['mm','mm|millimet(?:er|re)s?'],['mile','miles?'],['foot','feet|foot|ft'],['gb','gb|gigabytes?'],['mb','mb|megabytes?'],
  ['kb','kb|kilobytes?'],['tb','tb|terabytes?'],['%','%|per ?cent(?:age points?)?'],['°c','°c'],['°f','°f']]
const anyUnit=measures.map(([,r])=>r).join('|'),after=new RegExp('^\\s*(?:\\w+\\s+)??(?:(?:per|a|an|each|every|/)\\s*)?-?\\s*('+anyUnit+')(?!\\p{L})','iu')
const unitName=(s:string)=>measures.find(([,r])=>new RegExp('^(?:'+r+')$','iu').test(s))?.[0]
const unitsIn=(s:string)=>new Set(Array.from(s.matchAll(new RegExp('(?<!\\p{L})(?:'+anyUnit+')(?!\\p{L})','giu')),m=>unitName(m[0])))
const currency=(s:string)=>/^\s*(?:\$|us ?dollars?|dollars?|usd)/i.test(s)?'$':/^\s*(?:€|euros?\b|eur\b)/i.test(s)?'€':/^\s*(?:£|gbp\b)/i.test(s)?'£':undefined
type Measure=Figure & {unit?:string;money?:string}
function measured(text:string):Measure[]{
  const s=figures(text).toLowerCase()
  const all:Measure[]=read(text).sort((a,b)=>a.index-b.index).map(f=>({...f,unit:unitName(after.exec(s.slice(f.end,f.end+32))?.[1]??''),
    money:currency(/[$€£]\s*$/.exec(s.slice(0,f.index))?.[0]??'')??currency(s.slice(f.end,f.end+12))}))
  // Both ends of "$10 to 15" and "3 to 4 days" measure the same thing.
  for(const [i,f] of all.entries()){
    const next=all[i+1]
    if(!next || !/^\s*(?:-|to|or|and)\s*[$€£]?\s*$/.test(s.slice(f.end,next.index)))continue
    next.money??=f.money
    f.money??=next.money
    f.unit??=next.unit
  }
  return all
}
const monthsIn=(s:string)=>{
  const names=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec']
  return new Set([...Array.from(s.matchAll(month),m=>m[0].slice(0,3).toLowerCase()),...Array.from(s.matchAll(/\b\d{4}-(\d\d)-\d\d\b/g),m=>names[Number(m[1])-1])])
}
const equal=(a:Figure,b:Figure)=>a.values.some(v=>b.values.some(k=>close(v,k)))
const measuresAs=(f:Measure,sources:Measure[],known:ReturnType<typeof unitsIn>)=>{
  const same=sources.filter(o=>equal(f,o))
  return (!f.unit || same.some(o=>o.unit===f.unit) || same.some(o=>!o.unit) && known.has(f.unit)) && (!f.money || same.some(o=>o.money===f.money))
}
// Every figure, unit, currency, month and weekday of a Checked line has to be
// printed in that fact's own sentence or its heading. Nothing else counts,
// least of all the question. Returns what is not.
export function unprinted(text:string,passage:string,heading:string){
  const own=[...measured(passage),...measured(heading)],known=unitsIn(passage+' '+heading),absent=missingNumbers(text,passage,heading)
  // A price table prints its currency in the column heading.
  const column=/[$€£]/.exec(heading)?.[0]
  if(column && !/[$€£]/.test(passage))for(const f of own)if(!f.unit)f.money??=column
  const dates=monthsIn(passage+' '+heading)
  return [...new Set([...absent,...measured(text).filter(f=>!absent.includes(f.text) && (f.text==='one'?!!f.money || f.unit==='%':true) && own.some(o=>equal(f,o)) && !measuresAs(f,own,known))
    .map(f=>(f.money??'')+f.text+(f.unit?' '+f.unit:'')),
    ...Array.from(text.matchAll(month),m=>m[0]).filter(m=>!dates.has(m.slice(0,3).toLowerCase()))])]
}
// Figures and dates a sentence takes from the question and from no fact. Code cannot tell the reader's own
// situation from an invented finding, so the reviewer is told about each of these and decides.
export function fromQuestion(text:string,question:string,facts:string[]){
  const plain=text.replace(/\x60[^\x60]*\x60/g,''),asked=measured(question),trusted=facts.flatMap(measured),known=unitsIn(facts.join(' '))
  const own=measured(plain).filter(f=>f.text!=='one' && asked.some(o=>equal(f,o)) && !(trusted.some(o=>equal(f,o)) && measuresAs(f,trusted,known)))
  const dates=monthsIn(facts.join(' ')),named=monthsIn(question)
  const borrowed=Array.from(plain.matchAll(month),m=>m[0]).filter(m=>{const key=m.slice(0,3).toLowerCase();return named.has(key) && !dates.has(key)})
  return [...new Set([...own.map(f=>f.text),...borrowed])]
}

// An operation may use only quantities actually printed by the source or
// the host. A question's number is never itself promoted to a source fact.
export type Calculation={left:string;right:string;op:'+'|'-'|'*'|'/'|'compare'}
export function calculate(raw:Calculation|undefined,question:string,facts:string){
  if(!raw || typeof raw.left!=='string'||typeof raw.right!=='string')return
  const {left,right,op}=raw
  const parse=(v:string)=>/^([$€£]?)(\d{1,8})(?:\.(\d\d?))?(?: ([a-z]+))?$/i.exec(v)
  const a=parse(left),b=parse(right)
  if(!a||!b || a[1]!==b[1] || a[4]!==b[4])return
  const has=(s:string,v:string)=>new RegExp('(?<![\\p{L}\\d.,€£$-])'+v.replace(/[.$]/g,'\\$&')+'(?![\\p{L}\\d%]|[.,]\\d)','iu').test(s)
  if(!has(facts,right) || !(has(facts,left)||op==='compare' && has(question,left)))return
  const cents=(m:RegExpExecArray)=>Number(m[2])*100+Number((m[3]??'').padEnd(2,'0'))
  const x=cents(a),y=cents(b)
  if(op==='compare')return left+(x>y?' > ':x===y?' = ':' < ')+right
  if((op==='*'||op==='/') && (a[1]||a[4]))return
  const n=op==='+'?x+y:op==='-'?x-y:op==='*'?x*y/100:op==='/'?x*100/y:NaN
  if(!Number.isSafeInteger(n))return
  return left+' '+op+' '+right+' = '+a[1]+String(n/100)+(a[4]?' '+a[4]:'')
}
