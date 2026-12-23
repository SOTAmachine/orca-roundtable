# Nexus changes

## [0.1.9](https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.1.9) · December 22, 2026

**One direct answer, facts you can check and advisors who review each other.** Your meetings, notes, saved boards and chairman connection carry over.

- **A direct answer card.** Every meeting format ends with one card. In an Adaptive debate it is the headline, the full combined answer in short labelled groups with no word limit, and one first step. Otherwise it is the answer, two short reasons, when to choose differently and one first step. If the advisors disagree on something that matters, the card still gives the best answer and says so in one line. After an Adaptive debate, **Details** has the short reasons, when to choose differently, a line if the evidence is weak, and any point that was left out and why.
- **Checked facts with links.** The card lists up to three facts under **Checked**, each with a link to the public page or record Nexus read for your question. A page can be wrong, so follow the link when it matters. A price or date that only the advisors state is credited to them and is never shown as Checked.
- **Blind peer review.** After the first answers, each advisor reviews the others as Answer A, B and C, without names and never their own. They say what each answer adds, where the answers conflict and what is missing, so the final answer fills the gaps. You still see who wrote what. The number of requests is unchanged.
- **Adaptive debate** is the default format. Start shows the request and time limit first, for example up to 16 requests in 10 active minutes for two advisors. Fixed **Debate** and **Open chat** remain.
- **Automatic status.** The status beside the meeting title is set by Nexus: **Discussing**, **Checking facts**, **Needs you** or **Done**, on desktop and phone. It replaces the status menu. Statuses saved by older versions stay in the record.
- **People is now Advisors.** The panel lists Atlas as **Chair**.
- **Archive button.** **Archive** sits beside **Meeting history** and becomes **Reopen** for an archived meeting.
- **Saving fixes.** Long meetings now save and archive. If a save fails, a separate warning shows the error and you can keep typing. **Export** includes the meeting and its final card.
- **Sending a plan needs your approval.** In **Plan**, choose **Review & send to agent**. Check or edit the plan, its sources and the recipient, then approve. An edited plan is marked **Edited by you** and needs a new approval. One approval covers one send. **Mark ready only** approves without sending.
- **Notes while a meeting runs.** A message you type during an Adaptive meeting is saved as **Your note** and passed to the steps that follow. It adds no request and does not end the meeting.
- **Web search is on by default.** Turn it off with **Chat only**, the access switch or an instruction in your own words, such as “don’t use the web”. Recognizing such phrases is best effort, so check the visible web setting. **Turn web search back on** reverses it in one click.
- **Your words arrive as written.** Nexus passes on what you type, what each AI writes and any project background exactly as written, so do not type what the AI companies should not see. An advisor may include what you typed in a web search. Only the short search Nexus itself sends leaves out what looks like a password, key, user name, phone or ID number, email, address or file path. It works from patterns, can miss things, and is not made if no terms are left.
- **New look.** Replies are plain flowing text under a small name and are written in word by word as they arrive. Click, tap or press a key to show the whole reply. On desktop the panel follows your Orca theme.
- **Phone page.** The phone shows the same status, answer card and web search state as the desktop. You can add notes to a running Adaptive meeting. The phone refuses a control pressed before the meeting changed and a message that would end a running meeting. **Sources** lists the pages behind a checked answer. In Orca’s phone app, each tap on a dropdown now picks its next choice, the status is right as soon as you share a meeting, and buttons that need the desktop are hidden or switched off when the connection is lost. To type, tap the field and then the keyboard icon in Orca’s bottom bar.
- **Easier first setup.** Pick any of your own Orca bots as chairman from a list, or create a new one. If you type the name of a bot you already have, Nexus offers to use it. Closing setup halfway, or Orca’s New bot window not opening, no longer leaves you stuck. If an advisor is missing or signed out, the desktop says so and what to do. The phone tells you when fewer than two advisors are ready. A chairman you already connected stays connected.
- **Starting and reopening.** A meeting that was running when Nexus closed is shown as stopped. Nothing resumes or sends by itself. Paused time does not count against the meeting’s time limit.

The plugin ID, permissions and saved data are unchanged. No new permissions are required. Nexus now bundles open-source HTML and CSS parsers to read public pages. Their licences are in [src/vendor/NOTICE.txt](src/vendor/NOTICE.txt). Checked on Windows with automated tests and local fixtures. Earlier builds of this version were also tried in live meetings on one Windows computer.

## [0.1.8](https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.1.8) · December 19, 2026

**Review a plan before sending it to an existing Orca chat.** Changing a meeting status never starts work.

- Chat and Plan explain each status. **Awaiting your input** shows the current chair question with **Reply in Chat**, or explains that no question was recorded.
- On desktop, choose **Ready for execution** to review, cancel or **Mark ready only**. You can reopen the review from **Plan → Review & send to agent**.
- Select an idle chat in a local Git workspace, edit the request and confirm the destination. Only **Send to agent** sends it. This can start paid work under that chat’s permissions.
- **Sent** means Orca accepted the request. Check the receiving chat for progress and results. If delivery is uncertain, check there first. Nexus blocks repeat sends of the same plan and never retries automatically.

Project handoff still offers Copy and Save Markdown. The existing plugin ID, data, chairman connection and permissions carry over.

## [0.1.7](https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.1.7) · December 19, 2026

**Parallax is now Nexus.** Your meetings, notes, saved boards and chairman connection carry over when you update the existing plugin.

- Choose **Open Nexus** in the status bar or command palette. The cyan and violet X marks the desktop panel and phone views.
- On a paired phone, choose **Nexus · Start** or **Nexus · Mobile** in the workspace sidebar.
- You can check pending chair replies from Parallax and Roundtable without sending the question again. Previously linked chairs keep their identities.

The plugin ID remains `sotamachine.roundtable`. No new permissions are required.

## [0.1.6](https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.1.6) · December 19, 2026

**Roundtable is now Parallax.** Update your existing plugin to keep your meetings, notes, saved boards and chairman connection.

- **Desktop** · Choose **Open Parallax** in the status bar or command palette.
- **Phone** · Look for **Parallax · Start** or **Parallax · Mobile** in the paired workspace.
- **Meeting setup** · Choose advisors right after entering your question. The same navy and cyan design carries through to the phone.
- **Chat and Plan** · Hover over a reply or focus it with the keyboard to reveal its actions. Touch devices keep them visible. The decision brief highlights the next action.
- **Debate** · Advisors get shorter directions. When replies exceed the chair’s reading limit, Parallax keeps short replies intact where possible and shares remaining space among longer replies. Full messages stay in chat and exports.
- **Usage** · Desktop Plan shows which attempts reported costs and tokens. Missing prices stay unknown and estimates appear separately.
- **Recovery and history** · Retry individual replies, check an outstanding chair response and rename archived meetings. Deleting an archive requires confirmation.

The GitHub repository and Orca plugin ID still use `roundtable`. No new plugin permissions are required.

## [0.1.5](https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.1.5) · December 19, 2026

**Get an update notice between meetings.** Starting with v0.1.5, the desktop panel checks Orca’s community catalog once a day. You can see your installed version under **People**.

- **What’s new** opens the release notes for the offered version.
- **Update in Orca** opens Roundtable’s plugin page. Orca handles installation and any permission review.
- **Later** hides the reminder for that version for 24 hours. The notice also stays hidden during discussions, dictation and phone sharing.

**On v0.1.4 or earlier?** Open **Settings → Plugins → Updates** in desktop Orca to check for v0.1.5. Earlier versions can’t show this reminder.

## [0.1.4](https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.1.4) · December 19, 2026

**Start a meeting from your paired phone.** Keep your computer awake with Orca connected.

- **Read faster.** Focus Mode is on for everyone by default. Advisors lead with the answer and separate objections from next steps.
- **Keep decisions.** Save boards, search meeting history and turn a decision into a project handoff.
- **Edit before sending.** Dictate on Windows or right-click to copy a passage, paste text or copy a whole reply.
- **Recover a discussion.** Retry the chairman’s reply without asking every advisor again. Retrying a phone message also checks for duplicates.

**To start from your phone**, enable **Mobile → Enable phone start** on desktop. Anyone controlling the Start tab can use your advisor quota and read notes in the new meeting.

## [0.1.3](https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.1.3) · December 18, 2026

**Join an existing meeting from a paired phone.** Enable replies on desktop to send a message or mention an advisor. Your desktop draft stays in place.

## [0.1.2](https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.1.2) · December 18, 2026

**Open Roundtable from the status bar or command palette.** Search for **Open Roundtable** in an Orca workspace.

## [0.1.1](https://github.com/SOTAmachine/orca-roundtable/releases/tag/v0.1.1) · December 18, 2026

**Follow the discussion on your phone.** The read-only view includes chat, notes and the plan. This release also added foldable layouts and DeepSeek Free through OpenCode.

## [0.1.0](https://github.com/SOTAmachine/orca-roundtable/tree/v0.1.0) · December 18, 2026

**Bring multiple AI advisors into one Orca panel.** Compare independent answers, challenge assumptions and ask an optional chairman for a recommendation.
