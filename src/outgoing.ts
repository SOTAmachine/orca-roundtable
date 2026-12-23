// Inspect entire source fields before clipping or escaping them. A detection is a stop
// signal, never a recipe for finding the end of a password or a path with spaces.
const key='a password or key',user='a file path or user name',phone='a phone number'
const secretName=/(?:[\w-]*[_-])?(?:tokens?|passwords?|passwd|passcode|passphrase|pwd|pw|pin|secrets?|keys?|auth(?:orization|entication)?|bearer|credentials?|signature|cookie|api[-_ ]?key|access[-_ ]?token|client[-_ ]?secret)/i
const identity=/user(?:[ _-]?(?:name|id))?|login|account[-_ ]?id/i
const assignment=(name:RegExp)=>new RegExp('(?<![\\w-])(?:'+name.source+')["\\x27]?\\s*(?:[:=]|(?:is|was)\\b\\s*[:=]?\\s*\\S)','i')
const token=/\b(?:sk-[\w-]{8,}|gh[pousr]_\w{8,}|github_pat_\w{8,}|AKIA[A-Z0-9]{16}|xox[baprs]-[\w-]{6,}|AIza[\w-]{20,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{6,})|\bBearer\s+[\w.~+\/-]{12,}=*/i
const path=/(?<![a-z])[a-z]:[\\/]|\\\\[\w.-]+\\|(?<![\w.:/~#\-])(?:(?:~|\$HOME)[/\\]|\/(?!topic\b)(?=[\p{L}\p{N}._-]))|%[a-z][\w]*%[/\\]/iu
// Stop at the field name, regardless of separators or how many words follow.
const personal=(field:RegExp)=>new RegExp('\\b(?:my|our)\\s+(?:(?:personal|work|private|home|new|old|current)\\s+)*(?:'+field.source+')(?![\\w-]|\\s+(?:policy|policies|manager|requirements?|rules?|limits?)\\b)','i')
const checks:[RegExp,string][]=[
  [/\bpassword\s+for\s+[^\r\n]{1,100}?\s+(?:is|was)\b/i,key],
  [/\b(?:aws[ _-]+secret(?:[ _-]+access)?(?:[ _-]+key)?\b|hooks\.slack\.com\/services\/|ya29\.[\w-]+)/i,key],
  [personal(secretName),key],[personal(/user[ _-]?name|login|(?:user[ _-]?)?id/),user],
  [personal(/phone|mobile|cell(?:phone)?|tel(?:ephone)?/),phone],[personal(/e-?mail/),'an email address'],
  [personal(/(?:mailing |street |postal )?address|(?:bank )?account\s*(?:number|no\.?|#)/),'an address or account number'],
  [/\b(?:username|passcode|password|passwd|pin|api[-_ ]key)\s+(?=[A-Z\d][\w.-]*\b)/,key],
  [assignment(/(?:bank )?account\s*(?:number|no\.?|#)|(?:e-?mail|street|mailing|postal) address/),'an address or account number'],
  // Invalid UTF-8 or more nested escapes than we inspect are not safe to send.
  [/%[a-f0-9]{2}/i,'an encoded value'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/i,key],[assignment(secretName),key],[token,key],
  [/\bsessions?(?:[_-]?id)?["']?\s*[:=]/i,key],[assignment(identity),user],[/https?:\/\/[^/\s?#]*@/i,user],
  [/[\p{L}\p{N}_.+-]+[ \t]*@[ \t]*[\p{L}\p{N}.-]+\.[\p{L}\p{N}-]+/u,'an email address'],[path,user],
  [/\+\d[\d ()./-]{6,}\d|(?<![\p{L}\d]|\d[.,:/-])(?:1[ ./-]?)?\(?\d{3}\)?[ ./-]?\d{3}[ ./-]?\d{4}(?![\p{L}\d]|[.,:/-]\d)/u,phone]
]
function inspect(input:string){
  let text=input
  // Check the decoded spelling too, including double-encoded links and escaped JSON.
  for(let i=0;i<4;i++){
    const next=text.normalize('NFKC').replace(/(?:%[a-f0-9]{2})+/gi,value=>{
      try{return decodeURIComponent(value)}catch{return value}
    })
      .replace(/\\u([a-f0-9]{4})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)))
      .replace(/\\(["'])/g,'$1').replace(/[‘’]/g,"'").replace(/[“”]/g,'"')
      .replace(/[\p{Pd}−·・]/gu,'-').replace(/\p{Cf}/gu,'')
    if(next===text) break
    text=next
  }
  return text.normalize('NFKC').replace(/[\p{Pd}−·・]/gu,'-').replace(/\p{Cf}/gu,'')
}
function hazard(text:string){
  let first:{index:number;kind:string}|undefined
  // Test the original as well as visually separated labels. Preserve offsets
  // so a search cannot accidentally resume inside a formatted secret.
  const labels=text.replace(/<\/?(?:strong|b|i|em|code|span|del|s)>|[*\x60]|_{2,}/gi,m=>' '.repeat(m.length))
  for(const [pattern,kind] of checks){
    for(const value of labels===text?[text]:[text,labels]){
      const match=pattern.exec(value)
      if(match && (!first || match.index<first.index)) first={index:match.index,kind}
    }
  }
  // Count digits across grouping characters, independently of country format.
  // Mask calendar dates without shifting offsets in the original text.
  const numbers=text.replace(/\b\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/g,'          ')
  const runs=/(?<![\p{L}\p{N}])\p{Nd}+(?:[ ()/.-]+\p{Nd}+)*(?![\p{L}\p{N}])/gu
  for(const match of numbers.matchAll(runs)){
    if(first && first.index<=match.index) break
    const digits=match[0].replace(/[^\p{Nd}]/gu,'')
    if(digits.length<7 && !/^\p{Nd}{6,}$/u.test(match[0])) continue
    if(digits.length<10 && /^\d{1,3}(?:\.\d{1,3}){2,3}$/.test(match[0])) continue
    first={index:match.index,kind:phone}
  }
  return first
}
export const secretKind=(text:string)=>hazard(inspect(text))?.kind

// A public address is rebuilt from a host and path. Only bounded public selectors
// and hash routes can distinguish pages. Never silently fetch a different resource
// for an unrecognised selector. Ordinary section anchors are local to the browser.
const selector=/^(?:id|v|page|p|version|lang|locale|doc|article|item|chapter|section|release|tag|slug|view|ref|index|offset|start|t)$/i
const segment=/^[\w.~+-]{1,100}$/
export function plainAddress(input:string){
  if(input.length>2048 || !/^https:\/\//i.test(input) || /[\s\\\p{C}]/u.test(input)) return ''
  try{
    const original=new URL(input)
    if(original.port || !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(original.hostname) ||
      /\.(local|localdomain|internal|localhost|lan|home|arpa|corp|invalid)$/i.test(original.hostname)) return ''
    const url=new URL(original.origin)
    if(!/^\/[\w.~+%/-]*$/.test(original.pathname) || /%(?!20)/i.test(original.pathname)) return ''
    url.pathname=original.pathname
    if(secretKind(url.href)) return ''
    // A safe base is useful for display. Dispatch checks the original input separately.
    if(original.username || original.password || secretKind(input)) return url.href
    for(const [name,value] of original.searchParams){
      if(/^utm_/i.test(name)) continue
      if(!selector.test(name) || !segment.test(value) || secretKind(value)) return ''
      url.searchParams.append(name,value)
    }
    if(original.hash.startsWith('#/')){
      if(!/^#\/[\w.~+/-]+$/.test(original.hash)) return ''
      url.hash=original.hash
    }
    return secretKind(url.href)?'':url.href
  }catch{return ''}
}
export function publicURL(input:string){
  return secretKind(input)?'':plainAddress(input)
}

// Citations may identify distinct resources by selector. Requests never send selectors.
export function requestAddress(input:string){
  const safe=publicURL(input)
  if(!safe) return ''
  const url=new URL(safe)
  return url.origin+url.pathname
}

// When the input has a sensitive marker, discard that entire field tail. Do not
// resume after a space, closing quote or guessed file extension.
function prefix(input:string){
  const text=inspect(input)
  const hit=hazard(text)
  if(!hit) return input
  const before=text.slice(0,hit.index)
  return before.replace(/(?:tel:|https?:\/\/\S*|[\w%+./\\-]*["'({\[]*)$/i,'').trimEnd()
}
// Free-form search terms consist only of complete words, numbers, versions,
// sentence punctuation and validated public links. Unknown syntax is left out.
export function publicTerms(input:string,limit=Infinity){
  const words:string[]=[]
  for(const word of prefix(input).split(/\s+/)){
    if(/^https?:\/\//i.test(word)){
      // Selectors identify individual sources. Leave the entire link out of
      // keyword searches instead of submitting the selector or a different URL.
      if(/[?#]/.test(word)) continue
      const url=publicURL(word.replace(/[.,;:!?)*]+$/,''))
      if(url) words.push(url)
    }else if(/^[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[-.'’/][\p{L}\p{M}\p{N}]+)*[.,!?:;]?$/u.test(word)) words.push(word)
  }
  let result=''
  for(const word of words){
    const next=result?result+' '+word:word
    if(next.length>limit) break
    result=next
  }
  return secretKind(result)?'':result
}

// Citation text is data. Reject the entire field on unexpected syntax, including
// hidden characters, embedded addresses and sensitive data beyond the display limit.
export function citationText(value:unknown){
  return typeof value==='string' && /^[\p{L}\p{M}\p{N}\p{P}\p{Z}\p{Sc}\p{Sm}\r\n\t]+$/u.test(value) &&
    !/:\/\/|[<>\\@]/.test(value) && !secretKind(value)
}

// Public article links carry long numbers and dates. In a citation those are
// identifiers, never a reason to drop the page. A segment written like a
// telephone number, or longer than any article number, is still refused. This
// never applies to a search, a prompt or the host's own text.
const telephone=/(?:^|[^\p{L}\d])(?:\+\d|(?:1[-.]?)?\(?[2-9]\d{2}\)?[-.]?[2-9]\d{2}[-.]?\d{4}(?![\p{L}\d]))/u
export function sourceAddress(input:string){
  if(input.length>2048 || !/^https:\/\//i.test(input) || /[?#@\\%\s]|\p{C}/u.test(input))return ''
  try{
    const u=new URL(input)
    if(u.href!==input && u.href!==input+'/' || /(?:^|\/)(?:api[-_]?keys?|access[-_]?tokens?|auth|tokens?|keys?|secrets?|sessions?|users?|login|sign-?in|oauth|password|account|credentials?|[A-Za-z]:)(?:\/|$)/i.test(u.pathname) ||
       /^(?:accounts?|login|signin)\./i.test(u.hostname))return ''
    const ordinary=requestAddress(input)
    if(ordinary)return ordinary
    const parts=u.pathname.split('/')
    if(parts.some(part=>telephone.test(part) || /\d{13}/.test(part)))return ''
    const safe=u.origin+parts.map(part=>part.replace(/(?<![\p{L}\d_])\d+(?![\p{L}\d_])/gu,run=>'n'.repeat(run.length))).join('/')
    return requestAddress(safe)===safe?u.href:''
  }catch{return ''}
}
