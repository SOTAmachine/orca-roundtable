// Text helpers shared by the evidence review and the evidence gate. No imports, so
// both can use them without depending on each other.
export const versionPattern=/(?<![\d.\w])v?(\d+\.\d+(?:\.\d+)?)(?![\w]|\.\d)/gi
export const versions=(text:string)=>new Set([...text.matchAll(versionPattern)].map(match=>match[1]))
// A statement that something outside the meeting was done. Advisors here
// cannot deliver, publish or install anything, so this can never be confirmed.
export const acts='sent|delivered|posted|emailed|mailed|dispatched|deployed|installed|merged|pushed|notified|submitted|scheduled|purchased|ordered|paid|booked|deleted|filed|uploaded|shipped|applied|migrated|rolled out|executed|restored|backed up|upgraded'
export const adverbs='(?:(?:now|already|successfully|just|fully|also)\\s+)*'
export const firstPerson=new RegExp('\\b(?:I|we)(?:[\'’]ve| have| had| just| already| also| successfully)*\\s+(?:'+acts+'|published|released|completed|ran|updated)\\b','i')
export const passive=new RegExp('\\b(?:is|are|was|were|been|got)\\s+'+adverbs+'(?:'+acts+')\\b','i')
export const nominal=new RegExp('\\b(?:delivery|deployment|installation|migration|rollout|roll-out|upload|submission|payment|purchase|backup|transfer|notification|hand-?off|upgrade|update)\\b[^.;]{0,60}?\\b(?:is|was|are|were|has been|have been)\\s+'+adverbs+'(?:complete|completed|done|finished|successful|live|in place)\\b','i')
export const simulated=/\b(?:simulat\w+|dry[- ]run|mock(?:ed)?|pretend\w*)\b/i
export const outcomeWords=/\b(?:deliver\w*|sent|install\w*|deploy\w*|publish\w*|upload\w*|migrat\w*|completed?|done|finished|successful\w*)\b/i
export const advice=/\b(?:should|would|could|can|will|must|may|might|recommend|suggest|propose|let['’]s|try|consider|need)\b/i
// Advice, conditions and negations before the verb are not a claim that it happened.
export const guard=/(?:\b(?:if|once|when|whenever|after|before|until|unless|whether|should|would|could|can|will|must|may|might|to|not|never|cannot|nothing|none|nobody)\b|n['’]t\b)[^,;:]*$/i
export function operationClaim(text:string){
  for(const pattern of [firstPerson,passive,nominal]){
    const match=pattern.exec(text)
    if(match && !guard.test(text.slice(0,match.index))) return true
  }
  return simulated.test(text) && outcomeWords.test(text) && !advice.test(text)
}
// The sentence names an operation only to say it did not happen.
export function operationDenied(text:string){
  return !operationClaim(text) && [firstPerson,passive,nominal].some(pattern=>{
    const match=pattern.exec(text)
    return !!match && /(?:\b(?:not|never|nothing|none|nobody|cannot)\b|n['’]t\b)[^,;:]*$/i.test(text.slice(0,match.index))
  })
}
// Words that ask for something to be looked into. Text led by one of them, as a label or as an imperative, is an
// instruction. It states nothing, wherever it appears: in the host's message, in a note or in a source.
export const directives='please|kindly|check|recheck|double[- ]check|investigate|verify|confirm|look|find|research|test|ask|determine|review|examine|validate|establish|clarify|explore|assess|evaluate|compare|make sure|ensure|see|todo|to[- ]do|to check|to verify|to confirm|question|task|action|open'
export const directiveLabel=new RegExp('^\\s*(?:[-*•#>]+\\s*)*\\**(?:'+directives+')\\b[^:\\n.!?]{0,24}(?:[:–—]|\\s-\\s)','i')
// A full stop after a short form does not end the sentence: "Dec. 20, 2026", "e.g. Nexus", "vs. Orca".
const monthShort=/\b(?:jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.$/i
const shortForm=/\b(?:e\.g|i\.e|vs|approx|ca|cf|incl)\.$/i
export function sentences(text:string,lowercase=false){
  const out:string[]=[]
  for(const line of text.split(/\n+/)){
    let joins=false
    const boundary=lowercase?/(?<=[.!?])\s+(?=[\p{Ll}])/u:undefined
    for(const part of line.split(/(?<=[.!?]["'”’)\]]*)\s+(?=["'“(\[]?[\p{Lu}\p{N}])/u).flatMap(part=>boundary?part.split(boundary):[part])){
      // A month's short form is only read as one before a day or a year.
      if(joins && (shortForm.test(out[out.length-1]) || /^\d/.test(part))) out[out.length-1]+=' '+part
      else out.push(part)
      joins=shortForm.test(part) || monthShort.test(part)
    }
  }
  return out.map(part=>part.replace(/^\s*(?:[-*•#]+|\d{1,2}[.)])\s+/,'').trim()).filter(Boolean)
}
// The host telling the meeting to stay away from outside sources, to use only what is already held, or calling the matter
// private. Only an instruction or a prohibition counts: "Do not use the web.", "No network access.", "Only use our records.",
// "Keep this confidential." A word such as web, docs, local or private in an ordinary sentence, "Should we upgrade the web
// app?", limits nothing. Read sentence by sentence. This reading can only ever turn web search off. Nothing in a message turns it
// on: that is the Web switch chosen before the meeting.
const stopLead='(?:do\\s+not|don[\'’]t|never|not|no\\s+need\\s+to|avoid|skip|stop|without|refrain\\s+from)'
const reachVerb='(?:us(?:e|ing)|search(?:ing)?|brows(?:e|ing)|go(?:ing)?(?:\\s+to)?|look(?:ing)?|check(?:ing)?|consult(?:ing)?|query(?:ing)?|access(?:ing)?|open(?:ing)?|touch(?:ing)?|rely(?:ing)?\\s+on|pull(?:ing)?|fetch(?:ing)?|read(?:ing)?|cit(?:e|ing)|google|googling|do(?:ing)?|run(?:ning)?|mak(?:e|ing))'
const outsideWord='(?:the\\s+|any\\s+)?(?:web|internet|net|network|online|outside|external(?:ly)?|google|third[- ]party|public)(?:\\s+(?:access|use|usage|search(?:es|ing)?|lookups?|sources?|resources?|references?|sites?|websites?|requests?|calls?|traffic|browsing|research|connections?|results?|material|data|services?))?'
// What may follow: the end of the clause or a word that carries on the instruction. "Do not use the web app" names a product.
const clauseEnd='(?=\\s*(?:$|[.,;:!?)—–]|-\\s|(?:please|under|immediately|at\\s+all|for|on|here|in|during|this|today|now|until|unless|to|and|or|yet|anymore|either|when|while|if|allowed|whatsoever|thanks)\\b))'
const heldWord='(?:records?|notes?|files?|documents?|docs|data|history|material|archives?|minutes|meetings?|knowledge|sources?)'
const ownWord='(?:our|my|the|these|this|internal|local|existing|own|in[- ]house|supplied|provided|attached)'
const whatWeHave='what\\s+(?:we|i)\\s+(?:already\\s+)?(?:have|hold|know)'
const matter='(?:this|that|it|these|those|everything|all\\s+of\\s+this|(?:the|this|our)\\s+(?:meeting|discussion|conversation|topic|matter|question|project|subject|chat|session))'
const privateWord='(?:private|confidential|secret|sensitive|internal|classified)'
// A prohibition on a search action can have an arbitrary reason or qualifier after it.
// Product descriptions ("web app", "network drive") still need the more specific rules below.
const activity='(?:(?:the|all|any|further|more|public)\\s+)*(?:(?:web|internet|online|external|network|outside)\\s+(?:research|resources?|references?|access|requests?|queries|sources?)|(?:(?:web|internet|online|external|network|outside)\\s+)?(?:search engines?|search(?:es|ing)?|browsing|lookups?))'
const searchAction='(?:'+activity+'|(?:the )?(?:web|internet|online)'+clauseEnd+')'
const localRules=[
  new RegExp('\\b'+stopLead+'\\s+(?:send|submit|forward|share)\\s+(?:this|that|it|anything|the question)\\s+(?:to|with)\\s+(?:(?:a|any|the)\\s+)?(?:search engines?|web|internet|external sources?)\\b','i'),
  new RegExp('\\b(?:without|avoid|no|disable|turn off|switch off|'+stopLead+'\\s+(?:use|consult|access))\\s+(?:(?:using|accessing|consulting)\\s+)?'+searchAction+'\\b','i'),
  new RegExp('\\b(?:keep|leave|turn|switch|shut)\\s+(?:'+activity+'|(?:the )?(?:web|internet|online))\\s+(?:turned |switched )?(?:off|disabled|blocked)\\b','i'),
  new RegExp('\\b(?:turn off|switch off|shut off|disable|block|pause|halt|forbid|ban|stop|avoid|skip|no)\\s+'+activity+'\\b','i'),
  new RegExp('\\b'+stopLead+'\\s+'+reachVerb+'\\s+(?:(?:the|all|any|further|more|public)\\s+)*(?:web|internet|online|external|network|outside)\\s+'+activity+'\\b','i'),
  /\b(?:keep|leave)\s+(?:the\s+)?(?:web|internet|network)\s+(?:disabled|off|blocked)\b/i,
  /\b(?:do not|don['’]t|never|avoid|stop)\s+(?:use|using|browse|browsing|search|searching|access|accessing)\s+(?:the\s+)?(?:internet|web(?: browser)?)\b(?!\s+(?:app|application|version|site|page|interface|client|server|service|store|feature)\b)/i,
  /^\s*(?:please\s+)?offline\s*(?:[.,!;:]|$)/i,
  // "Do not use the web." "Don't look anything up online." "Never search external sources."
  new RegExp('(?:\\b'+stopLead+'|n[\'’]t)\\s+(?:(?:ever|please|just)\\s+)?'+reachVerb+'\\s+(?:[\\w\'’-]+\\s+){0,3}?'+outsideWord+clauseEnd,'i'),
  // "Avoid the internet for this one." "Without the web."
  new RegExp('\\b(?:avoid|skip|without|stay\\s+off|stay\\s+away\\s+from|keep\\s+off)\\s+'+outsideWord+clauseEnd,'i'),
  // "No web." "No network access." "No outside lookups." "No web searches please."
  new RegExp('\\bno\\s+(?:more\\s+)?'+outsideWord.replace('(?:the\\s+|any\\s+)?','')+clauseEnd,'i'),
  // "Do not search." "No searching." "Don't look this up." "Don't google it."
  new RegExp('(?:\\b(?:do\\s+not|don[\'’]t|never|avoid|skip|stop|without|no)|n[\'’]t)\\s+(?:search(?:es|ing)?|googl(?:e|ing)|brows(?:e|ing)|lookups?|look(?:ing)?\\s+(?:(?:it|this|that|anything|things)\\s+)?up)'+
    '(?=\\s*(?:$|[.,;:!?)]|(?:now|for|it|this|that|anything|online|around|further|at\\s+all|please)\\b))','i'),
  // "Turn off web search." "Switch the web search off." "Disable web search."
  new RegExp('\\b(?:turn|switch|shut)\\s+off\\s+(?:all\\s+)?'+outsideWord+clauseEnd,'i'),
  new RegExp('\\b(?:turn|switch|shut)\\s+(?:all\\s+)?'+outsideWord+'\\s+off\\b','i'),
  new RegExp('\\b(?:disable|block|pause|halt|forbid|ban)\\s+(?:all\\s+|any\\s+)?'+outsideWord+clauseEnd,'i'),
  // "Web search is prohibited." "Web access is not allowed."
  new RegExp('\\b'+outsideWord+'\\s+(?:is|are|stays?|remains?|(?:must|should)\\s+(?:be|stay))\\s+(?:now\\s+|strictly\\s+)?(?:prohibited|forbidden|banned|not\\s+(?:allowed|permitted)|off(?:\\s+limits)?|disabled|disallowed|out\\s+of\\s+bounds|turned\\s+off|switched\\s+off|blocked)'+clauseEnd,'i'),
  // "Nothing from outside."
  new RegExp('\\bnothing\\s+(?:from\\s+)?(?:outside|external|online)'+clauseEnd,'i'),
  // "Offline only." "Stay offline." "Keep this local." "Use local sources only." "Our notes only."
  /\b(?:offline|local|internal|in[- ]house)[ -]only\b/i,
  /\b(?:stay|remain|work|keep\s+(?:it|this|that|things|everything|us))\s+(?:strictly\s+|fully\s+)?(?:offline|local|internal|in[- ]house)\b(?=\s*(?:$|[.,;:!?)]|(?:please|for|on|here|only|until|unless|and|or|today|now)\b))/i,
  new RegExp('\\b(?:our|my|internal|local|existing|own|in[- ]house|supplied|provided)\\s+(?:own\\s+)?(?:[\\w-]+\\s+)?'+heldWord+'\\s+only\\b','i'),
  new RegExp('\\b'+heldWord+'[ -]only\\b(?!\\s+(?:mode|access|copy|view))','i'),
  // "Only use our records." "Use only the records." "Stick to the supplied documents." "Stay within our records."
  new RegExp('\\b(?:only|just|solely)\\s+(?:use|using|consult|read|cite|rely\\s+on|go\\s+by|work\\s+from|draw\\s+on)\\s+(?:'+whatWeHave+'|'+ownWord+'\\s+(?:[\\w-]+\\s+){0,2}?'+heldWord+')\\b','i'),
  new RegExp('\\b(?:use|consult|read|cite|rely\\s+on|go\\s+by|work\\s+from|draw\\s+on)\\s+(?:only|just|solely|nothing\\s+but)\\s+(?:'+whatWeHave+'|'+ownWord+'\\s+(?:[\\w-]+\\s+){0,2}?'+heldWord+')\\b','i'),
  new RegExp('\\b(?:stick|keep|stay|limit\\s+(?:it|this|yoursel(?:f|ves)|the\\s+\\w+))\\s+(?:to|with|within|inside)\\s+(?:only\\s+)?(?:'+whatWeHave+'|'+ownWord+'\\s+(?:[\\w-]+\\s+){0,2}?'+heldWord+')\\b','i'),
  // "Do not send this outside." "Never go online."
  /(?:\b(?:do\s+not|don['’]t|never)|n['’]t)\s+(?:go|leave|send|share|post|upload|take)\s+(?:(?:this|it|that|anything|any\s+of\s+(?:this|it))\s+)?(?:online|outside|out|externally|publicly)\b/i]
const privateRules=[
  // "This is private." "This is a private meeting." "This stays internal."
  new RegExp('^\\W*(?:(?:please|and|but|so|also|note)[,:\\s]+)*'+matter+'\\s+(?:is|are|stays?|remains?|(?:must|should|needs?\\s+to|has\\s+to)\\s+(?:stay|remain|be\\s+kept))\\s+(?:an?\\s+)?(?:strictly\\s+|highly\\s+|completely\\s+)?'+
    privateWord+'(?:\\s+(?:meeting|discussion|conversation|matter|topic|project|chat|session))?(?=\\s*(?:$|[.,;:!?)]|(?:please|for|and|so|until)\\b))','i'),
  // "Keep our conversation private." "Treat this as confidential."
  new RegExp('\\b(?:keep|treat|consider|handle|mark)\\s+'+matter+'\\s+(?:as\\s+)?(?:strictly\\s+)?(?:'+privateWord+'|between\\s+us|off\\s+the\\s+record|in[- ]house)\\b','i'),
  /^\W*(?:strictly\s+|highly\s+)?(?:private|confidential)(?:\s+and\s+confidential)?\W*$/i,
  /\bunder\s+(?:an?\s+)?nda\b|\boff\s+the\s+record\b|\bnot\s+for\s+(?:the\s+)?public\b/i]
// Words someone else said are not the host's instruction: text inside quotation marks and quoted lines is set aside first.
export const withoutQuotes=(text:string)=>text
  .replace(/^[ \t]*>.*$/gm,' ')
  .replace(/<(blockquote|q|code|pre|del|strike|s)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ')
  .replace(/("""|'''|`{3,}|~{3,})[\s\S]*?\1/gu,' ')
  .replace(/“[^”]*”|"[^"]*"|«[^»]*»|‘[^’]*’|`[^`]*`|(?<![\p{L}\p{N}])'[^']*'(?![\p{L}\p{N}])/gu,' ')
// Words that may stand before the instruction in its own clause: a greeting, a name, "please", "from now on", "we", "you must".
// Anything else there, "our app has", "the vendor says", "is it true that the plugin can", makes it a statement about something.
const leadWords=new Set(('please kindly and so also then but now ok okay just again note reminder remember important hey hi hello team everyone everybody all advisors advisor you we i '+
  'answer respond reply want need would like to must should shall will can could may let let\'s lets us make sure be do for this that the one topic meeting question discussion time from on going forward today in here '+
  'until further notice use using consult read cite work rely only strictly always ever simply as a rule is are it it\'s its everything of stays stay keep our my these own with by go atlas nexus '+
  'claude codex gemini grok deepseek yes no right well actually instead still i\'d you\'d rest remainder').split(' '))
const asking=new Set('is are should shall do does did was were why what how who when where which may might am has have isn\'t aren\'t shouldn\'t doesn\'t'.split(' '))
const reporting=/\b(?:said|says|say|saying|told\s+\w+|wrote|writes|written|suggest(?:s|ed)|recommend(?:s|ed)|advis(?:es|ed)|claim(?:s|ed)|reads?|stat(?:es|ed)|quot(?:e|es|ed))\s*$/i
const wordsOf=(text:string)=>text.toLowerCase().replace(/’/g,'\'').match(/[a-z][a-z']*/g) ?? []
// The host is the speaker and is giving the instruction, at the point in the sentence where a rule matched.
function instructs(sentence:string,index:number,length:number){
  const before=sentence.slice(0,index)
  // The clause the instruction stands in: after the last mark or joining word before it.
  const joined=[...before.matchAll(/[,;:—–]|[.!?]\s|\s-\s|\b(?:but|and|so|then)\b/gi)].at(-1)
  const cut=joined?joined.index+joined[0].length-1:-1
  const lead=wordsOf(before.slice(cut+1)),prior=joined?before.slice(0,joined.index):''
  if(!lead.every(word=>leadWords.has(word)) || /^\s+(?:feature|button|option|setting|mode)\b/i.test(sentence.slice(index+length))) return false
  // "Codex wrote: do not use the web." and "The policy reads: no network access." report someone else's words.
  if(reporting.test(prior) || (joined?.[0]===':' && !wordsOf(prior).every(word=>leadWords.has(word)))) return false
  // A question about it, "Should we not use the web?", asks. "Can you not use the web?" and "No web, what is the latest version?" instruct.
  const rest=sentence.slice(index+length)
  if(/[?？]\s*$/.test(sentence) && !/[,;:—–]/.test(rest) && (asking.has(lead[0] ?? wordsOf(prior)[0] ?? '') || (!lead.length && !prior && !/^\s*(?:please|do not|don['’]t)\b/i.test(sentence)))) return false
  return true
}
const ruled=(sentence:string,rules:RegExp[])=>rules.some(rule=>{
  for(const match of sentence.matchAll(new RegExp(rule.source,rule.flags+'g')))
    if(instructs(sentence,match.index,match[0].length)) return true
  return false
})
export function localOnly(text:string):'local'|'private'|undefined{
  // Remove quoted blocks before considering line breaks as possible clause boundaries.
  const spoken=withoutLinks(withoutQuotes(text.normalize('NFKC'))).replace(/[ \t]+/g,' ')
  const parts=sentences(spoken.replace(/\s+/g,' '))
  // A wrap within a question or attribution does not make the following line an independent command.
  if(/[\r\n]/.test(spoken) && !/[?？]\s*$/.test(spoken) && !/[:：]\s*[\r\n]/.test(spoken)) parts.push(...sentences(spoken))
  if(parts.some(sentence=>ruled(sentence,privateRules))) return 'private'
  if(parts.some(sentence=>ruled(sentence,localRules))) return 'local'
}
// The entire post has to be a restriction. A second instruction or question
// in the same post may change the decision, even if it also restricts tools.
export function accessOnly(text:string){
  if(!localOnly(text)) return false
  const line=text.trim().replace(/[.!]+$/,'').replace(/\s+/g,' ')
  return [...localRules,...privateRules].some(rule=>{
    const hit=rule.exec(line)
    return !!hit && hit.index+hit[0].length===line.length &&
      wordsOf(line.slice(0,hit.index)).every(word=>leadWords.has(word))
  })
}
export const staysLocal=(text:string)=>localOnly(text)!==undefined
// A note that touches on the web or the host's own material without being an instruction about them. Web search stays as
// it was. The host is shown how to turn it off in case that was meant.
const nearLocal=/\b(?:web|websites?|internet|online|offline|network\w*|external\w*|outside|privat\w*|privacy|confidential\w*|secret|records?|documents?|docs|supplied|local\w*|in[- ]house|search\w*|look\w*\s+(?:\w+\s+)?up|brows\w+|googl\w+)\b/i
export const hintsLocal=(text:string)=>!staysLocal(text) && nearLocal.test(withoutLinks(text))
export const common=new Set(('the a an and or but of to in on at for by with from as is are was were be been being it its this that these those there here has have had do does did '+
  'will would can could should may might must not no so than then also well very just already still yet now today yesterday tomorrow see according per via into over under about '+
  'after before which who what when where why how i we you they he she our your their my me us them if once while because since both each all any some more most other such only '+
  'own same too out up').split(' '))
// Capitalised words that are not names.
export const generic=new Set(('release releases released version versions latest current new update updates upgrade catalog catalogue package plugin source sources note notes recommendation '+
  'compare cite advice recommend flag please yes however simulated published deployment delivery migration installation direct read copy mirror official stable unverified advisor').split(' '))
export const withoutLinks=(text:string)=>text.replace(/https?:\/\/\S+/gi,' ')
// Only standalone source pointers and structural labels. A linked sentence,
// marked-up assertion or a condition next to a fact must survive review.
export function sourcePointer(line:string){
  if(/^Undated catalog, read [a-z]{3,9} \d{1,2}(?:,? \d{4})?\s*[—–:-](?:\s+https:\/\/\S+)?$/i.test(line)) return true
  if(/^(?:#{1,6}\s+|\*\*)(?:\d+[.)]\s+)?(?:What I compared|Steps|Why upgrade|Risks and unverified items|Unverified|Orca community catalog|GitHub release|Official release|Sources|Key facts|Analysis|Method|Findings)\s*:?\**$/i.test(line.trim())) return true
  const links=line.match(/\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)/gi)
  const sourceName=/^(?:(?:official|raw|public|orca|community|github|source|release|catalog|plugin|lock|project|repository|package)\s+)*(?:release|notes|catalog|specification|file|commit|github|repository|json|source|documentation|docs|link|page|listing)$/i
  const labels=line.trim().split(/\s*[·|]\s*/)
  if(labels.length>1 && labels.every(label=>sourceName.test(label))) return true
  if(links && links.every(label=>sourceName.test(label.slice(1,label.indexOf(']')).trim())) &&
    !/[\p{L}\p{N}]/u.test(line.replace(/\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)/gi,''))) return true
  const plain=withoutLinks(line).replace(/[*_`]/g,'').trim()
  return /^(?:GitHub(?: release)?|(?:Orca )?(?:community )?catalog|lock file|source|release notes?)(?:,?\s+(?:publication date unknown|undated|\d{4}-\d\d-\d\d|[a-z]{3,9} \d{1,2}(?:,? \d{4})?))?\s*[—–:-]$/i.test(plain)
}

export function claimTotals(rows:readonly {state:string;added?:boolean;unparsed?:boolean}[],direct=0){
  const counts=new Map<string,number>()
  let total=0
  for(const row of rows) if(!row.added){
    counts.set(row.state,(counts.get(row.state)??0)+1)
    total++
  }
  const confirmed=counts.get('confirmed')??0
  const unreadable=rows.filter(row=>!row.added && row.unparsed).length
  const reports=total-confirmed-unreadable
  const directLabel=direct+' '+(direct===1?'fact':'facts')+' checked directly'
  const headline=unreadable || (direct && direct!==confirmed)?[
    directLabel,
    reports+' reported by advisors',
    unreadable?unreadable+' '+(unreadable===1?'statement':'statements')+' not readable':''
  ].filter(Boolean).join(', '):''
  return {total,confirmed,counts,directLabel,headline,heading:'Claims · '+total+' · '+confirmed+' confirmed'}
}
// Names of products, projects and services: a capital inside the word, a
// capital outside sentence start, or a capitalised word that is not ordinary.
export function entities(text:string){
  const found=new Set<string>()
  for(const match of withoutLinks(text).matchAll(/[A-Z][A-Za-z0-9]*(?:[-/][A-Za-z0-9]+)*/g)){
    const word=match[0].toLowerCase()
    if(word.length<2 || common.has(word) || generic.has(word) || /^v?\d/.test(word)) continue
    found.add(word)
  }
  return [...found]
}
export const stem=(word:string)=>(word.length>4?word.replace(/(?:ing|ed|es|s)$/,''):word).replace(/e$/,'')
export function contentStems(text:string,skip:string[]=[]){
  const names=new Set(skip.flatMap(name=>name.split(/[-/]/)))
  return new Set((withoutLinks(text).toLowerCase().replace(versionPattern,' ').match(/[a-z]{3,}/g)??[])
    .filter(word=>!common.has(word) && !names.has(word)).map(stem))
}
export const negation=/\b(?:not|no|never|none|neither|nor|cannot|without|false|incorrect|untrue|wrong|denied|denies|deny|fails?|failed|unable)\b|n['’]t\b/i
export const hedge=/\b(?:may|might|could|would|should|if|unless|whether|planned|expected|expects?|upcoming|proposed|rumou?r(?:ed|s)?|reportedly|allegedly|possibly|probably|perhaps|likely|unlikely|draft|tentative|soon|will|hypothetical\w*|simulat\w+|suppose\w*)\b|[?？]/i
export const figures=(text:string)=>withoutLinks(text).replace(versionPattern,' ').match(/\d[\d,.:/-]*\d|\d/g)??[]

// Claim text as plain words. Advisors write markdown and the saved claim is one sentence of it, with link
// addresses already removed, so emphasis marks and half a link can be left behind. Only marks are removed,
// never words, and the result is drawn as text.
export function plainClaim(source:string){
  let host=''
  const address='https?:\\/\\/[^\\s<>"\')\\]]+'
  // A pointer to where to look, "see A and B for the history", goes with its addresses. It says nothing itself.
  let text=source.replace(new RegExp('[,;]?\\s*\\(?\\b(?:see|via|per|source:?)\\s+(?:also\\s+)?'+address+'(?:\\s+and\\s+'+address+')*(?:\\s+for\\s+[^.,;:!?()]{1,60})?\\)?','gi'),found=>{
    try{host ||= new URL(new RegExp(address,'i').exec(found)![0].replace(/[.,;:!?]+$/,'')).hostname.replace(/^www\./,'')}catch{}
    return /[.,;:!?]+\)?$/.exec(found)?.[0].replace(')','') ?? ''
  })
  text=text.replace(/https?:\/\/[^\s<>"')\]]+/gi,url=>{
    try{host ||= new URL(url).hostname.replace(/^www\./,'')}catch{}
    // Sentence punctuation that ran into the address belongs to the sentence.
    return ' '+(/[.,;:!?]+$/.exec(url)?.[0] ?? '')
  })
  text=text.replace(/!?\[([^\]\[]*)\]\(\s*\)/g,'$1').replace(/\]\(\s*\)?/g,' ').replace(/[\[\]]/g,'')
    .replace(/(\*\*|__|~~|`+)/g,'').replace(/(^|[\s(])[*_](?=\S)/g,'$1').replace(/(?<=\S)[*_](?=[\s).,;:!?]|$)/g,'')
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*•+]\s+|\d{1,2}[.)]\s+)+/,'')
    .replace(/[,;]?\s*\(?\b(?:see|via|per|source:?)\s*\)?\s*(?=[.,;]|$)/gi,'').replace(/\(\s*\)/g,'')
    .replace(/\s+/g,' ').replace(/\s+([.,;:!?])/g,'$1').replace(/([,;:])(?=[.!?]$)/,'').trim()
  // A leading label such as "Facts:" names a section of the advisor's reply, not part of the claim.
  text=text.replace(/^(?:[A-Z][\w’'-]*(?:\s[\w’'-]+){0,2}):\s+(?=\S)/,'')
  // A version number keeps its small v.
  if(text && /^[a-z]/.test(text) && !/^v\d/.test(text)) text=text[0].toUpperCase()+text.slice(1)
  return {text,host}
}
