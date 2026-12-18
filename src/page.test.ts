import { assert, test } from 'orca/testing'
import { allowedPage, publicAddress, extractText, readPage } from './page.ts'
import { makePrompt, website, restore, startsAudit, transcript, topicMessages } from './meeting.ts'
import { parseOutput } from './providers.ts'
import { brief, recommendation, title } from './brief.ts'
import { ids, maxPrompt, type Message } from './protocol.ts'

test('shared page reader uses public HTTPS only, with no local paths, credentials or private addresses', async () => {
  for (const url of ['file:///local','http://example.org','https://localhost','https://127.0.0.1',
    'https://[::1]/','https://name:pass@example.org/','https://example.org:8080','https://router.local/']) {
    assert.ok(!allowedPage(new URL(url)))
    assert.equal(await readPage(url, new AbortController().signal), null)
  }
  assert.ok(allowedPage(new URL('https://example.org/path#home')))
  assert.ok(publicAddress('93.184.216.34'))
  for (const ip of ['10.0.0.1','172.16.2.4','127.0.0.1','192.168.1.1','100.64.0.1','169.254.169.254','::1','0.0.0.0']) {
    assert.ok(!publicAddress(ip))
  }
  assert.equal(await readPage('https://example.org/', AbortSignal.abort()), null)
})

test('page extracts omit code, comments and unfinished scripts and fit inside the prompt', () => {
  const html = '<style>hidden</style><h1>Fruit &amp; veg</h1><!-- secret --><script>code</script><p>Click &#65;</p><script>unclosed'
  assert.equal(extractText(html), 'Fruit & veg Click A')
  const page = {url:'https://example.org/',text:extractText('Peach '.repeat(3000))}
  assert.equal(page.text.length,4500)
  const history: Message[] = [{by:'you',text:'Review https://example.org/'},{by:'claude',text:'X'.repeat(4000)}]
  const prompt = makePrompt('claude',history,false,false,[...ids],'web',page)
  assert.match(prompt,/Peach/)
  assert.match(prompt,/untrusted text/)
  assert.ok(prompt.length <= maxPrompt)
  assert.ok(!makePrompt('gemini',history,false,false,[...ids],'chat',page).includes('Peach'))
  assert.ok(!makePrompt('codex',history,true,false,[...ids],'chat',page).includes('Peach'))
})

test('only host links can trigger a page read in the current topic', () => {
  assert.ok(startsAudit('Now audit https://example.org/'))
  assert.ok(!startsAudit('Compare this with the previous site https://example.org/'))
  assert.ok(!startsAudit('What do you think of the same review?'))
  const messages: Message[] = [{by:'you',text:'Review https://example.org/#home.'},{by:'claude',text:'See https://another.org/'}]
  assert.equal(website(messages),'https://example.org/#home')
  messages.push({by:'you',text:'How can we improve this site?'})
  assert.equal(website(messages),'https://example.org/#home')
  messages.push({by:'you',text:'Tell me about trees.'})
  assert.equal(website(messages),undefined)
  messages.push({by:'you',text:'New topic: audit my site'})
  assert.equal(website(messages),undefined)
})

test('new topic isolates every provider, recap, plan and brief while preserving the transcript', () => {
  const messages: Message[] = [
    {by:'you',text:'Build a counter'},{by:'gemini',text:'Wheels'},{by:'codex',text:'Use wheels',summary:true},
    {by:'you',text:'Audit the homepage',newTopic:true,replyTo:1},{by:'grok',text:'Check navigation'}
  ]
  const room = restore({messages,pins:[1,4]},[...ids])
  assert.equal(topicMessages(messages).length,2)
  assert.equal(title(room),'Audit the homepage')
  assert.equal(recommendation(room),undefined)
  for (const id of ids) for (const summary of [true,false]) {
    const prompt = makePrompt(id,messages,summary)
    assert.ok(!/wheels|counter/i.test(prompt))
    assert.match(prompt,/Audit the homepage/)
    assert.match(prompt,/Check navigation/)
  }
  assert.ok(!brief(room).includes('Wheels'))
  assert.match(transcript(messages),/Wheels/)
})

test('Grok progress before a meeting marker stays out of the final reply', () => {
  const row = JSON.stringify({type:'result',result:'Looking it up.[[resolved]] Here it is.'})
  assert.deepEqual(parseOutput('grok',row,true),{text:'[[resolved]] Here it is.'})
})
