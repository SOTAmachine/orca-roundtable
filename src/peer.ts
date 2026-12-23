import {chatIdentity,ids,speaker,type Agent,type Message} from './protocol.ts'

// Anonymous peer review. Every advisor reviews the others' opening answers
// under letters, in an order drawn afresh for each reviewer. Names stay on the
// saved messages, so the host and Atlas always see who wrote what.
// Writing style can still give an author away. Nothing here hides style.
const letters='ABCDEFGHIJKLMN'
export type Label={speaker:string;answers?:Record<string,string>}
export type Sheet={view:Message[];labels:Map<Message,Label>;peers:Message[];note:(text:string)=>string}

export function shuffled<T>(list:T[],random:()=>number=Math.random){
  const out=[...list]
  for(let i=out.length-1;i>0;i--){
    const j=Math.floor(random()*(i+1));
    [out[i],out[j]]=[out[j],out[i]]
  }
  return out
}

// Whose answer each letter in a saved review stands for.
export function answersOf(m:Pick<Message,'peers'>){
  return (Array.isArray(m.peers)?m.peers:[]).slice(0,letters.length).flatMap((p,i)=>
    p && ids.includes(p.by as Agent)?[{letter:letters[i],by:p.by as Agent,name:speaker(p)}]:[])
}
// The opening a review's letter points at, for a link to it.
export function openingBefore(messages:Message[],i:number,by:Agent){
  while(--i>=0) if(messages[i].by===by && messages[i].phase==='opening' && !messages[i].error) return i
  return -1
}
export const answerKey=(m:Pick<Message,'peers'>)=>answersOf(m).map(a=>'Answer '+a.letter+': '+a.name).join(' · ')
// A review as the host reads it, with the author after each letter.
export function withNames(m:Pick<Message,'peers'|'text'>){
  const key=new Map(answersOf(m).map(a=>[a.letter,a.name]))
  if(!key.size) return m.text
  return m.text.replace(/\b[Aa]nswers?\s+[A-N]\b(?:(?:\s*,\s*(?:and\s+)?|\s+(?:and|or)\s+|\s*[&/]\s*)[A-N]\b)*/g,
    list=>list.replace(/\b[A-N]\b(?!\s*\()/g,letter=>key.has(letter)?letter+' ('+key.get(letter)+')':letter))
}

const brands='Claude|ChatGPT|GPT|Codex|Gemini|Grok|Antigravity|(?:GitHub )?Copilot|Cursor|Kimi|OpenCode|Devin|MiniMax|GLM|DeepSeek'
const versions='(?:[ -](?:Code|CLI|Opus|Sonnet|Haiku|Fable|Pro|Flash|Ultra|Mini|Nano|Turbo|Fast|Max|Go|Chat|v?\\d[\\w.]*\\w|\\d))*(?: \\(OpenCode(?: Go)?\\))?'
const modelId='(?:[\\w-]+/)?(?:claude|gpt|chatgpt|gemini|grok|deepseek|kimi|glm|minimax|codex)-[\\w./-]*\\d(?:[\\w.-]*\\w)?'
const makers='Anthropic|OpenAI|xAI|Moonshot AI|Moonshot|Zhipu(?: AI)?|Z\\.ai|Cognition Labs'
const anyMaker=makers+'|Google(?: DeepMind)?|Microsoft|GitHub|Alphabet'
// "Opus 5.6" is a model. "Opus 27" is music.
const nick='(?:Opus|Sonnet|Haiku|Fable)'
const name='(?:'+modelId+'|(?:'+brands+')'+versions+'|'+nick+' \\d\\.\\d+)'
const N='(?<![\\w@/.-])'+name+'(?!\\w)'
const M='(?<![\\w@/.-])(?:'+anyMaker+')(?!\\w)'
const rx=(source:string,flags='gi')=>new RegExp(source,flags)
const start='(^|[.!?:;\\n]["”’)*_]*[ \\t]*|^[\\s>*_#-]+)'

// The seat a name in running text belongs to.
function family(name:string){
  const key=name.toLowerCase()
  if(/gpt|codex/.test(key)) return 'codex'
  if(/^(?:opus|sonnet|haiku|fable)\b/.test(key)) return 'claude'
  return ids.find(id=>key.includes(id))
}
// Is the question itself about AI tools? Then their names are its subject and
// stay. Names at the front that only address the advisors do not count.
const tools=/\b(?:AI|LLMs?|chat ?bots?|language models?|coding (?:agents?|assistants?|tools?|models?))\b/i
export function aboutTools(question:string){
  const text=question.replace(rx('^\\s*(?:(?:hey|hi|ok|okay|so|dear)\\s+)?@?'+N+'(?:\\s*(?:,|&|and)\\s*(?:and\\s+)?@?'+N+')*\\s*[,:—–-]\\s'),'')
  return tools.test(text) || rx(N,'g').test(text) || rx('(?<![\\w@/.-])(?:claude|chatgpt|deepseek|opencode|codex|copilot|'+modelId+'|'+makers+')(?!\\w)').test(text)
}

const discussed='answer(?!\\s+(?:quality|times?|lengths?|limits?|speed))|opening|reply|position|viewpoint|point|argument|objection|proposal|critique|stance|challenge'
const spoke='said|says|argued|argues|noted|notes|wrote|suggested|suggests|put it|points out|pointed out|mentioned|mentions|observed|claimed|claims|proposed'
const identity=/\bI(?:['’]m| am| was|['’]ve been)\s+(?:(?:an?|the)\s+[^.,;]{0,40}\b(?:model|assistant|AI|LLM|agent)\b|made|built|trained|developed|created|powered|running|hosted|based|designed)|\bI run on\b|\bmy (?:own )?(?:makers?|developers?|provider|vendor|creators?|training|trainers?|parent company|underlying model|model)\b|\b(?:we|us|team|colleagues) at\b/i

// A label or signature around the writer's name, with its markup: "**Claude
// (Opus 5.6)**", "Codex GPT-5.6", "Answer from Claude", "Claude's view".
const B='[*_]{0,3}',W='(?:'+name+'|'+nick+')(?!_*[^\\W_])',paren='(?:[ ,/·]+'+W+')?(?:\\s*\\([^)\\n]{1,40}\\))?'
const by='(?:(?:(?:answer|response|reply|opening|view|position|recommendation|written|posted)\\s+)?(?:from|by)\\s+|(?:advisor|speaker|name|author)\\s*[:—–-]?\\s*|(?:'+anyMaker+')[\'’]s\\s+)?'
const theirs='(?:[\'’]s\\s+(?:own\\s+|opening\\s+|independent\\s+)?(?:answer|view|take|opening|position|recommendation|response|reply|opinion|verdict|pick|thoughts))?'
const label='^([^\\w\\n•*-]{0,8})('+B+')'+by+B+'('+W+')'+theirs+paren+'[\\])>]*('+B+')(\\s*[:：|]|\\s*[—–]|\\s+-(?=\\s)|(?<=[\\]>])\\s|[ \\t]*(?=\\n))('+B+')\\s*(?=\\S)'
const signature='(\\n[^\\n]*)?\\n[ \\t]*(-\\s*)?[[(/~]?'+B+'(?:(?:signed|best|regards|thanks|cheers|sincerely|yours|from|(?:(?:written|posted|answered)\\s+)?by)\\b,?\\s*)?'+B+'('+W+')'+paren+'(?:[\\s,/·]+(?:'+anyMaker+'))?[*_.\\])]*\\s*$'
// These seats run other makers' models, so a label may carry the model's name.
const routed=/^(?:opencode|opencodego|copilot|cursor|antigravity|devin)$/
export type Author=Pick<Message,'by'|'model'>
const wrote=(author:Author|undefined,name:string)=>{
  if(!author)return false
  const seat=family(name)
  return seat===author.by || !!author.model && !!seat && seat===family(author.model) || routed.test(author.by)
}

export type Blinding={question:string;
  // Who wrote the text. Its own label and signature go on every question.
  author?:Author
  // The words for a named advisor. A host note can point at a letter instead.
  who?:(seat:string|undefined)=>string}
// Takes the authors out of one text. Words that identify the writer or another
// advisor always go. A name that is the subject of the question stays, and so
// do addresses and ordinary names such as Claude Monet.
export function blind(text:string,{question,author,who=()=>'another advisor'}:Blinding){
  const subject=aboutTools(question)
  const other=(name:string)=>who(family(name))
  const upper=(s:string)=>s[0].toUpperCase()+s.slice(1)
  // The writer's own label at the start and signature at the end. What only
  // reads like one, such as “Claude — best for reviews”, is the subject.
  const unsigned=(s:string)=>{
    const left=s.replace(rx(label),(whole,lead:string,open:string,name:string,shut:string,mark:string,after:string,at:number,all:string)=>{
      if(!wrote(author,name))return whole
      const rest=all.slice(whole.length)
      if(subject && /[—–-]/.test(mark) && !/^["“*_]*(?:I|We|My|Our|Recommendation|Answer|Yes|No)\b/.test(rest) && !rx(N,'i').test(rest.split(/[.!?\n]/)[0]))return whole
      return (mark.trim()?lead.replace(/[[(<@]/g,''):'')+(open && !shut && !after?open:'')
    })
      .replace(rx('^[ \\t]*'+B+'(?:[—–~]|--)[ \\t]*'+B+'('+W+')'+paren+'[*_.]*[ \\t]*(?:\\n|$)','gim'),(whole,name)=>wrote(author,name)?'':whole)
      .replace(rx(signature),(whole,before:string|undefined,dash:string|undefined,name:string,at:number,all:string)=>{
      const line=before ?? all.slice(0,at).split('\n').at(-1)!
      // The last item of a list or the answer to “My pick:” is no signature.
      return !wrote(author,name) || /:[*_\s]*$/.test(line) || dash && /^\s*(?:[-*•]|\d+[.)])\s/.test(line)?whole:(before??'')
    })
    return left===s?s:left.trimEnd()
  }
  const clean=(part:string)=>{
    let s=part.replace(/\b([Aa]nswer\s+)([A-N])\s*\([^)\n]{1,40}\)/g,'$1$2')
    // The writer names itself.
    s=s.replace(rx('^[\\s*_#>\\[]*'+N+'[\\]*_]*\\s*[:—–]\\s*'+(subject?'(?=["“]?(?:I|My)\\b)':'')),'')
      .replace(rx('(?:\\n[ \\t]*|(?<=[.!?])\\s+)(?:[—–]|--|~|Signed,?)\\s*[*_]*'+N+'[*_.]*\\s*$'),'')
      .replace(rx(start+'((?:speaking\\s+)?as)\\s+'+B+W+paren+B+'\\s*([,:])'),(_,before,as,mark)=>before+as+' an advisor'+mark)
      .replace(rx('\\b(as)\\s+'+B+W+paren+B+'(\\s*,)?'+B+'\\s+(?=(?:I|my|we|our)\\b)'),(_,as,comma)=>as+' an advisor'+(comma?',':'')+' ')
      .replace(rx('\\b((?:speaking|writing|answering|replying|responding|(?:my|our)\\s+(?:\\w+\\s+)?\\w+)\\s+as)\\s+'+B+W+paren+B),'$1 an advisor')
      .replace(rx('\\b(I|me)(?:,\\s*'+B+W+B+',|\\s*\\('+N+'\\))'),'$1')
      .replace(rx('\\b(I am|I[\'’]m|my name is|this is)\\s+'+B+W+B+'(?=\\s*(?:[,.;:!?)(—–-]|$|and\\b|here\\b|speaking\\b|from\\b|by\\b))'),'$1 an advisor')
      .replace(rx(start+'((?:hi|hello|hey)\\b[^.!?\\n]{0,20}?[,.!]?\\s+)?'+B+W+B+',?\\s+(here|speaking)\\b'),(_,before,hi,verb)=>before+(hi??'')+'An advisor '+verb)
      .replace(rx('\\b(hi|hello|hey|greetings)(,?\\s+(?:this is|from))\\s+'+N),'$1$2 an advisor')
      .replace(rx('(?<=[.!?])\\s+\\((?:by\\s+)?'+N+'\\)\\s*$'),'')
      .replace(/[^\n]+?(?:[.!?](?=\s|$)|(?=\n|$))/g,sentence=>identity.test(sentence)?
        sentence.replace(rx(N),'an AI model').replace(rx(M),'an AI company').replace(/\b(?:an?|the) an AI/gi,'an AI'):sentence)
    // The writer names another advisor.
    s=s.replace(rx('(?<![\\w.])@(?:'+brands+')'+versions+'(?!\\w)'),name=>other(name))
      .replace(rx('('+N+')([\'’]s\\s+(?:own\\s+|opening\\s+|first\\s+|earlier\\s+)?(?:'+discussed+')\\b)'),(_,name,rest)=>other(name)+rest)
      .replace(rx('\\b((?:dis)?agree(?:s|d|ing)?|sid(?:e|es|ed|ing)|concur|differ)(\\s+with\\s+)('+N+')'),(_,verb,link,name)=>verb+link+other(name))
      .replace(rx('\\b(as|what|like)(\\s+)('+N+')(\\s+(?:'+spoke+')\\b)'),(_,as,gap,name,rest)=>as+gap+other(name)+rest)
      .replace(rx('('+N+')(\\s+(?:said|says|argued|argues|noted|pointed out|points out|mentioned|objected|objects|claimed|disagreed|disagrees|agreed|agrees|(?:is|was) (?:right|wrong|correct|mistaken)(?!\\s+(?:for|tool|choice)))\\b)'),(_,name,rest)=>other(name)+rest)
      .replace(rx('('+N+')(\\s+and I\\b)'),(_,name,rest)=>other(name)+rest)
      .replace(rx('\\b(written by|authored by|sounds like|reads like|must be|probably)(\\s+)('+N+')'),(_,by,gap,name)=>by+gap+other(name))
    if(subject) return s
    // Nothing in the question is about these names, so any that are left
    // point at an advisor, its tool or its maker.
    const loose='(?<![\\w@/.-])((?:the|a|an|my|your|our|this|that)\\s+)?('+modelId+'|(?:'+brands+'|claude|chatgpt|deepseek|opencode)'+versions+'|'+makers+')(?!\\w)'
    return s.replace(rx(loose,'g'),(whole,article:string|undefined,name:string,at:number,all:string)=>{
      const before=all.slice(0,at),after=all.slice(at+whole.length)
      if(/(?:Jean[- ]|Project |Saint |St\.? )$/.test(before) || /^\s+[A-Z][a-z]{2,}/.test(after) || /^(?:Cursor|GLM|Antigravity)$/.test(name)) return whole
      const maker=rx('^(?:'+makers+')$').test(name),id=rx('^'+modelId+'$').test(name)
      const noun=maker?'AI company':id?'AI model':'AI'
      if(article) return /^an?\s/i.test(article)?article[0]+'n '+noun:article+noun
      const words=maker?'an AI company':id?'an AI model':rx('^(?:'+brands+')$').test(name) && !/\b(?:use|using|via|try|run|open|install)\s+$/i.test(before)?other(name):'an AI assistant'
      return /(?:^|[.!?\n]["”’)]*\s*)[*_#>\s-]*$/.test(before)?upper(words):words
    })
  }
  return unsigned(text).split(/(https?:\/\/[^\s|<>"]+)/).map((part,i)=>i%2?part:clean(part)).join('')
}

const entry=(m:Message,text:string):Message=>({by:m.by,phase:m.phase,text})
const seat=(m:Message)=>chatIdentity(m.by,m.model)
// A host note may say "Claude is right". The reader learns which answer is
// meant, never whose it is.
const pointer=(question:string,places:{message:Message;words:string}[])=>(text:string)=>blind(text,{question,who:name=>{
  const found=places.filter(p=>seat(p.message)===name || p.message.by===name)
  return found.length===1?found[0].words:'another advisor'
}})

// The other advisors' openings for one reviewer. Its own answer is not in it.
export function reviewSheet(agent:Agent,host:Message,openings:Message[],question:string,random?:()=>number):Sheet{
  const peers=shuffled(openings.filter(m=>m.by!==agent),random).slice(0,letters.length)
  const shown=peers.map(m=>entry(m,blind(m.text,{question,author:m})))
  return {view:[host,...shown],peers,labels:new Map(shown.map((m,i)=>[m,{speaker:'Answer '+letters[i]}])),
    note:pointer(question,peers.map((message,i)=>({message,words:'the author of Answer '+letters[i]})))}
}
// The last round. An advisor gets its own opening back, the others under
// numbers, and every review with a key from its letters to those numbers.
export function finalSheet(agent:Agent,host:Message,openings:Message[],reviews:Message[],question:string,random?:()=>number):Sheet{
  const own=openings.find(m=>m.by===agent),peers=shuffled(openings.filter(m=>m.by!==agent),random)
  const place=(by:Message['by'])=>by===agent?'your opening answer':peers.some(p=>p.by===by)?'Answer '+(peers.findIndex(p=>p.by===by)+1):'an answer not shown'
  const labels=new Map<Message,Label>()
  const add=(m:Message,label:Label)=>{const shown=entry(m,blind(m.text,{question,author:m}));labels.set(shown,label);return shown}
  const view=[host,...(own?[add(own,{speaker:'Your opening answer'})]:[]),...peers.map((m,i)=>add(m,{speaker:'Answer '+(i+1)})),
    ...shuffled(reviews,random).map(m=>{
      const answers=Object.fromEntries(answersOf(m).map(a=>[a.letter,place(a.by)]))
      return add(m,{speaker:m.by===agent?'Your review':'A review by another advisor',...(Object.keys(answers).length?{answers}:{})})
    })]
  return {view,peers,labels,note:pointer(question,openings.map(message=>({message,words:'the author of '+place(message.by)})))}
}
