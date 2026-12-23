// Limit the encoded length without cutting off a JSON escape, closing
// delimiter or the second half of a Unicode character.
export function fitEvidence(text:string, limit:number, encode:(part:string)=>string, suffix='…'){
  const whole=encode(text)
  if(whole.length<=limit) return whole
  let low=0,high=Math.min(text.length,limit)
  while(low<high){
    const middle=Math.ceil((low+high)/2)
    if(encode(text.slice(0,middle)+suffix).length<=limit) low=middle
    else high=middle-1
  }
  if(low && /[\uD800-\uDBFF]/.test(text[low-1])) low--
  return encode(text.slice(0,low)+suffix)
}

type Entry={speaker:string;phase?:string;message:string}
const encoded=(text:string)=>JSON.stringify(text).length-2
const graphemes=new Intl.Segmenter(undefined,{granularity:'grapheme'})

// Keep verbatim excerpts in source order. The middle is a best effort:
// prefer a qualified or contested claim with figures over generic prose.
export function excerpt(text:string,limit:number){
  if(encoded(text)<=limit) return text
  const segments=graphemes.segment(text)
  const objection=/\b(unless|except|risk|disagree|cannot|fallback|caveat|objection|delay|late|warning|hard stop)\b/i
  const qualifier=/\b(but|however|only|instead|if|not|assum\w*|limit)\b/i
  const candidates=[...text.matchAll(/[^\n]+?(?:[.!?](?=\s)|(?=\n|$))/gu)]
    .map(match=>{
      const value=match[0].trim()
      const score=Number(/\d/.test(value))+2*Number(qualifier.test(value))+3*Number(objection.test(value))
      return {value,score,at:match.index!+match[0].indexOf(value)}
    }).filter(c=>c.score && c.value.length).sort((a,b)=>b.score-a.score)
  // Reserve both ends. Include a compact source even when buried in the middle.
  const source=text.match(/https:\/\/[^\s"\\]+/)
  const spans:{start:number;end:number}[]=[]
  let spare=Math.floor(limit/2)
  function keep(start:number,value:string){
    const cost=encoded(value)+1
    const end=start+value.length
    if(cost>spare || spans.some(s=>s.start<end && s.end>start)) return
    if(segments.containing(start)?.index!==start || (end<text.length && segments.containing(end)?.index!==end)) return
    spans.push({start,end})
    spare-=cost
  }
  if(source) keep(source.index!,source[0])
  for(const {at,value} of candidates){
    if(spans.length>=3 || spare<4) break
    if(encoded(value)<spare) keep(at,value)
    else if(value.length>limit/2 && spare>=40){
      // A long unpunctuated paragraph may hide its only caveat mid-line.
      const anchor=(objection.exec(value)??qualifier.exec(value)??/\d/.exec(value))!.index
      const width=Math.min(spare-1,180)
      const start=Math.min(Math.max(0,anchor-Math.floor(width/3)),Math.max(0,value.length-width))
      const from=segments.containing(at+start)!.index
      const to=segments.containing(at+start+width)?.index??text.length
      if(to>from) keep(from,text.slice(from,to))
    }
  }
  // One ellipsis per possible gap. Charge selected text only once, even
  // when a caveat is already at the start or a citation ends the entry.
  let room=limit-1-(Math.floor(limit/2)-spare)
  let left=0,right=text.length
  const head=Math.floor(room*0.55)
  const costOf=(part:Intl.SegmentData)=>spans.some(s=>s.start<=part.index && part.index<s.end) ? 0 : encoded(part.segment)
  while(right>0){
    const part=segments.containing(right-1)!
    const cost=costOf(part)
    if(room-cost<head) break
    right=part.index
    room-=cost
  }
  for(const part of segments){
    const cost=costOf(part)
    if(cost>room) break
    left+=part.segment.length
    room-=cost
  }
  // Avoid showing a partial time or figure as a different number.
  if(left && /\S/.test(text[left])) left-=text.slice(0,left).match(/\s(\S{1,24})$/u)?.[1].length??0
  if(right && /\S/.test(text[right-1])) right+=text.slice(right).match(/^(\S{1,24})\s/u)?.[1].length??0
  let end=left
  const pieces=[text.slice(0,left)]
  spans.push({start:right,end:text.length})
  for(const span of spans.sort((a,b)=>a.start-b.start)){
    if(span.end<=end) continue
    if(span.start>end) pieces.push('…')
    pieces.push(text.slice(Math.max(span.start,end),span.end))
    end=span.end
  }
  return pieces.join('')
}

// Charge JSON, attribution and separators first. Protect the original host
// allowance, then redistribute each short reply's unused share to longer ones.
export function debateEvidence(entries:Entry[],limit:number){
  const empty=entries.map(entry=>JSON.stringify({...entry,message:''}))
  let remaining=limit-empty.join('\n').length
  const lengths=entries.map(e=>encoded(e.message))
  const sizes=lengths.map(()=>0)
  sizes[0]=Math.min(lengths[0],2600-empty[0].length)
  remaining-=sizes[0]
  const order=lengths.map((_,i)=>i).slice(1).sort((a,b)=>lengths[a]-lengths[b])
  order.forEach((i,rank)=>{
    sizes[i]=Math.min(lengths[i],Math.floor(remaining/(order.length-rank)))
    remaining-=sizes[i]
  })
  sizes[0]+=remaining
  return entries.map((e,i)=>JSON.stringify({...e,message:excerpt(e.message,sizes[i])})).join('\n')
}
