// Shared with the phone as plain JS. Model output is always text, never HTML.
function cells(line=''){
  return line.trim().replace(/^\||(?<!\\)\|$/g,'').split(/(?<!\\)\|/).map(cell=>cell.trim().replace(/\\\|/g,'|'))
}
export function tableAt(lines=[''],index=0){
  const first=lines[index],bar=lines[index+1]
  if(!first?.includes('|') || !bar?.includes('|')) return
  const header=cells(first),divider=cells(bar)
  if(header.length<2 || !header.every(Boolean) || divider.length!==header.length || !divider.every(c=>/^:?-{3,}:?$/.test(c))) return
  const rows=[]
  let end=index+2
  while(lines[end]?.includes('|')){
    const row=cells(lines[end])
    if(row.length!==header.length) break
    rows.push(row)
    end++
  }
  return {header,rows,end}
}

export function sourceLines(text=''){
  // Never replace a URL with just its label. The desktop link retains the
  // exact target and the paired phone prints the full selectable address.
  return text.replace(/^(GitHub(?: release)?( v\d+\.\d+\.\d+)?|Undated catalog|Orca catalog), (read )?([A-Z][a-z]+) (\d{1,2}(?:, \d{4})?)\s*[—–-]\s*(https:\/\/[^\s()<>]+)$/gmi,
    (_,name,version,read,month,day,url)=>(/^github/i.test(name)?'GitHub release'+(version||''):'Orca catalog')+', '+(read||'')+month.slice(0,3)+' '+day+' [link]('+url+')')
}
export function renderBlocks(parent=document.createElement('section'),text='',inline=(node=document.createElement('section'),value='')=>node.append(value)){
  const lines=sourceLines(text).split(/\r?\n/)
  const marker=/^\s*(?:([-*+•])|(\d{1,3})[.)])\s+(.+)$/
  for(let i=0;i<lines.length;){
    const table=tableAt(lines,i)
    if(table){
      const wrap=document.createElement('section'),grid=document.createElement('table')
      wrap.className='replyTable'
      wrap.tabIndex=0
      wrap.setAttribute('aria-label','Comparison table')
      const head=grid.createTHead().insertRow()
      for(const value of table.header){
        const th=document.createElement('th')
        th.scope='col'
        inline(th,value)
        head.append(th)
      }
      const body=grid.createTBody()
      for(const values of table.rows){
        const row=body.insertRow()
        for(const value of values) inline(row.insertCell(),value)
      }
      wrap.append(grid)
      parent.append(wrap)
      i=table.end
      continue
    }
    const item=marker.exec(lines[i])
    if(item){
      const list=item[2]?document.createElement('ol'):document.createElement('ul')
      list.className='replyList'
      if(item[2]) list.setAttribute('start',item[2])
      while(i<lines.length){
        const match=marker.exec(lines[i])
        if(!match || !!match[2]!==!!item[2]) break
        const li=document.createElement('li')
        inline(li,match[3])
        list.append(li)
        i++
        while(i<lines.length && /^\s{2,}\S/.test(lines[i]) && !marker.test(lines[i]) && !tableAt(lines,i))
          inline(li,'\n'+lines[i++].trim())
      }
      parent.append(list)
      continue
    }
    const start=i++
    while(i<lines.length && !marker.test(lines[i]) && !tableAt(lines,i)) i++
    const chunk=lines.slice(start,i).join('\n')
    if(chunk) inline(parent,chunk)
  }
  return parent
}
