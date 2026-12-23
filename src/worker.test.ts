import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { mock } from 'node:test'
import { execute, parseOutput } from './providers.ts'
import { apiIds, ids, maxPrompt, maxReply, names, promptLimit } from './protocol.ts'
import * as main from './worker.ts'
import { pasteText } from './paste.ts'

test('desktop paste reads only on request and drops cancelled, oversized or failed reads',async()=>{
  let calls=0
  const ac=new AbortController()
  const read=async()=>{calls++;return 'Two lines\r\n🌀'}
  assert.deepEqual(await pasteText('other',ac.signal,read),{})
  assert.equal(calls,0)
  assert.deepEqual(await pasteText('roundtable',ac.signal,read),{text:'Two lines\r\n🌀'})
  assert.deepEqual(await pasteText('roundtable',ac.signal,async()=>'x'.repeat(16001)),{})
  assert.deepEqual(await pasteText('roundtable',ac.signal,async()=>{throw Error('private')}),{})
  assert.deepEqual(await pasteText('roundtable',ac.signal,async()=>{ac.abort();return 'stale'}),{})
  assert.deepEqual(await pasteText('roundtable',ac.signal,read),{})
  assert.equal(calls,1)
})

test('DeepSeek saves verified credentials only with OS protection and forgets them on removal', async () => {
  const host = mockHost({ results: { 'secrets.protection': { status: 'unavailable' } } })
  const worker = await mountWorker(main, { host })
  const apiKey = 'dummy-deepseek-test'
  const network = mock.method(globalThis, 'fetch', async () => Response.json({data:[]}))
  try {
    assert.ok((await worker.request('room.connect', {apiKey})).error)
    assert.equal(network.mock.callCount(), 0)
    assert.deepEqual(host.data().secrets, {})
    host.respond('secrets.protection', { status: 'os-keyring' })
    network.mock.mockImplementationOnce(async () => new Response('private', {status:401}))
    assert.ok((await worker.request('room.connect', {apiKey})).error)
    assert.deepEqual(host.data().secrets, {})
    assert.deepEqual(await worker.request('room.connect', {apiKey}), {})
    assert.equal(host.data().secrets['deepseek-api-key'], apiKey)
    assert.ok((await worker.request('room.agents')).includes('deepseek'))
    assert.deepEqual(host.data().storage, {})
    assert.ok(!JSON.stringify(worker.logs).includes(apiKey))
    assert.deepEqual(await worker.request('room.disconnect'), {})
    assert.deepEqual(host.data().secrets, {})
    assert.ok(!(await worker.request('room.agents')).includes('deepseek'))
    assert.ok('error' in await worker.request('room.reply', { agent:'deepseek', prompt:'hello' }))
    assert.equal(network.mock.callCount(), 2)
    assert.deepEqual(worker.refusals, [])
  } finally {
    network.mock.restore()
    await worker.deactivate()
  }
})

test('failed removal names the requested API provider', async () => {
  const host = mockHost({results:{'secrets.delete':()=>{throw Error('storage unavailable')}}})
  const worker = await mountWorker(main,{host})
  try {
    for(const agent of apiIds){
      const result = await worker.request('room.disconnect',{agent})
      assert.equal(result.error,'Could not remove the '+names[agent]+' key. Try again.')
    }
  } finally { await worker.deactivate() }
})

test('worker reports detected providers and rejects arbitrary commands or oversized input', async () => {
  const worker = await mountWorker(main)
  const agents = await worker.request('room.agents')
  assert.ok(agents.every(id => ids.includes(id)))
  for (const turn of [{ agent: 'unknown', prompt: 'Hello' }, { agent: 'codex', prompt: 'x'.repeat(promptLimit('codex') + 1) }, { agent: 'kimi', prompt: 'x'.repeat(maxPrompt + 1) }]) {
    const answer = await worker.request('room.reply', turn as { agent: 'codex'; prompt: string })
    assert.ok('error' in answer)
  }
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('a local stand-in receives Unicode and shell punctuation verbatim over stdin', async () => {
  const prompt = 'line 1\nline 2 <idea> & "🌀" | %test%'
  const command = { file: process.execPath, args: ['-e', 'process.stdin.pipe(process.stdout)'] }
  const answer = await execute('claude', command, prompt, new AbortController().signal)
  assert.deepEqual(answer, { text: prompt })
})

test('nonzero exit and timeout are handled without copying diagnostics into the room', async () => {
  const file = process.execPath
  const signal = new AbortController().signal
  const answer = await execute('codex', { file, args: ['-e', 'console.error("private 429");process.exit(1)'] }, 'test', signal)
  assert.ok('error' in answer)
  assert.match(answer.error, /Usage limit/)
  assert.ok(!answer.error.includes('private'))
  const timeout = await execute('codex', { file, args: ['-e', 'setTimeout(()=>{},5000)'] }, 'test', signal, 100)
  assert.ok('error' in timeout)
  assert.match(timeout.error, /timed out/)
})

test('provider adapters parse plain text and Gemini JSON and cap oversized replies', () => {
  assert.deepEqual(parseOutput('gemini', '{"response":"hello","stats":{}}'), { text: 'hello' })
  assert.ok('error' in parseOutput('gemini', 'bad json'))
  assert.ok('error' in parseOutput('claude', '  '))
  const answer = parseOutput('codex', 'x'.repeat(maxReply + 10))
  assert.ok('text' in answer && answer.text.length <= maxReply)
})
