// What the automatic search may hold, and the web search line on a phone.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { publicGoal, researcherTurn } from './research.ts'
import { secretKind } from './outgoing.ts'
import { restore, webBack, webOffLine, webOnLine, type Room } from './meeting.ts'
import { composer, mobileView } from './mobile.ts'
import { phoneControls, type Message } from './protocol.ts'

const trial='Is next week a good time for the reading room to update Nexus, its discussion plugin for Orca, to its newest stable release? Weigh the official SOTAmachine/orca-roundtable GitHub release against the Orca community catalog, then say update or wait. Give dates for your sources and name the gaps. No action needed.'
const ask='Latest Ubuntu release notes for my laptop? '

test('S1 secret-looking content is recognized and never stops the automatic search',()=>{
  const held:[string,string][]=[
    ['My key is sk-test1234567890abcd','a password or key'],
    ['Use ghp_abcdefgh12345678 for the check','a password or key'],
    ['github_pat_11ABCDEFG0123456789 is the token','a password or key'],
    ['AKIAABCDEFGHIJKLMNOP is our key id','a password or key'],
    ['xoxb-1234567890-abcdef','a password or key'],
    ['Authorization: Bearer abcdefghijklmnop123456','a password or key'],
    ['password=hunter2','a password or key'],
    ['The password: correct-horse','a password or key'],
    ['api_key = 12345abcde','a password or key'],
    ['token=ABC','a password or key'],
    ['-----BEGIN RSA PRIVATE KEY-----','a password or key'],
    ['secret=9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08','a password or key'],
    ['Mail me at fixture.user+work@example.org','an email address'],
    ['Call +1 415 555 0100','a phone number'],
    ['My number is 415-555-0100.','a phone number'],
    ['Phone (415) 555-0100','a phone number'],
    ['See C:\\Users\\Fixture\\notes.txt','a file path or user name'],
    ['See D:/work/plan.md','a file path or user name'],
    ['See \\\\server\\share\\plan.md','a file path or user name'],
    ['See /home/fixture/notes.txt','a file path or user name'],
    ['See /Users/fixture/notes.txt','a file path or user name'],
    ['See ~/notes/plan.md','a file path or user name'],
    ['username: fixtureuser','a file path or user name'],
    ['login=fixtureuser','a file path or user name']
  ]
  for(const [text,kind] of held) for(const input of [ask+text,text+'. '+ask]){
    assert.equal(secretKind(input),kind,input)
    // The fixed public lookup. The secret-looking part is never in it.
    assert.equal(publicGoal(input)?.query,'Ubuntu latest stable release notes upgrade compatibility',input)
  }
})

test('S1 ordinary words never hold a search: private, internal, confidential, security, password, token, customer',()=>{
  const ordinary=[trial,
    // The earlier misfire: the public repository name and a plain upgrade question read as possibly private.
    'Should we upgrade the Orca Meeting Plugin to its latest stable release? Check SOTAmachine/orca-roundtable.',
    'Should we upgrade the internal security tooling to the latest Kubernetes release?',
    'Is the latest Ubuntu release safe for our private, confidential customer data?',
    'What are the current Kubernetes security requirements for an internal production cluster?',
    'Is the latest password manager guidance from NIST current?',
    'What are the current token limits and API key rules for the latest models?',
    'Latest React release for our client project and our staging server?',
    'Check the latest Ubuntu release for my account and my employee laptop.',
    'Latest Ubuntu release 24.04.1 on 2026-12-21, about 100 000 installs?',
    'Compare 192.168.1.1 router firmware against the latest official release.',
    'Is version 1.2.3 of Docker current? See https://example.org/docs/page',
    'What is the latest WHO measles guidance for our child?',
    'Latest official guidance for our patient on influenza vaccination?',
    'Is the secret to a good upgrade the latest Ubuntu release?',
    'Is commit 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b in the latest Ubuntu release?',
    'Does the latest Kubernetes release change the and/or operator?',
    'Current WCAG requirements for a self-hosted, non-public intranet?'
  ]
  for(const text of ordinary){
    assert.equal(secretKind(text),undefined,text)
    assert.ok(publicGoal(text),text)
  }
  assert.equal(publicGoal(trial)?.official,true)
})

test('S1 a secret with nothing to look up makes no lookup, and a host restriction in the message itself searches nothing',()=>{
  for(const text of ['My password=hunter2 is weak, right?','Mail fixture@example.org about lunch.','What did we decide? token=ABC'])
    assert.equal(publicGoal(text),undefined,text)
  // The topic's web state decides, not the planner: the researcher gets no turn.
  for(const text of ['Latest Ubuntu release? Do not use the web.','Offline only. Latest Ubuntu release?'])
    assert.equal(researcherTurn(restore({sessionId:'s',people:['codex','claude'],web:true,messages:[{by:'you',text,at:1,dispatch:{people:['codex','claude'],debate:true,access:'web'}}]},['codex','claude']),'codex'),undefined,text)
  // Not restrictions: a plain "no", "without" or "never" no longer stops a lookup.
  for(const text of ['Is there no newer official Ubuntu release?','Can we upgrade Ubuntu without downtime on the latest release?'])
    assert.ok(publicGoal(text),text)
})

const people=['codex','claude'] as const
function room(messages:Message[],extra:Partial<Room>={}){
  return restore({sessionId:'s',people:[...people],web:true,messages,...extra},[...people])
}
const opening=(text:string,extra:Partial<Message>={}):Message=>({by:'you',text,at:1,dispatch:{people:[...people],debate:true,access:'web'},...extra})

test('S2 the lookup runs without a question, and the secret never reaches the researcher',()=>{
  const text=ask+'My key is sk-test1234567890abcd and mail fixture@example.org'
  const turn=researcherTurn(room([opening(text)]),'codex')
  assert.ok(turn)
  assert.equal(turn.prompt.split('\n')[1],'Ubuntu latest stable release notes upgrade compatibility')
  assert.ok(!/sk-test|example\.org|fixture@/.test(turn.prompt))
  // Unknown topic: the host's words are searched with the secret-looking part removed.
  const free=researcherTurn(room([opening('Latest official guidance for Zephyrite? token=ABC')]),'codex')
  assert.equal(free?.prompt.split('\n')[1],'Latest official guidance for Zephyrite?')
})

const note=(text:string):Message=>({by:'you',text,note:'pending',at:2})
const control={send:async()=>true,control:async()=>true}
test('P1 the phone gets the web line, the reminder and the way back, and nothing else new',()=>{
  const plain=room([opening(trial)])
  assert.equal(composer(plain,control).webLine,undefined)
  assert.equal(composer(plain,control).webBack,false)
  const unclear=room([opening(trial),note('Check the local install and update the docs.')])
  assert.equal(composer(unclear,control).webLine,webOnLine)
  assert.equal(composer(unclear,control).webBack,false)
  const off=room([opening(trial),note('Do not use the web. SECRET_NOTE_TEXT')])
  assert.equal(composer(off,control).webLine,webOffLine)
  assert.equal(composer(off,control).webBack,true)
  assert.match(mobileView(off).tools,/^Web search: turned off by your note\./)
  // A view-only phone sees the line and has no control to press.
  const viewOnly=composer(off,{send:async()=>true})
  assert.equal(viewOnly.webLine,webOffLine)
  assert.ok(!('webBack' in viewOnly))
  // The line is one of two fixed sentences. The note's own words are not in it.
  assert.ok(!JSON.stringify([composer(off,control).webLine,mobileView(off).tools]).includes('SECRET_NOTE_TEXT'))
  const back=room([opening(trial),note('Do not use the web.'),webBack(true)])
  assert.equal(composer(back,control).webLine,webOnLine)
  assert.equal(composer(back,control).webBack,false)
  assert.match(mobileView(back).tools,/^Web search: enabled/)
  // Chat only and an archived meeting offer nothing.
  const chat=room([opening(trial),note('Do not use the web.')],{web:false})
  assert.deepEqual([composer(chat,control).webLine,composer(chat,control).webBack],[undefined,false])
  const archived=room([opening(trial),note('Do not use the web.')],{state:'archived'})
  assert.deepEqual([composer(archived,control).webLine,composer(archived,control).webBack],[undefined,false])
})

test('P1 the phone control is the desktop step, refused in Full tools, when stale and in Chat only',()=>{
  assert.ok((phoneControls as readonly string[]).includes('webOn'))
  const panel=readFileSync(new URL('./panel.ts',import.meta.url),'utf8')
  const body=panel.slice(panel.indexOf('async function controlMeeting('))
  const at=body.indexOf("if(action==='webOn'){")
  assert.ok(at>0)
  // Full tools, an archived meeting, an open dialog and unsaved changes are all refused before it.
  for(const earlier of ["if(access.value==='full') return 'tools'","if(meetingState(room)==='archived') return 'changed'","return 'dialog'","if(unsaved) return 'save'"])
    assert.ok(body.indexOf(earlier)>=0 && body.indexOf(earlier)<at,earlier)
  assert.match(body.slice(at,at+260),/if\(!room\.web \|\| webHint\(room\)!==webOffLine \|\| room\.messages\.length>=capacity\) return 'changed'\s+room\.messages\.push\(webBack\(guiding\(\)\)\)/)
  const worker=readFileSync(new URL('./mobile.ts',import.meta.url),'utf8')
  assert.match(worker,/action==='webOn' && \(!currentRoom \|\| !composer\(currentRoom,participation\)\.webBack\)/)
  const page=readFileSync(new URL('./mobile.html',import.meta.url),'utf8')
  assert.match(page,/<p id="webRow" hidden><span id="webLine" role="status"><\/span> <button type="button" id="webBack" class="planControl" hidden>Turn web search back on<\/button><\/p>/)
  assert.match(page,/byId\('webBack'\)\.onclick=\(\)=>control\('webOn'\)/)
})
