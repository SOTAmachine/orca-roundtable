# Nexus

[MIT license](LICENSE) · [Orca directory](https://orca.dev/plugins/SOTAmachine/orca-roundtable) · [Changelog](CHANGELOG.md) · [Third-party notices](src/vendor/NOTICE.txt)

**Nexus was previously called Parallax (v0.1.6) and Roundtable (v0.1.5).** Update the existing plugin to keep your saved meetings, notes, boards and chairman. The repository and plugin ID still use `roundtable`.

A shared advisory board in Orca’s right sidebar. Invite advisors, choose their models and bring a question. Use a structured debate for a decision or open chat for an informal conversation.

![Nexus showing an example discussion and its decision plan](images/plan.png)

*The screenshot uses a fictional meeting. Replies in your own sessions come from the providers you connect.*

## Install

Use Orca 1.4.291 or later. If you already have **Nexus**, **Parallax** or **Roundtable**, [update your existing plugin](#update-nexus). For a new installation, search for **Nexus** in Settings → Plugins or install v0.1.9 from GitHub with the Orca CLI. The community listing can take time to update.

```powershell
orca plugin install SOTAmachine/orca-roundtable@v0.1.9 --json
```

Review the permissions before approving. Nexus runs a trusted Node worker with your account’s access to the machine. It can start local AI tools, contact providers, retrieve public pages, and use Orca’s desktop controls during account and chairman setup. It stores meetings and private notes locally and can save API keys in Orca’s protected secret storage. If you open the mobile view, the worker shares the current discussion, notes and plan with a local Orca browser tab. You can also allow that tab to send messages as you. Your provider usage limits and fees apply. No subscription or model access is included.

Install and sign in to the AI tools you want to use. Start with two available advisors. The optional chairman is an Orca bot, either one you already have or a new one. Development and UI checks were performed on Windows.

## Update Nexus

Orca [updates enabled catalog plugins automatically by default](https://orca.dev/docs/plugins/overview). You can also check manually on desktop.

1. Finish your meeting and save any drafts.
2. Open **Settings → Plugins → Updates**. Select **Refresh catalogs** if the list looks out of date.
3. Find **Nexus** (previously **Parallax** or **Roundtable**) and select **Update** when v0.1.9 appears. If you see **Review update**, check the new permissions before approving.
4. Click **Open Nexus** in the status bar.

Starting with v0.1.5, the desktop panel checks the public Orca community catalog on GitHub at most once every 24 hours. It sends no meeting content, account details or plugin settings. The check uses no advisor quota. If the catalog is unavailable, meetings still work.

**Advisors** shows the installed version. When an update is available, choose **What’s new** to read the release notes, **Later** to defer the notice for 24 hours or **Update in Orca** to open the plugin listing. Nexus never installs an update itself. Orca’s own automatic update setting still applies.

## Open Nexus

Open a workspace in desktop Orca. Click **Open Nexus** in the bottom status bar or search for **Open Nexus** in the command palette. The panel opens in the right sidebar. If you hide the status bar, you can also use **More sidebar tabs → Nexus**. The status bar button keeps the plugin worker available while the plugin is enabled. Opening the panel does not start a meeting or share anything with a phone.

For a community install, you can also open the panel from a terminal.

```powershell
orca plugin open sotamachine.roundtable --panel roundtable
```

## First meeting

1. Open **Nexus** in the right sidebar. Select **+** for a new meeting. Invite at least two available participants. The first two tools that are ready and work without Full tools are selected by default. If a tool is missing or signed out, choose it under **Advisors** or **More providers** to see what to do.
2. Try “How could a neighborhood run a free repair café with three volunteers?” Type **@** in the opening question or chat to see invited advisors. Keep typing to filter, then click a name or use **↑ / ↓** and **Enter** to insert it. **Esc** dismisses the list. Mentions like “@Claude what would you cut first?” invite that advisor to respond first. Everyone can see the message.
3. Press **Start meeting** to begin. In chat, **Enter** sends when the mention menu is closed. **Shift+Enter** inserts a line break. Send a message while the group is thinking to cancel pending replies and restart with your new direction. **Stop** keeps completed debate answers, including those received while paused. Later replies are discarded. Already submitted requests can still finish and count toward usage.
4. Let the advisors finish automatically. Choose **Summarize** for a recap or send a follow-up. Change the lineup when the chat is idle.
5. Use the download icon to export the transcript. Nexus archives the previous discussion, pins and notes locally before starting a replacement meeting. Send or clear your current draft first. If a save fails, **Try again** retries local storage and **Export** includes the discussion, final card, private notes, draft and complete meeting record. Keep the export private. If saving the first message fails, the previous meeting stays open and setup keeps your new question for retry.

Nexus shares one active meeting across workspaces. Use one panel at a time. If two panels try to save the same revision, the first save wins. The other panel warns you and keeps local edits visible. Copy unsaved notes and drafts before reopening Nexus to load the newer meeting. Transcript exports exclude private notes.

## Debate and outcomes

**Adaptive debate** is the initial default on desktop and phone. Each advisor first works independently. Nexus reveals the openings together, then runs an **anonymous peer review**. Each advisor gets the other answers as Answer A, B and C, in a new order for each reviewer and never its own. It says what each adds, what conflicts, what is wrong and what nobody covered. You see whose answer each letter is. Advisors take in your notes and the reviews, add good points they were missing and give their final positions. This last exchange uses only shared text. Seats that require Full tools skip it. Atlas joins the points that fit together into one recommendation, chooses only where answers truly conflict, and names one next action. The card gives the headline, the full combined answer in short labelled groups and the first step. **Details** has the reasons in short, when to choose differently, a line when the evidence is weak, and any point that was left out and why. It also shows what each advisor added, how conflicts were settled and what nobody covered. In the full answer, a figure that no read page confirms is credited to the advisor who gave it. Names, models and providers are kept out of the review, but a writing style can still give an advisor away. If only one advisor answers, there is no peer review and the meeting says so. Advice can be useful even when some facts still need checking.

With two advisors, Web search and automatic Atlas, Start shows **up to 16 requests in 10 active minutes**. Three advisors allow 19. Each advisor has three discussion turns. The same limit covers the initial search, page checks, independent reviews, follow-up rounds and chair responses. Time and requests used on one step reduce what remains for the others. A two-advisor meeting with direct evidence may use just seven provider requests, or eight with an advisor search. Direct public record reads use no model requests. Chat only and turning off the automatic chair each remove one request from the ceiling. Stop is always available. Provider restrictions and spending limits still apply.

Choose fixed **Debate** for openings and the same anonymous peer review. It allows two calls per advisor plus the optional initial search and automatic chair. With Web search on it also reserves up to seven requests for source checks, drafting and review. With an automatic chair that makes up to 13 requests for two advisors or 15 for three. The panel checks there is enough space in the discussion before it starts.

Openings typically use several paragraphs or a list to explain the method, what the advisor searched, the facts with sources and dates, the recommendation and what would change it. Advisors aim for 200–350 words when useful and 100–180 for a peer review, or 150–240 when there are more than two answers to review. A final position has no word limit and keeps every sound point with its figures and caveats. Simple questions can take less. Actual length and speed vary. In the chair’s 12,000-character debate snapshot, short answers leave more room for longer ones. If the public discussion still overflows, Nexus keeps attributed excerpts from both ends and looks for sources, objections and numerical caveats in the middle. The selection can miss details. Check the full replies in the transcript.

**Open chat** shows replies as they arrive. Direct mentions and follow-up messages use chat. **Answer pending message** on an unanswered follow-up keeps its original context and audience. An unanswered debate opening stays independent. **New topic** lets you choose either format without sending earlier topics to the advisors. A new meeting starts with the last format you selected.

Full tools applies to one discussion. An interruption returns to the previous Chat only or Web search setting. If the next message needs an advisor who requires Full tools, Nexus keeps your draft and leaves the current discussion running. Choose **Stop**, select **Full tools** again and send when ready.

If a recognized advisor is missing from a group mention, Nexus keeps the draft and asks you to check the invitations before anyone receives it. You can separate mentions with spaces or commas.

When you invite several DeepSeek connections, **@DeepSeek** goes to the DeepSeek API seat if present. If only the two OpenCode connections are present, choose **@DeepSeek (OpenCode)** or **@DeepSeek (OpenCode Go)** from the mention menu. An unavailable connection never hands its mention to another seat.

**Retry** requests a response from the failed advisor only. In a debate, a retried opening stays independent. A retried review sees the original openings, again without names. If the advisor has nothing to add, the retry option clears without adding a chat message. Earlier recommendations stay in the transcript until you ask for another review.

Each advisor receives a numbered discussion snapshot. The current question, quoted messages, challenges and chairman guidance refer to entries by number. Each entry appears once per snapshot. Follow-up calls can see earlier context. Two posts you deliberately send with the same wording remain separate.

### Meeting status

Nexus sets the status beside the meeting title from what is happening in the meeting. The phone shows the same status. It is not a menu, and it adds nothing to advisor prompts.

| Status | When it appears |
| --- | --- |
| Discussing | The meeting is open, or advisors are talking. |
| Checking facts | A check is running. |
| Needs you | The chair asked you a question, or you started to send a plan and have not approved it yet. **Reply in Chat** takes you to the question. |
| Done | The answer is ready, whether or not its plan could be sent. **Details** shows anything that could not be confirmed. |

**Archive** is beside **Meeting history** in the header. Narrow panels show only its icon. It saves a local copy, including private notes, to history and pauses the chat. The same button then reads **Reopen**. Archived meetings are marked **Archived** in **Meeting history**.

Meetings saved with an older status keep it in the saved record. The old label cannot clear or create a hold.

Private notes stay out of advisor prompts, transcripts and decision briefs. The one exception is the **Export** button beside a save warning. That recovery file includes your notes and the chat draft. Store it privately.

### Send a plan to an Orca chat

1. In **Plan**, check the current brief. Answer outstanding questions and refresh an earlier brief. Send or clear any unsent Chat draft.
2. In **Plan**, choose **Review & send to agent**. To approve the plan without sending it, choose **Mark ready only**. Otherwise select the local Git workspace and an existing idle agent chat. A matching project name sorts first but never selects a recipient. **Refresh chats** checks again if a chat is busy.
3. Review the exact read-only message, the source links and anything left out. A website can be wrong. For changes, return to Chat and refresh the plan. Nexus excludes private notes, pins, files, the full discussion and project memory. Check the draft for sensitive information even when automatic filtering found none.
4. Confirm the destination and that no blockers remain. **Send to agent** requests work with that chat’s existing permissions and quota. It can start a paid turn. Changes to the draft or destination require confirmation again.
5. Check the receipt and follow progress in the receiving chat. Acceptance confirms delivery only. Reopening review for the same plan shows its delivery record. If confirmation is lost, check the chat directly. Nexus locks that plan against repeat sends and never automatically retries.

This feature requires an Orca CLI with local workspace discovery and `agent send` support. It was tested with Orca 1.4.314 using read-only discovery and simulated delivery. Only project chats with a verifiable workspace and session are eligible. Terminal agents, folder workspaces, linked chair chats, remote hosts and active supervised assignments are excluded. Only workspaces with eligible chat entries appear. The worker checks the destination again immediately before sending. A chat that becomes busy at the last moment can queue the request. The message travels as a local process argument and becomes part of the receiving chat. The local delivery record stores a plan fingerprint, destination, time, status and available receipt ID. **Project handoff** remains a separate editable Markdown export with pins. The mobile view has no agent delivery control.

## Saved boards, project memory and meeting history

1. **New meeting → Saved boards & project memory** saves your lineup, models, model options, format and focus under a name. Applying a board leaves tool access and project selection alone.
2. **Notes → Project memory** lets you attach up to 1,800 characters of background. **Plan → Remember decision** adds the latest brief to an editable draft. Review it before choosing **Save and use**. Future requests in that meeting can send this background to participating providers and the chairman, including across topic changes. A new meeting starts detached. Use the indicator above the composer to review, detach or delete a project. Detaching cannot recall earlier prompts or replies.
3. **Meeting history** in the header, setup or Plan searches saved meetings by name, messages and notes. The newest 20 copies load first. Each copy shows when its meeting last had a message, not when the copy was put away. Use **Load more** to extend the search. Rename a snapshot, reopen a copy, or place its decision in a new draft for review. **Delete copy** requires a second confirmation and only removes the selected snapshot. Reopening preserves prior usage, detaches project memory and sends no requests.
4. **Plan** separates recommendations, evidence, objections, unresolved questions and next actions. Blocking questions come first. In open chat the chair looks for repetition and missing evidence and can stop a circular discussion. **Project handoff** builds an editable Markdown draft from the current topic, brief and pins. Copy it or save it locally. No work is assigned or sent to another app.
5. **Plan → Usage & cost** shows meeting and provider attempts, including chair reviews, passes, failures and manual retries. Pricing and token coverage count requests with returned data. A reported USD subtotal can include subscription use and does not establish your bill. Missing prices remain unknown. An optional local rate estimates unpriced requests separately. Older meetings may lack token coverage counts. The phone shows only the request count.

If another panel edits or removes a project's background, Nexus checks the saved text before sending it again. If it has changed, detach the project or reopen Nexus to review the updated background. Previously sent requests cannot be recalled.

On desktop, highlight part of a reply and right-click **Copy**. For a whole reply, use **Copy message** or its copy icon. Right-click in drafts and notes to cut, copy, paste or select all. Choosing **Paste** asks the local worker for plain text from your system clipboard. It leaves the draft unchanged if the text won't fit. Keyboard shortcuts still work. On phones, use the system selection menu.

On Windows, click the mic in setup or chat. The bar shows the microphone level and elapsed time. You can pause between sentences. Click **✓** to append the transcript to your editable draft, or **×** or Escape to discard it. Recording stops after 90 seconds and still requires confirmation. Nothing sends automatically. Finish or cancel before playing a reply or opening a view that would cover the recording bar. If the transcript won't fit, copy the words you want from the separate text box before starting another recording or leaving the meeting. Nexus warns you if it cuts a transcript at 4,000 characters. If Windows blocks access, use **Microphone settings** to allow desktop apps, then try again. Use the speaker on a reply to read it aloud or stop playback. On phones, use keyboard dictation.

Dictation uses a local Windows speech recognizer and your default input. On Windows x64 with Node.js and Orca's local English Parakeet model already installed, Nexus can also transcribe speech through Orca's bundled transcribe-cpp library. It uses a separate local process and passes speech samples through memory. This depends on the installed Orca version and model layout. Windows recognition is the fallback. Nexus does not download models, store microphone audio or send audio to a cloud service.

### Focus Mode

**Focus Mode** defaults to **Everyone** on desktop and phone. Nexus asks advisors and the chairman to put the answer first and separate key points with blank lines. Reviews ask what an answer adds, what conflicts and what is missing. The chat also breaks long, unformatted replies into shorter paragraphs on desktop and phone. Saved transcripts and prompts retain the original wording. Choose **Chair & briefs** to limit this style to the chairman and decision briefs, or **Off** for standard prompts. You can change the setting during a meeting in **Advisors**.

In an existing meeting, send `normal mode` by itself to turn the style off. Send `focus mode` to restore **Everyone**. Nexus handles these commands locally without adding messages or using advisor quota. The layout changes immediately. New prompt instructions apply to the next round. New meetings start with **Everyone** unless you select a different setting or load a board with a saved preference. The built-in guidance works without installing a skill or granting new permissions.

## Match participants to Orca

Opening the panel or choosing **Refresh from Orca** in Advisors or New meeting checks the local `agent installed` and `account list` results. A green dot indicates a detected account. An installed CLI with unknown sign-in status can still be invited. Click a signed-out provider to check again. **Open Orca accounts** navigates to **Settings → AI Provider Accounts** using Orca’s local accessibility controls. It stops at the account list. If navigation is unavailable, use the same path manually. Sign in there or in the provider’s CLI for usage-only entries. On return, choose **Check again** if the model picker has not opened. A new connection joins only after you invite it.

The worker uses local CLIs and the selected native Claude or Codex profile directory when Orca provides one. It checks the active Antigravity account against the selected account. If discovery fails, the picker reports it and falls back to local CLI detection. The panel never receives account paths, email addresses or tokens. Orca usage meters are separate from Nexus credentials. The picker identifies other providers reported by Orca that do not yet have a chat integration.

**Codex on Windows** requires a native CLI that accepts `exec --no-subagents --help` and lists the exact option. Nexus checks native PATH and npm installations first, then the registered OpenAI Codex desktop package. The check runs in a temporary directory without a prompt. The same executable and selected account are used for replies. This check does not verify sign-in or remaining quota.

If Advisors shows **Needs an update**, select Codex to see the problem. Update the standalone Codex CLI and choose **Check again**. To pin a particular native installation, launch Orca with `ROUNDTABLE_CODEX_EXE` set to the absolute path of its `codex.exe`. This overrides automatic discovery. An incompatible override blocks Codex until you update, change or remove it. All tool modes keep the read-only sandbox and the subagent restriction.

Antigravity, GitHub Copilot, Kimi and Cursor receive shared text and public page excerpts, without screenshots or independent search. Their CLIs can retain conversations. Antigravity uses [strict per-session settings](https://antigravity.google/docs/cli/reference/) in plan mode. [Copilot](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference) uses a restricted tool list. [Kimi](https://moonshotai.github.io/kimi-code/en/customization/agents) uses a tool-free profile and the prompt can appear in local process arguments. Cursor Ask can read files, so only **Full tools** includes it, in read-only mode. No provider is automatically installed or signed in.

A disconnected advisor keeps its seat and model. Reconnect and refresh in Advisors, or use **Remove** in Advisors or the new meeting draft. GLM needs an active Z.AI Coding Plan connection in OpenCode. A usage meter alone cannot enable it. If the login check is unavailable, refresh Advisors to check again.

If no direct key is saved, Nexus checks the system OpenCode login for DeepSeek, MiniMax and OpenCode Go using [OpenCode’s account listing](https://opencode.ai/docs/cli/commands/). The OpenCode CLI must be installed, recognized by Orca and support JSON account listing. Only matching connections appear as **Via OpenCode**. These advisors need **Full tools** and receive text only. They can access files through the CLI and may retain chat history. Nexus does not copy credentials out of OpenCode. A saved direct connection keeps priority. Remove its key in Advisors and refresh to switch to a connected OpenCode provider.

### Additional providers

- **OpenCode** and **Devin** use their local system CLI logins. If a separate Orca-managed account is active and cannot be matched, the tile says **Check account**. The plugin does not switch accounts. **GLM Coding Plan** uses the [Z.AI Coding Plan provider](https://models.opencode.ai/providers/zai-coding-plan/) in [OpenCode](https://opencode.ai/docs/cli/commands/). Sign in to that provider through OpenCode. GLM model IDs use the `zai-coding-plan/` prefix automatically.
- Devin, GLM and standard OpenCode sessions require **Full tools** because the CLIs can read files and retain sessions. **DeepSeek Free via OpenCode** uses a separate text-only profile. They receive text and page excerpts only. [Devin](https://docs.devin.ai/cli/reference/commands) uses normal permissions and passes the prompt in local process arguments. It skips the workspace trust prompt for the single invocation only after checking that Nexus’s newly created temporary directory is empty.
- **OpenCode Go** and **MiniMax** connect independently of the local CLIs. Click **Check login**. If no reusable login is found, choose **Use an API key instead** and supply the key for that provider in the masked field. Keys are stored separately in Orca’s OS-protected plugin storage. Model lists can be public, so saving does not prove account access. The first actual reply checks the key and can incur charges. **Remove key** in Advisors removes just that provider’s key and seat.
- [OpenCode Go](https://opencode.ai/docs/console/harnesses/) uses the Go chat endpoint at opencode.ai and defaults to `deepseek-v4-pro`. [MiniMax](https://platform.minimax.io/docs/api-reference/text-anthropic-api) uses api.minimax.io and defaults to `MiniMax-M2.7`. Both send shared text only and have no tools. Use **@OpenCode Go** to address Go separately from **@OpenCode**.

## Set up a chairman

A chairman is optional. It is an Orca bot that keeps the discussion on track and gives you one recommendation. On first open, Nexus asks **Would you like a chairman?** Choose **No thanks** to continue without one. You can always return to **Advisors → Chair → Set up**.

**Use a bot you already have**

1. Choose **Yes, set it up**. Nexus lists your Orca bots.
2. Select a bot. It is connected right away.

Any bot works, whatever its name, instructions or projects. It keeps its own instructions, projects and permissions, and meeting text can stay in its Home Chat. Bots that are paused, on another server or without a Home Chat cannot chair. Nexus names them with the reason. If Nexus asks you to, open the bot’s Home Chat in Orca once and select it again.

**Create a new bot**

1. Choose **Create a new bot** and type a name. If you have no bots yet, setup starts here. If a bot already has that name, Nexus offers to use it.
2. Choose **Open in Orca**. Nexus opens Orca’s New bot window and fills in the name and instructions.
3. Check them and click **Create** in Orca. Nexus connects the bot by itself.

Nexus uses Orca’s local desktop accessibility controls to fill in the window. It can switch the sidebar to Workspaces. It takes no screenshots and never clicks Create. This was tested on English-language Orca for Windows. If the window does not open, Nexus shows the steps to create the bot yourself. You can also choose **Create it myself in Orca**. If you close setup before the bot is connected, choose **Finish setup** in Advisors. **Start over** goes back to your list of bots.

Setup sends no messages and changes nothing in your bots. The connection stays with this installation across meetings and updates. A missing or busy bot is never replaced by another with the same name.

Use **Advisors → Chair → Manage** to change automatic guidance, turn the chairman off or turn it back on. To use another bot, turn it off, reopen Manage and choose **Disconnect**. If the bot was deleted or paused in Orca, **Disconnect** is offered right away. Your list of bots opens next. The old bot and its chats stay in Orca.

Choose **Advisors → Check connection** to see if the configured chairman’s Home Chat is ready. This check sends no prompt. If the chat was busy before a request could start, you can retry just the chairman once it is idle. If confirmation is delayed, Nexus checks the original request again without sending another prompt.

- Type **@** and choose the chair to ask a direct question, even with automatic guidance off. For example, **@Atlas which option would you choose?** gets one public reply from Atlas. Tag advisors in the same message to hear their answers before the chair responds. If the chair shares an advisor's name, use **@Chair**. Mentions are highlighted as you type and in the chat.
- **Ask [name]** invites the chair to identify a trade-off, ask a focused question or call out a settled decision.
- **Summarize** and **Plan → Create decision brief** ask the chair for the recommendation, strongest objection, uncertainty and next step. Without a chair, the first selected participant summarizes.
- Turn on **Guide discussions automatically** to let the chairman review independent opening replies. The chairman can recommend a decision immediately, ask you for missing information, or steer a follow-up discussion. After follow-ups the chairman gets a final review to make a recommendation or ask you a question. Recommendations appear in **Plan**. No automatic reviews run on retries or summaries, or when all advisors stay quiet.
- The chair receives an excerpt of the current topic’s shared text. Nexus excludes private notes, raw captures and error messages. The bot’s Home Chat and memory can retain meeting content. The bot retains its own permissions. Advisory instructions do not enforce a tool sandbox. Review the bot’s permissions before sharing sensitive information, or create a separate bot for meetings.
- The trusted worker uses the local Orca CLI. The message passed to agent send can be visible in local process arguments. Nexus checks the exact bot and owner chat, waits for the request receipt and verifies the reply against the current request. Stopping the panel’s wait cannot recall a submitted chat message. If delivery is uncertain, check the Home Chat before sending again.

### Recover a chair conflict

When Codex reports a conversation conflict, check whether the chairman’s Home Chat is open twice. Once it is idle, use **Retry** beside the chairman’s name on desktop or **Retry chair** on a participating phone. Nexus checks for one idle local Codex chat and sends only the chairman a new request. An open chat retry asks for a closing recommendation. The other advisors’ replies stay in place. Each accepted retry may use quota. Nexus never closes chats, resets conversations or automatically resends a failed request.

If the chair is still working after the initial wait, **Check late reply** checks the original request and Home Chat without sending another prompt. Check Home Chat directly if the response cannot be verified.

## Join a meeting on Orca Mobile

To type, tap the field and then the keyboard icon in Orca’s bottom bar. Each tap on a dropdown picks its next choice. The status is right as soon as you share a meeting. If the connection is lost, buttons that need the desktop are hidden or switched off.

### Start from your phone

Open **Mobile → Enable phone start** once in your desktop workspace. If Orca asks, choose the workspace and select **Enable phone start** again. Nexus opens **Nexus · Start** in the background and remembers that workspace. Keep the computer awake with Orca connected. You can leave the Nexus sidebar closed.

1. Open that workspace on your paired phone. In the session sidebar, choose **Nexus · Start**. Choose **Mobile** in the browser for the phone layout.
2. Type a question, invite at least two advisors, and select **Adaptive debate**, fixed **Debate** or **Open chat**. Check the request and time limits before starting Adaptive debate. Choose **Chat only** or **Web search**. Use **Refresh advisors and chair** to update available choices while keeping your question. Tap the model beside an invited advisor to search the available choices or keep the desktop setting. Phone starts exclude advisors and models that require Full tools. Model availability depends on your provider account.
3. Tap **Start meeting**. Nexus opens the desktop panel if necessary, archives the previous meeting locally and starts the new discussion. Reply in the same tab or tap **@** to address someone.
4. **Pause** holds replies and waits to start new requests. **Resume** releases them. Requests already sent can still use quota. Choose **End** and confirm **End and archive** to stop pending replies and save the meeting locally.
5. Tap **Leave** and confirm to hide the meeting. The same Start tab offers **Rejoin meeting** for the rest of the original two-hour sharing window. Anyone controlling it can rejoin with its existing access. Select **Stop sharing and return to setup** to revoke access and return to the blank form. A replacement meeting or worker restart also ends the share.

This setting is off by default. Anyone controlling the Start tab can start meetings, send messages as you, use your connected accounts and quota, read notes in the new meeting and end it. The form hides previous meetings. A running discussion, another shared tab, unsent desktop draft or failed archive can prevent a new start. After startup the worker tries to reopen the form in the saved workspace. Use **Mobile → Turn off** to disconnect the Start tab and forget its workspace.

After a brief interruption, keep the same tab open. The Start tab can reconnect for up to 90 seconds while the worker is running. A reload can lose unsent text. An invitation from desktop preserves your pending setup draft and model choices in the same tab.

Nexus never automatically resends your message. If the phone says desktop didn’t receive it, tap **Send** to retry the unchanged draft. If delivery is uncertain, check the chat first. Late confirmations leave newer drafts intact. If the tab was closed or recovery expires, use **Mobile → Reopen Start tab** on desktop. An offline computer cannot serve a new meeting.

### Share an existing desktop meeting

An enabled **Nexus · Start** tab can also receive the current meeting. Under **Mobile**, choose whether to allow replies and controls, then choose **Share in Start tab**. The tab stays read-only if you leave the checkbox off. This shares the current meeting including notes. It does not expose the meeting library. Keep the desktop panel open to participate. The separate mobile tab below also works without enabling phone start.

1. After the first message, select **Mobile** in Nexus on desktop. For a read-only view, leave the checkbox off. To participate, choose **Allow replies and meeting controls**. Select **Open mobile tab**.
2. On a [paired phone](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/mobile.mdx), open the same workspace. In the session sidebar, select the **Nexus · Mobile** browser tab. Choose **Mobile** for the phone layout. Keep the desktop connected and the Nexus panel open.
3. In **Chat**, type a message and tap **Send**. Tap **@** or type it to choose an advisor or the chairman. Messages appear as **You** in the desktop meeting and can interrupt pending replies. They use the desktop’s **Chat only** or **Web search** setting. Switch out of **Full tools** on desktop before replying. Notes and pins are read-only. With meeting controls enabled, Plan also offers eligible retries and brief requests. These actions can use quota. Shared links appear as selectable text.
4. Choose **Stop sharing** in the desktop panel or close the browser tab. Opening a new meeting or restarting the worker also ends the view. To reconnect after refreshing the tab, open a fresh mobile tab from Nexus.

Sharing is off by default. Anyone who can view the paired browser tab can read this meeting, including private notes and earlier topics in the same meeting. If you allow replies, anyone controlling that tab can send as you and use your provider quota. This also allows pausing, resuming, continuing and ending the meeting. To change modes, stop sharing and open a new tab.

The worker serves one tab on a temporary desktop loopback address for up to two hours. The tab claims a single-use connection within 90 seconds. Reply permission lasts only for that connection. No public URL or LAN listener is created.

### iPhone Duo and resizable windows

Keep the same Orca browser tab open when folding or rotating. The setup form fills the pane. **Aa → Auto** adapts text and controls to the streamed page. Choose **Compact** for more room or **Large** for bigger controls. These settings last until the page reloads. Orca controls the outer margins of the streamed tab.

On the cover display choose **Chat**, **Notes** or **Plan**. With at least 620 × 390 layout pixels after scaling, **Notes** and **Plan** open beside the chat. Choose **Chat** to use the entire width. Each side scrolls independently. Resizing preserves your draft and reading position. Tap the new message count or **Latest** to catch up.

Tap a speaker’s name in a joined chat to add an @mention to your draft. Tap a reply reference or **View in chat** in Notes or Plan to find the original message.

**Delivered** means desktop confirmed your message. The phone can also receive confirmation through the live discussion if the send response stalls. If desktop reports a save failure, your draft stays available for retry. Retrying an unchanged draft reuses its send ID while this share remains open. Check the chat before editing an uncertain message or sending it again after reloading.

## Grok and DeepSeek

- **DeepSeek · Free via OpenCode** appears in Advisors and New meeting when Orca lists `opencode/deepseek-v4.1-flash-free` for the local OpenCode CLI. Choose it and click **Invite DeepSeek**. It uses the OpenCode seat. If OpenCode is already invited, select that seat and choose the free model there. Use **@DeepSeek** in chat. The separate **DeepSeek API** tile is for direct or linked accounts.
- This [limited-time OpenCode model](https://opencode.ai/docs/console/models/) needs no DeepSeek API balance. Nexus sends shared text and any supplied page excerpt through OpenCode, which may retain session history. It runs a temporary OpenCode 2 advisor with tools denied in all meeting modes. Nexus checks the effective rules before sending a prompt. It stops if the model or permissions cannot be confirmed. If OpenCode reports a free usage limit, retry after the indicated delay. There is no automatic switch to paid inference.

- **Grok** uses the signed-in Grok CLI. Nexus checks PATH and the user’s .grok/bin directory. Chat only denies tool calls. Web search allows the built-in web search tool. Full tools uses the CLI’s normal tools with noninteractive permissions. Cross-session memory and subagents are disabled.
- Select **DeepSeek API** in Advisors or New meeting. When no reusable login is found, choose **Use an API key instead**. Enter a DeepSeek API key in the masked field. **Save key and choose model** checks the model list without sending chat content, then stores the verified key through Orca’s OS-protected secret store. This requires the secrets:own grant. If OS protection is unavailable, Nexus refuses to save the key. **Remove key** in Advisors deletes it from Nexus and removes DeepSeek from the lineup. It does not revoke the key at DeepSeek.
- [DeepSeek](https://api-docs.deepseek.com/guides/anthropic_api/) receives shared context directly at api.deepseek.com. Its default is deepseek-flash. Chat only sends no tools, Web search enables [DeepSeek web search](https://api-docs.deepseek.com/guides/web_tools/) and Full tools also allows reading URLs. DeepSeek has no local CLI tools. API usage can incur charges. No key is included in meeting storage, model prompts, exports or CLI arguments.

## Tools and models

- **Web search** starts on. Advisors can use their providers’ search tools. Automatic research looks up relevant public facts using a standard query for a known subject or public terms from your question. Your words and search queries can leave this device. **An advisor may include what you typed in a web search.** Nexus passes on what you type, what each AI writes and any project background exactly as written. Nothing is hidden, so do not type what the AI companies should not see. Private-looking text never turns web search off. Only you do, with **Chat only**, the access switch or words such as “don’t use the web”. The query for Nexus’s own lookup leaves out what looks like a password, key, user name, phone or ID number, email, address or file path. This is **best effort**. If no terms are left, that lookup is not made and the advisors still search. Public page requests omit URL queries and fragments. Displayed citations can keep selected public identifiers to tell different sources apart. **Used the web · verified** means Nexus saw a web tool run. **Says it searched · not verified** means it did not see one. A link or a search alone never verifies a claim. Start and Details show each advisor’s access and whether a search ran.
- **Direct comparisons.** With web search on, explicitly asking to compare the Nexus GitHub release with the Orca community catalog allows up to seven anonymous public requests. GitHub sees your IP address. Nexus sends no meeting content. The worker reads the latest stable release, its tag (and an annotated tag if needed), the manifest at that commit, the catalog, release lock and listing status. These reads replace the initial model lookup for this comparison. They use no advisor requests and are separate from daily update checks. Nexus never opens local files automatically for this comparison.
- **Adaptive debate** starts with up to 16 advisor requests for two advisors or 19 for three, within 10 active minutes. Start shows the limit. Advisors review each other’s answers without names, then give their final positions. Automatic follow-ups focus on the most important open question. Another advisor can examine the evidence, but neither agreement nor a statement that someone checked a source establishes a fact.
- **Checking facts...** appears while the meeting works. An explicit Nexus release comparison uses typed records. **Details** includes exact times in UTC, full tag, catalog and lock commits, asset names and any published SHA-256 digests, the tagged manifest, catalog status, the minimum Orca version and the version the desktop reports. Nexus compares all 40 commit characters and the numeric version components. This does not establish package integrity or runtime reliability.
- **Checked** links to what a site says. A site may be wrong. With Web search on, Nexus asks advisors for separate claims, public HTTPS addresses and exact sentences. It reads up to six cited pages itself. Those sites see your IP address and the requested path. No cookies, search parameters, fragments or meeting text are sent to them. Nexus can request another public source when a page fails or the passage does not support the claim.
- **How the page check works.** Nexus reads static HTML, plain text or simple Markdown up to 5 MiB. It uses parse5, embedded stylesheet rules and inline styles to find the main text. It skips common hidden, deleted and quoted text, comments and sidebars. Text behind a visible disclosure control can be read and is marked as collapsed in Details. Other hidden content stays excluded. Captions and code blocks serve as context only. This is not a browser. External CSS, complex styling, scripts and paywalls can change what a visitor sees. A short or ambiguous page can yield no evidence. The website critique preview never counts as evidence.
- **Quotations and meaning.** Nexus matches consecutive sentences in one paragraph, list item or table row. A distinctive fragment can locate a single sentence. The reviewer sees the whole sentence and surrounding context. Typography and final punctuation can differ. The saved quotation uses the site's words. A different advisor gets the proposed claim, exact quotation, heading and surrounding text for a tool-free review. It checks meaning and flags caveats. If the claim is too broad, a second check can approve a narrower quotation from the page. That does not approve the original claim for Send. Missing context, a missing reviewer, a disputed interpretation or an invalid response leaves a claim out. Distinct quoted values in otherwise matching statements are shown together.
- **Advice.** Atlas, or a participating advisor when there is no automatic chair, writes from numbered passages. An independent reviewer checks the cited sentences. Nexus checks references, capitalized names, figures, dates, units and negation and computes simple comparisons and arithmetic. These checks are conservative and cannot guarantee meaning or identify every name. A rejected sentence gets one rewrite when budget allows, then drops out. When a draft fails, Nexus can still present the advisors’ choice, reasons, alternative and first step as suggestions. A preference can stand alone. Only checked claims get source links on the card. Details keeps full quotations, qualifications and unconfirmed cited claims. The full discussion remains available.
- **When checks run.** Adaptive and fixed debates check automatically. Ordinary Chat replies stay conversational. Summarize and Create or Refresh brief in Plan check the discussion first. With web access, each check including **Retry** or **Check again** can use up to seven provider requests within the remaining allowance. A successful first pass typically uses three requests for passage review, drafting and answer review. A new search, a second review and a rewrite with its own review can use four more. Up to six page reads can each cover up to three quoted passages. Public article IDs on Google Help and dated article paths are allowed only for cited page reads. A blocked sign-in redirect can trigger one search for a different public source within the same budget. Direct page reads use no model quota. Checking stops at the time or request limit. Opening a saved meeting or viewing Plan sends no requests. The approval required to send work stays separate from the status shown in the header.
- **Send stays protected.** Adaptive, fixed Debate and Chat can send a reviewed plan supported by consistent direct records or independently reviewed page evidence. Clear choices and advice are labelled. Unsupported material claims, conflicting sources, a failed check, an outdated summary or an unreviewed follow-up hold delivery, including claims beyond the visible list. A rebuilt release comparison needs complete records and a compatible host. Review the exact text, sources, omissions and recipient each time. The worker checks the saved plan again. A change requires fresh approval. A single approval authorizes one delivery attempt.
- **Go deeper** appears only after a limit stops the meeting and an independent web check is possible. Choosing it once authorizes up to four more requests in four active minutes, or three without an automatic chair. It never runs automatically. Stop ends work in progress. Reopening Nexus never resumes a meeting. Fixed **Debate** and **Chat** remain available, and saved meetings and boards keep their format.
- **Notes during an Adaptive meeting.** Your note goes into the remaining requests that have room for it. Requests already sent cannot receive it. A note adds no request and never ends the meeting. The limit is 1,200 characters per note, with a separate total limit. Nexus refuses a note that would exceed either limit. A note that reaches no request is marked as unused. It is passed on exactly as you typed it. Web search stays on. Atlas receives notes in its linked chat and is asked to use no tools. Nexus cannot enforce that setting for Atlas. While paused you can add a note from desktop or phone. A new topic or an @mention can interrupt the meeting. Desktop asks first and the phone refuses a message that would end the meeting. **Stop** remains available.
- **Turning off web search.** Choose **Chat only** at Start or use the visible access switch. You can also type an instruction such as “keep web search turned off”, “please answer without browsing”, “no external sources” or “keep this private”. Detection is **best effort**. Check the visible web setting. Only your own instruction can turn it off. Questions about a restriction, quoted advice and replies from advisors or Atlas do not set it. Once recognized, it applies to the rest of the topic, including queued requests, page reads, rechecks and links you paste. Choose **Turn web search back on** to lift it in one click. Sending with **Full tools** also lifts it unless that message restricts web use. The phone refuses an outdated control. **Answer pending message** applies only to that specific unanswered post. Paused time does not use the meeting’s time allowance.
- **Chat only** disables the built-in search tools for this discussion. The AI providers still receive your messages. Summaries always use chat only.
- **Full tools** is opt-in for the next discussion, including automated follow-ups. It loads the CLI's ordinary configured tools and integrations. They may read local files and access connected services. Only enable it for trusted topics. Each CLI retains its permissions, Codex runs read-only, Gemini stays in plan mode, and a tool needing an interactive approval may be unavailable. Full tools resets to the previous basic mode after the discussion and is never saved as a preference.
- Click an advisor in **Advisors** or **New meeting**. Choose a model, then **Invite** or **Save**. Use the icon rail to switch advisors, or search across connected advisors by name or model. Enter a custom model ID in search if needed. **Provider default** lets the provider decide. **Remove** takes an advisor out of the room. Canceling New meeting discards draft selections.
- The menu requests live model lists from Orca or connected API providers. When discovery fails, the menu offers suggestions where available. **Refresh from Orca** clears the model cache. Model availability depends on the installed CLI and account. Effort and Fast appear for supported models. Changing either pins that model. Fast may increase cost.

## Website reviews and topic changes

In **Web search** or **Full tools**, send a public HTTPS link in a message. When allowed, Nexus opens the first eligible link without its query or fragment and shares the desktop and phone views plus a short text excerpt with vision-capable participants. Text-only advisors receive the excerpt. The **Desktop + mobile** badge means the request included both images. Use a vision-capable model. Each request that includes images may cost more. Send the link again to refresh it. Website follow-ups can reuse your most recent link within this topic. Page requests go directly to the site from your computer and reveal your IP to the site. Avoid private or one-time links. **Chat only** and summaries never use the shared reader. Claude can also use WebSearch and WebFetch in web-enabled modes without interactive prompts.

Nexus starts an installed Edge or Chrome browser with a fresh temporary profile. It runs page scripts and captures the visible portion at 1366 × 900 and 390 × 844 CSS pixels. These are two views of the same page. They do not show the rest of a long page or prove how links work. The reader checks public HTTPS addresses on port 443, including redirects and browser resources. It serves bounded GET requests without your signed-in browser cookies. Some sites may block automated requests or require login. If rendering fails, the fallback supplies up to 4,500 text characters from HTML or plain text up to 5 MiB when possible.

The worker releases its image cache after discussion, with an expiry for abandoned requests. Codex gets temporary JPEG files, Grok gets a temporary JSON file, Claude and Gemini get inline images and [DeepSeek Flash](https://api-docs.deepseek.com/guides/vision/) uses image inputs on the chat completions endpoint. Gemini requires plan mode and an image-capable ACP session. Nexus removes temporary inputs after use and keeps the images out of meeting storage and exports. As with ordinary messages, provider logs and usage policies apply.

Click **New topic** above the composer, then send a message. You can also start with “New topic” or “/topic”, including after mentions like `@Codex @Claude /topic Plan a book swap`. After an unrecognized handle, use `/topic` or name the subject explicitly, as in `@Zed new topic: pricing`. Prior messages stay visible in the transcript. The new subject gets its own model context, plan, and brief. All pins remain in Notes. Pasting a link for an audit or review keeps the current topic and its web setting. Choose **New topic** to start a separate audit. Explicit new topics clear any earlier quote.

## Working with a meeting

The reply arrow quotes the selected message in context and addresses that AI first. All messages are shared. Click a speaker's name to see its discussion. **Notes** shows pinned replies and a private scratchpad. **Plan** leads with the question and the latest brief or blocker. Expand views, challenges, pins and shared links to inspect the evidence. Click a viewpoint to jump back to chat. Creating or refreshing the brief uses one AI call. **Export brief** saves a Markdown copy. Widen the panel to keep chat and a side pane visible together.

A reply that arrives while you watch is written in word by word, quickly: about 600 characters a second, faster for long replies, so everything waiting is on screen within about three seconds. Click or tap the message, press a key or start typing to show it all at once. The view follows the text only while you are at the bottom. Saved meetings, history, a reload, a phone that opens or reconnects and anything you have already seen appear whole, and so does everything when your system asks for reduced motion. A screen reader gets each reply once, complete. Nothing waits for the writing: requests, the request count, the timer, **Stop** and the result run as before. While a request is out, a quiet line under the discussion says who is writing. The phone shows one **Writing…** line for the meeting, because it is not told which advisor is working.

Inside Orca the panel takes its page, text, surface and border colours and its font from your Orca theme. The phone tab uses Orca’s default light and dark colours. The Nexus cyan is the one accent. Amber marks warnings and green marks what was verified.

## Requirements and local development

Use Orca 1.4.291 or later with local command-line tools already installed and signed in. The tools must support the options in [providers.ts](src/providers.ts). Discovery checks Orca and known executables. Model availability depends on the provider. On Windows, standard npm layouts for these tools are recognized. JavaScript launchers also need Node on PATH. There is no plugin build step or runtime npm dependency.

From the project folder, run the following in PowerShell if the plugin is not yet loaded.

```powershell
orca plugin validate . --json
orca plugin dev load . --json
```

Review the requested access, then use the approval command Orca returns if you agree. The local plugin key is `local.roundtable`. This loads a development folder, so later code changes can run automatically. Open it or remove the development load with these commands.

```powershell
orca plugin open local.roundtable --panel roundtable --json
orca plugin dev unload . --json
```

## Data and limits

- Local CLI advisors use a fresh process in a new temporary directory. Chairman requests use the linked chat. Plan review looks up local workspace and chat metadata. Only **Send to agent** submits the reviewed plan to an existing chat. Most prompts use standard input. Kimi and Devin use process arguments and Grok visual turns use a temporary JSON prompt file. The plugin does not request workspace access. Direct DeepSeek API connections use a separate HTTPS request from the worker.
- Gemini gets `--skip-trust` for that process only, after Nexus checks that its newly created turn directory is still a directory and empty. The worker refuses that turn if the check fails. Gemini stays in plan mode. Nexus does not change global folder trust or add the project to the trusted folders list.
- The Node worker runs with the OS user's permissions. The plugin requests `storage:own` for the current meeting, notes and preferences. This storage is not a secret vault. The selected CLIs use their own credentials, providers, usage allowances and data policies. Their own logs and history can persist after a meeting is cleared.
- Selecting a new participant shares the original topic and recent discussion with it on its next request. Use content suitable for all participants. In Web search and Chat only, Codex disables shell and apps and ignores user settings, Claude uses restricted mode with an explicit tool list, Gemini loads a per-process policy in plan mode and Grok limits built-in tools. These settings do not guarantee complete isolation.
- **Resume views** asks only interrupted seats. Use **Retry** for a failed opening and **Run missing challenges** to complete peer review. Once two views are available, challenges use the original views and ask only unfinished advisors who are still invited and connected with the required access. Reconnect an unfinished challenger to offer their challenge again. **Summarize** or **Refresh brief** requests a fresh decision. A retry alone never requests another chair review.
- If saving fails, keep the panel open. **Try again** writes the local meeting without calling advisors. If another panel has saved a newer version, export the local recovery copy and keep your draft before reopening.
- Each new question starts a discussion. Advisors can respond concurrently and pass when they have nothing new. New replies that arrive while an advisor is busy are combined for its next request. Without an automatic chairman, the discussion stops when resolved or quiet. Use **Stop** to interrupt. Requests, including passes and failures, can count toward usage.
- In open chat a safeguard limits runaway discussions to twice the number of eligible advisors plus two for an automatic chairman, with a minimum ceiling of six and a usual maximum of twelve requests, including chair reviews. Larger boards allow enough requests for each invited opening plus three for chair reviews and a follow-up when automatic guidance is active. Discussion can finish much earlier.
- Near the 60-message storage limit there may be insufficient space for follow-ups or a chairman review. If the room cannot fit a reply from everyone you tagged, Nexus keeps your draft and asks you to choose fewer names or start a new meeting.
- There are up to 60 messages per meeting. Host messages are limited to 2,000 characters, replies to 16,000, and each prompt to 60,000 (24,000 for Kimi and Devin). A reply cut at its limit ends with **[shortened]**, and **Details** says when Atlas received a shortened position or the full answer was too long to save whole. If the meeting itself is too long to save, Nexus says so and saves the oldest replies shortened, with the same mark. Earlier messages may fall out of context. Export keeps the entire displayed discussion.
- Each request times out after 105 seconds. A failing speaker is skipped for the remainder of that run. After the discussion pauses, **Retry Gemini** (or the relevant name) sends just one request to that participant with the current discussion. Other participants are not called. An interrupted request might already have counted toward usage, so retries are manual.
- Saving files in a loaded development folder can interrupt a meeting. Make edits while the panel is idle. After a reload, completed messages remain and requests do not resume automatically.

## Verification

```powershell
orca plugin types . --json
orca plugin test . --json
orca plugin check . --json
```

Run **`npm run qa`** and **`node qa/browser.cjs --execution`** before releasing. The second command checks the review and delivery flow with simulated chats. The first checks the manifest, plugin, TypeScript, every Orca test file, the scenario matrix and a complete desktop and phone meeting in headless Chromium. All groups run even if one fails. Missing checks, skipped tests and failures return a nonzero exit code. The tests use simulated replies and local fixtures without sending model prompts.

The full run needs the Orca CLI, generated Orca types, Node with built-in TypeScript stripping (tested on Node 26), the development dependencies in package.json and Playwright Chromium. Set `ROUNDTABLE_CHROMIUM` to an existing Chromium executable to use that browser instead. Playwright is only used during development.

To verify a loaded panel without sending a prompt, run the following.

```powershell
orca plugin dev request . room.roster --json
orca plugin shot local.roundtable --panel roundtable --width 340 --json
orca plugin logs local.roundtable --json
```
