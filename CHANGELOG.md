# Nexus changes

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
