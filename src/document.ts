// parse5 applies browser HTML recovery without a DOM, script execution or
// subresource loads. CSS is parsed locally. Never fetch linked stylesheets.
import {htmlTree,selectAll,parseCss,walkCss,cssText} from './vendor/parser.ts'
import {Script} from 'node:vm'
import {decodeHTML} from './vendorEntities.ts'
import {secretKind} from './outgoing.ts'

// Only this constant call runs in the VM. Page bytes are never code. A V8
// timeout can interrupt synchronous parser/selector work between JS timers.
const invoke=new Script('parse()')
function bounded<T>(parse:()=>T,fallback:T,deadline=Infinity):T{
  const timeout=Math.floor(Math.min(750,deadline-performance.now()))
  if(!(timeout>0))return fallback
  try{
    const result=invoke.runInNewContext({parse},{timeout})
    return performance.now()<deadline?result:fallback
  }catch{return fallback}
}

export type Block={collapsed?:true;kind:'heading'|'paragraph'|'list'|'table'|'caption'|'code';text:string;heading:string;quoted:boolean;excluded?:boolean}
export type DocumentRead={url:string;readAt:number;blocks:Block[];title?:string}
type Element={name:string;attribs:Record<string,string>;children:Element[];type:string;data?:string;parent?:Element}
type Css={type:string;property:string;value:Css;prelude:Css;block:Css;children:Css[]}
const compact=(s:string)=>s.replace(/\s+/gu,' ').trim()
const discard=/^(?:head|style|script|template|svg|math|del|s|strike|dialog|canvas|object|select|noscript|iframe|textarea|aside|nav|footer|form|button|ins)$/
const boundary=/^(?:address|article|aside|details|summary|body|br|caption|div|dl|dt|dd|figure|figcaption|footer|form|header|hr|main|nav|section|ol|ul|table|thead|tbody|tfoot|pre|h[1-6]|p|li|tr|blockquote)$/
// A class hides text only when it is that whole name. "field--label-hidden"
// describes a label and says nothing about the element carrying it.
const hiddenClass=/(?:^|\s)(?:hidden|is-hidden|invisible|sr-only|visually-?hidden|screen-reader(?:-text|-only)?|d-none)(?:$|\s)/i
const reader=/(?:^|[\s_-])(?:comments?|commentary|disqus|repl(?:y|ies)|respond|user-reviews?|ugc)(?:$|[\s_-])/i
const color=(s:string)=>s.replace(/!important/g,'').replace(/^#([a-f\d])([a-f\d])([a-f\d])$/,'#$1$1$2$2$3$3')
  .replace(/^(?:white|rgb\(255,255,255\))$/,'#ffffff').replace(/^(?:black|rgb\(0,0,0\))$/,'#000000')
function conceals(block:Css){
  const values=new Map<string,string>()
  for(const d of block.children){
    if(d.type!=='Declaration')continue
    const key=d.property.toLowerCase(),v=cssText(d.value,{}).toLowerCase().replace(/\s+/g,'')
    values.set(key,v)
    if(key==='opacity' && (v.endsWith('%')?Number(v.slice(0,-1))/100:Number(v))<=0.05 ||
       key==='font-size' && v.endsWith('px') && Number(v.slice(0,-2))<=1)return true
    if(key==='display' && v==='none' || /^(?:content-)?visibility$/.test(key) && /hidden|collapse/.test(v) ||
       /^(?:opacity|font-size|(?:max-)?(?:width|height|block-size|inline-size))$/.test(key) && /^(?:0+(\.0+)?|\.[0]+)(?:[a-z%]*)$/.test(v) ||
       /^(?:clip|clip-path)$/.test(key) && v!=='none' && v!=='auto' ||
       /^(?:left|top|right|bottom|text-indent|inset)$/.test(key) && /^-?\d{3,}(?:px|em|rem|%|vw|vh)/.test(v) ||
       key==='transform' && /(?:scale[xy]?\(0\)|translate[xy]?\(-?\d{3,})/.test(v) ||
       key.startsWith('text-decoration') && v.includes('line-through') ||
       /^(?:color|-webkit-text-fill-color)$/.test(key) && /transparent|^rgba\(.*[,/]0\)$/.test(v))return true
  }
  const bg=values.get('background-color')??values.get('background'),fg=values.get('color')
  return bg && fg && color(bg)===color(fg)
}
// Inspect once before any CSS selection, even for nodes outside the article.
function indexTree(tree:Element){
  const styles:Element[]=[],mains:Element[]=[],articles:Element[]=[]
  const ids=new Map<string,Element|undefined>(),controls:Element[]=[]
  let body:Element|undefined,count=0,nodes=0,styleSize=0,siblingWork=0,subtreeWork=0
  function visit(n:Element,depth:number){
    if(depth>160 || ++nodes>80000)throw Error('Page structure too large')
    // A node occurs in exactly one subtree for each of its ancestors.
    subtreeWork+=depth+1
    if(n.name && n.attribs){
      if(++count>30000)throw Error('Too many elements')
      if(n.attribs.id)ids.set(n.attribs.id,ids.has(n.attribs.id)?undefined:n)
      if(n.attribs['aria-expanded']==='false' && n.attribs['aria-controls'] &&
          (n.name==='button' || n.attribs.role==='button') && !('disabled' in n.attribs) && n.attribs['aria-disabled']!=='true')controls.push(n)
      if(n.name==='style')styles.push(n)
      if(n.name==='main'||n.attribs.role==='main')mains.push(n)
      if(n.name==='article')articles.push(n)
      if(n.name==='body')body=n
      styleSize+=n.attribs.style?.length??0
    }
    if(n.children){
      siblingWork+=n.children.length**2
      for(const child of n.children)visit(child,depth+1)
    }
  }
  visit(tree,0)
  return {ids,controls,styles,mains,articles,body,count,styleSize,siblingWork,subtreeWork}
}
function suppressed(tree:Element,index:ReturnType<typeof indexTree>){
  const hidden=new Set<Element>(),rules=new Set<string>()
  let ruleCount=0,concealing=0,cost=0
  const maxStyle=1024*1024
  if(index.styleSize>maxStyle)throw Error('Too much inline CSS')
  for(const style of index.styles){
    const css=style.children.map(n=>n.data??'').join('')
    if((index.styleSize+=css.length)>maxStyle)throw Error('Too much CSS')
    if(!css.trim())continue
    const sheet=parseCss(css,{parseValue:false})
    walkCss(sheet,{visit:'Rule',enter(rule:Css){
      if(++ruleCount>4096)throw Error('Too many CSS rules')
      if(rule.prelude?.type==='SelectorList' && conceals(rule.block)){
        if(++concealing>1536)throw Error('Too many hiding rules')
        for(const s of rule.prelude.children){
          const selector=cssText(s,{})
          // Pseudo-elements do not hide the element's own text.
          if(selector.includes('::') || /:(?:before|after|first-line|first-letter)$/i.test(selector) || rules.has(selector))continue
          // Relational and sibling selectors can scan a subtree per match.
          const relational=selector.match(/:has\(/gi)?.length??0
          const visits=relational>1?index.count**2:relational?index.subtreeWork+index.siblingWork:
            /:nth-|[+~]/i.test(selector)?index.siblingWork:index.count
          cost+=visits*(1+(selector.match(/[ >:(]/g)?.length??0))
          if(selector.length>=512 || cost>2000000)throw Error('CSS selection too expensive')
          rules.add(selector)
        }
      }
    }})
  }
  for(const selector of rules){
    try{for(const n of selectAll(selector,tree,{}))hidden.add(n)}catch{ /* unsupported browser pseudo-class */ }
  }
  const checked=new Map<Element,boolean>(),disclosures=new Set<Element>()
  const skipNode=(n:Element,control=false)=>{
    const a=n.attribs
    const revealed=disclosures.has(n)
    const style=revealed?a.style?.replace(/(?:^|;)\s*display\s*:\s*none\s*(?:!important)?\s*(?=;|$)/gi,';'):a.style
    return !!(hidden.has(n) || (!control && discard.test(n.name)) || !revealed && 'hidden' in a || 'inert' in a ||
      !revealed && 'aria-hidden' in a && a['aria-hidden'].trim().toLowerCase()!=='false' ||
      hiddenClass.test([a.id,a.class,a.role].join(' ')) || reader.test([a.id,a.class,a.role].join(' ')) ||
      style && (style.includes('\\') || conceals(parseCss(style,{context:'declarationList',parseValue:false}))))
  }
  // Only a visible, usable disclosure control can explain a collapsed
  // target. Hidden ancestors and descendants keep their own exclusions.
  for(const control of index.controls){
    const target=index.ids.get(control.attribs['aria-controls'])
    if(!target || skipNode(control,true) || !control.children.some(c=>c.type==='text' && c.data?.trim()) && !control.attribs['aria-label'])continue
    let visible=true
    for(let parent=control.parent;parent?.name;parent=parent.parent){
      if(parent===target || skipNode(parent)){visible=false;break}
    }
    if(visible)disclosures.add(target)
  }
  const skip=(n:Element)=>{
    if(n.name==='details'){
      const summary=n.children.find(c=>c.name==='summary')
      if(!summary || skipNode(summary) || !summary.children.some(c=>c.type==='text' && c.data?.trim()) && !summary.attribs['aria-label'])return true
    }
    if(checked.has(n))return checked.get(n)
    const skip=skipNode(n)
    checked.set(n,!!skip)
    return skip
  }
  return {skip,disclosures}
}

// The page's own title, for a link label only. It is never evidence and never
// goes to an advisor. "Site: Page" when the page names its site.
export function pageTitle(html:string,address:string){
  const from=html.search(/<head[\s>]/i),end=html.search(/<\/head>|<body[\s>]/i)
  const head=html.slice(Math.max(0,from),end>0?end:200000).slice(0,400000).replace(/<(script|style|svg|noscript)\b[\s\S]*?<\/\1>/gi,'')
  const metas=(head.match(/<meta\b[^>]*>/gi)??[]).map(tag=>{
    const attribute=(name:string)=>{const m=new RegExp('\\s'+name+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')','i').exec(tag);return m?.[1]??m?.[2]??''}
    return {key:(attribute('property') || attribute('name')).toLowerCase(),value:attribute('content')}
  })
  const read=(s='')=>compact(decodeHTML(s.replace(/<\/?[a-z][^>]*>/gi,'')).replace(/[\p{Cc}\p{Cf}<>[\]]/gu,' '))
  const meta=(key:string)=>read(metas.find(m=>m.key===key && m.value)?.value)
  const full=read(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1]) || meta('og:title')
  const key=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
  const host=new URL(address).hostname.replace(/^www\./,''),names=host.split('.').map(key)
  // A title usually ends or starts with the site's name: the name in its
  // address, a longer or shorter form of it, or its initials.
  const own=(s:string)=>{
    const k=key(s),initials=key(s.split(/\s+/).map(w=>w[0]).join(''))
    return !!k && (k===key(host) || k===key(meta('og:site_name')) ||
      names.slice(0,-1).some(n=>n===k || n===initials || n.length>4 && k.startsWith(n) && !s.includes(':') || k.length>2 && n.startsWith(k)))
  }
  const lead=/^([^:]{2,24}): (.+)$/.exec(full)
  const parts=lead && own(lead[1])?[lead[1],lead[2]]:full.split(/\s+[|·•—–-]\s+|\s*\|\s*/).filter(Boolean)
  const named=parts.find(own),rest=parts.filter(p=>p!==named),longest=rest.reduce((a,b)=>b.length>a.length?b:a,'')
  // A long organisation name leaves no room for the page, so its address stands in.
  const site=[named,meta('og:site_name')].find(s=>s && s.length<=24) ?? host
  const page=named?rest.find(p=>!own(p)) ?? longest:longest
  const label=page?site+': '+page:site
  if(secretKind(full) || secretKind(label))return host
  if(label.length<=80)return label
  const cut=label.slice(0,79)
  return cut.slice(0,Math.max(cut.lastIndexOf(' '),40)).replace(/[\s,;:.–—-]+$/,'')+'…'
}
export function blocksOf(html:string,main=true):Block[]{
  return bounded(()=>parseBlocks(html,main),[])
}
function parseBlocks(html:string,main:boolean):Block[]{
    // Cheap upper bound on markup before constructing a DOM. Counts less-than
    // signs in scripts too, conservatively. The parsed tree is checked below.
    let tags=0
    for(let i=html.indexOf('<');i>=0;i=html.indexOf('<',i+1))if(++tags>60000)return []
    const tree:Element=htmlTree(html)
    const index=indexTree(tree)
    const {skip,disclosures}=suppressed(tree,index)
    const blocks:Block[]=[],headings:string[]=[]
    let edge=false,collapsed=false,buf='',hasText=false,quoted=false,tainted=false,headers='',columns=0,heading='',kind:Block['kind']='paragraph'
    const clean=()=>{const text=compact(buf);buf='';hasText=false;return text}
    const flush=()=>{
      const text=clean()
      if(text){
        if(blocks.length>=8192 || heading && text.length>4000)throw Error('Too much context')
        blocks.push({text,kind,...(collapsed?{collapsed:true as const}:{}),heading:headings.filter(Boolean).join(' / '),quoted,...(tainted || kind==='code' || kind==='caption'?{excluded:true}:{})})
        if(heading && !quoted && !tainted){headings.length=Number(heading[1]);headings[headings.length-1]=text}
      }
      quoted=tainted=false
    }
    function walk(n:Element,depth=0,quote=false,inRow=false){
      if(depth>160)throw Error('Too deeply nested')
      if(n.type==='text'){
        // Two elements can hold a price and its “per month” with only styling
        // between them. Keep the figure and the word apart. “10th” stays whole.
        if(edge && /[\d%]$/.test(buf) && /^\p{L}{3}/u.test(n.data??''))buf+=' '
        edge=false
        buf+=n.data;if(n.data?.trim()){hasText=true;if(quote)quoted=true}return
      }
      if(!n.name || !n.attribs)return
      edge=true
      const tag=n.name,block=boundary.test(tag) || disclosures.has(n)
      if(skip(n)){
        if(inRow || !block && (hasText || n.parent?.name==='p' || n.parent?.name==='li'))tainted=true
        else if(block)flush()
        return
      }
      if(block && !inRow)flush()
      if(block && inRow)buf+=' '
      const old=kind,prior=heading,previous=collapsed
      if(disclosures.has(n) || tag==='details' && !('open' in n.attribs))collapsed=true
      if(/^h[1-6]$/.test(tag)){heading=tag;kind='heading'}
      else if(tag==='summary')kind='heading'
      else if(tag==='li')kind='list'
      else if(tag==='figcaption'||tag==='caption'||tag==='figure')kind='caption'
      else if(tag==='pre')kind='code'
      if(tag==='table')headers=''
      const q=quote || tag==='q' || tag==='blockquote'
      if(tag==='tr' && !inRow){
        const cells=n.children.filter(c=>c.name==='td'||c.name==='th')
        const isHeader=cells.every(c=>c.name==='th')
        const text=cells.map(c=>{
          if(c.attribs.rowspan || c.attribs.colspan)tainted=true
          walk(c,depth+1,q,true)
          return clean()
        }).join(' | ')
        if(blocks.length>=8192 || isHeader && text.length>4000)throw Error('Table too large')
        if(isHeader){headers=quoted||tainted?'':text;columns=headers.split(' | ').length}
        if(text)blocks.push({kind:'table',text,...(collapsed?{collapsed:true as const}:{}),heading:[...headings,isHeader?'':headers].filter(Boolean).join(' / '),
          quoted,excluded:!!(tainted || isHeader || !headers || columns!==cells.length || old==='caption')})
        quoted=tainted=false
      }else{
        if(inRow && tag==='table')tainted=true
        for(const c of n.children)walk(c,depth+1,q,inRow)
        edge=true
      }
      if(block && !inRow)flush()
      kind=old;heading=prior;collapsed=previous
    }
    const visible=(n:Element)=>{for(let p:Element|undefined=n;p?.name;p=p.parent)if(skip(p))return false;return true}
    const mainNodes=main?index.mains.filter(visible):[]
    const articles=main?index.articles.filter(visible):[]
    const root=mainNodes.length===1?mainNodes[0]:articles.length===1?articles[0]:index.body
    if(root){
      for(let n=root.parent;n?.name;n=n.parent){
        if(disclosures.has(n) || n.name==='details' && !('open' in n.attribs))collapsed=true
      }
      walk(root)
    }
    flush()
    return blocks
}
// Conservative text/markdown subset. One complete paragraph/list item,
// with its heading path. Reject raw HTML, code, quotations and lazy
// continuations rather than reinterpreting them as the author's prose.
function markdown(raw:string):Block[]{
  if(/<(?!br>|\/?sub>)|^\s*(?:\x60{3}|~{3}|>)|^\x20{4}|^\t|~~/im.test(raw))return []
  const out:Block[]=[],head:string[]=[]
  const lines=raw.split(/\r?\n/,8193)
  if(lines.length>8192)return []
  for(let i=0;i<lines.length;i++){
    const line=lines[i].trim()
    if(!line || /^-{3,}$/.test(line))continue
    const title=/^(#{1,6}) (.+)$/.exec(line)
    if(title){head.length=title[1].length-1;head.push(title[2]);continue}
    const bullet=/^[-+*] /.test(line)
    const value=bullet?line.slice(2):line
    const text=compact(value.replace(/^\*([^*]+)\*$/,'$1'))
    const joined=!bullet && !!(lines[i-1]?.trim() || lines[i+1]?.trim())
    const unsafe=joined || /[|<>\x60*_\[\]~\\]/.test(text)
    out.push({kind:bullet?'list':'paragraph',text,heading:head.join(' / '),quoted:false,...(unsafe?{excluded:true}:{})})
  }
  return out
}
export function documentRead(url:string,raw:string,html:boolean|'markdown'=true,deadline=Infinity):DocumentRead|null{
  return bounded(()=>{
    if(raw.includes('\ufffd') || raw.includes('\0'))return null
    const blocks:Block[]=html==='markdown'?markdown(raw):html?parseBlocks(raw,true):raw.split(/\r?\n/,8193).map(line=>({text:compact(line),heading:'',kind:'paragraph' as const,quoted:/^\s*>/.test(line)}))
    if(blocks.length>8192)return null
    const visible=blocks.filter(b=>b.text)
    const words=visible.filter(b=>!b.quoted && !b.excluded && b.kind!=='heading').map(b=>b.text).join(' ')
    if(words.length<60 || words.split(/\s+/,10).length<10)return null
    const title=html===true?pageTitle(raw,url):''
    return {url,readAt:Date.now(),blocks:visible,...(title?{title}:{})}
  },null,deadline)
}
