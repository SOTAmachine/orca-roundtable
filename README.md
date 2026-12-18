# Roundtable

[MIT license](LICENSE) · [Orca directory](https://orca.dev/plugins/SOTAmachine/orca-roundtable)

A shared advisory board in Orca’s right sidebar. Invite advisors, choose their models and bring a question. Use a structured debate for a decision or open chat for an informal conversation.

![Roundtable showing an example discussion and its decision plan](images/plan.png)

*The screenshot uses a fictional meeting. Replies in your own sessions come from the providers you connect.*

## Install

Use Orca 1.4.291 or later. In Settings → Plugins, search for **Roundtable** in the community catalog or install directly from the GitHub repository with the Orca CLI.

```powershell
orca plugin install SOTAmachine/orca-roundtable@v0.1.3 --json
```

Review the permissions before approving. Roundtable runs a trusted Node worker with your account’s access to the machine. It can start local AI tools, contact providers, retrieve public pages, and use Orca’s desktop controls during account and chairman setup. It stores meetings and private notes locally and can save API keys in Orca’s protected secret storage. If you open the mobile view, the worker shares the current discussion, notes and plan with a local Orca browser tab. You can also allow that tab to send messages as you. Your provider usage limits and fees apply. No subscription or model access is included.

Install and sign in to the AI tools you want to use. Start with two available advisors. The optional chairman uses a dedicated Orca bot. Development and UI checks were performed on Windows.

## Open Roundtable

Open a workspace in desktop Orca. Click **Open Roundtable** in the bottom status bar or search for **Open Roundtable** in the command palette. The panel opens in the right sidebar. If you hide the status bar, you can also use **More sidebar tabs → Roundtable**. The status bar button keeps the plugin worker available while the plugin is enabled. Opening the panel does not start a meeting or share anything with a phone.

For a community install, you can also open the panel from a terminal.

```powershell
orca plugin open sotamachine.roundtable --panel roundtable
```

## First meeting

1. Open **Roundtable** in the right sidebar. Select **+** for a new meeting. Invite at least two available participants. The first two detected tools are selected by default.
2. Try “How could a neighborhood run a free repair café with three volunteers?” Type **@** in the opening question or chat to see invited advisors. Keep typing to filter, then click a name or use **↑ / ↓** and **Enter** to insert it. **Esc** dismisses the list. Mentions like “@Claude what would you cut first?” invite that advisor to respond first. Everyone can see the message.
3. Press **Start meeting** to begin. In chat, **Enter** sends when the mention menu is closed. **Shift+Enter** inserts a line break. Send a message while the group is thinking to cancel pending replies and restart with your new direction. **Stop** ends all pending replies. Already submitted requests can still count toward usage.
4. Choose **Continue** to invite more discussion or **Summarize** for one recap. Change the lineup when the chat is idle.
5. Use the download icon to export the transcript. Starting a meeting replaces the active meeting, including pins and notes. Archive it first to keep a local copy. The plugin shares one active meeting across workspaces. Use one panel at a time.

## Debate and outcomes

**Structured debate** is the initial default. Each eligible advisor receives the same opening question without other answers. When all have finished or failed, Roundtable reveals the batch together. Each respondent tests a different peer’s argument if at least two responded. The automatic chairman then reviews both sets of replies. With N eligible advisors, this takes at most 2N advisor calls plus one automatic review. The panel checks there is enough room in the transcript before starting. Stopping a batch discards its unpublished replies.

**Open chat** shows replies as they arrive. Direct mentions, follow-up messages, retries and **Continue** use the conversational flow. **New topic** lets you choose either format without sending earlier topics to the advisors. A new meeting starts with the last format you selected.

The status menu in Chat and Plan lets you change the outcome. The chair can signal **Decision reached**, **Awaiting your input** or **Research required**. A blocking question takes precedence over a settled recommendation. Older untagged chair replies ending in a question are treated as waiting. A quiet room or failed request does not establish a decision. Replying reopens discussion.

Only you can mark a meeting **Ready for execution** or **Archived**. Neither runs tools or assigns tasks. Archiving makes a separate local snapshot, including private notes, and pauses chat until you change the status. Find saved copies and their exports under **Plan → Archived meetings**. Reopening the active meeting leaves the archived snapshot intact. Private notes stay out of prompts and exports.

## Match participants to Orca

Opening the panel or choosing **Refresh from Orca** in People or New meeting checks the local `agent installed` and `account list` results. A green dot indicates a detected account. An installed CLI with unknown sign-in status can still be invited. Click a signed-out provider to check again. **Open Orca accounts** navigates to **Settings → AI Provider Accounts** using Orca’s local accessibility controls. It stops at the account list. If navigation is unavailable, use the same path manually. Sign in there or in the provider’s CLI for usage-only entries. On return, choose **Check again** if the model picker has not opened. A new connection joins only after you invite it.

The worker uses local CLIs and the selected native Claude or Codex profile directory when Orca provides one. It checks the active Antigravity account against the selected account. If discovery fails, the picker reports it and falls back to local CLI detection. The panel never receives account paths, email addresses or tokens. Orca usage meters are separate from Roundtable credentials. The picker identifies other providers reported by Orca that do not yet have a chat integration.

Antigravity, GitHub Copilot, Kimi and Cursor receive shared text and public page excerpts, without screenshots or independent search. Their CLIs can retain conversations. Antigravity uses [strict per-session settings](https://antigravity.google/docs/cli/reference/) in plan mode. [Copilot](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference) uses a restricted tool list. [Kimi](https://moonshotai.github.io/kimi-code/en/customization/agents) uses a tool-free profile and the prompt can appear in local process arguments. Cursor Ask can read files, so only **Full tools** includes it, in read-only mode. No provider is automatically installed or signed in.

If no direct key is saved, Roundtable checks the system OpenCode login for DeepSeek, MiniMax and OpenCode Go using [OpenCode’s account listing](https://opencode.ai/docs/cli/commands/). The OpenCode CLI must be installed, recognized by Orca and support JSON account listing. Only matching connections appear as **Via OpenCode**. These advisors need **Full tools** and receive text only. They can access files through the CLI and may retain chat history. Roundtable does not copy credentials out of OpenCode. A saved direct connection keeps priority. Remove its key in People and refresh to switch to a connected OpenCode provider.

### Additional providers

- **OpenCode** and **Devin** use their local system CLI logins. If a separate Orca-managed account is active and cannot be matched, the tile says **Check account**. The plugin does not switch accounts. **GLM Coding Plan** uses the [Z.AI Coding Plan provider](https://models.opencode.ai/providers/zai-coding-plan/) in [OpenCode](https://opencode.ai/docs/cli/commands/). Sign in to that provider through OpenCode. GLM model IDs use the `zai-coding-plan/` prefix automatically.
- Devin, GLM and standard OpenCode sessions require **Full tools** because the CLIs can read files and retain sessions. **DeepSeek Free via OpenCode** uses a separate text-only profile. They receive text and page excerpts only. [Devin](https://docs.devin.ai/cli/reference/commands) uses normal permissions and passes the prompt in local process arguments. It skips the workspace trust prompt for the single invocation only after checking that Roundtable’s newly created temporary directory is empty.
- **OpenCode Go** and **MiniMax** connect independently of the local CLIs. Click **Check login**. If no reusable login is found, choose **Use an API key instead** and supply the key for that provider in the masked field. Keys are stored separately in Orca’s OS-protected plugin storage. Model lists can be public, so saving does not prove account access. The first actual reply checks the key and can incur charges. **Remove key** in People removes just that provider’s key and seat.
- [OpenCode Go](https://opencode.ai/docs/console/harnesses/) uses the Go chat endpoint at opencode.ai and defaults to `deepseek-v4-pro`. [MiniMax](https://platform.minimax.io/docs/api-reference/text-anthropic-api) uses api.minimax.io and defaults to `MiniMax-M2.7`. Both send shared text only and have no tools. Use **@OpenCode Go** to address Go separately from **@OpenCode**.

## Set up a chairman

On first open, Roundtable asks **Would you like a chairman?** Choose **No thanks** to continue without one. You can always return to **People → Chairman → Set up**.

1. Choose **Yes, set it up**, enter an unused name and choose whether the chairman should guide discussions automatically.
2. Choose **Open in Orca**. Roundtable uses Orca’s local desktop accessibility controls to open the New bot window and fill in the name and advisory identity. It can switch the sidebar to Workspaces. It does not capture screenshots or submit the form.
3. Review the local bot and click **Create** in Orca. Leave projects, automations and extra connections empty. Roundtable checks for the new bot for up to two minutes while setup is open and connects it once its identity and owner Home Chat are verified.

Automatic form filling was tested on English-language Orca for Windows. If the controls differ or desktop access is unavailable, use **Set up manually**. Check for an existing draft, then open **Workspaces → Bots → + → New bot**, enter the supplied name and identity and create the local bot. Open its Home Chat and choose **Connect** in Roundtable. If you closed setup, choose **Finish setup** in People. Reopening setup never submits or opens a second native form.

Roundtable verifies the newly created local bot and its owner Home Chat before linking. Setup sends no messages. The link stays with this installation across meetings. Upgrades keep the previously chosen bot by ID and preserve its automatic setting. A missing or busy bot is never replaced by another with the same name.

Use **People → Chairman → Manage** to change automatic guidance, turn the chairman off or turn it back on. To start over, turn it off, reopen Manage and choose **Disconnect**. This leaves the bot and its chats in Orca.

- Type **@** and choose the chair to ask a direct question, even with automatic guidance off. For example, **@Atlas which option would you choose?** gets one public reply from Atlas. Tag advisors in the same message to hear their answers before the chair responds. If the chair shares an advisor's name, use **@Chair**. Mentions are highlighted as you type and in the chat.
- **Ask [name]** invites the chair to identify a trade-off, ask a focused question or call out a settled decision. **Continue** lets the board respond.
- **Summarize** and **Plan → Create decision brief** ask the chair for the recommendation, strongest objection, uncertainty and next step. Without a chair, the first selected participant summarizes.
- Turn on **Guide discussions automatically** to let the chairman review independent opening replies. The chairman can recommend a decision immediately, ask you for missing information, or steer a follow-up discussion. After follow-ups the chairman gets a final review to make a recommendation or ask you a question. Recommendations appear in **Plan**. No automatic reviews run on retries or summaries, or when all advisors stay quiet.
- The chair receives an excerpt of the current topic’s shared text. Roundtable excludes private notes, raw captures and error messages. The bot’s Home Chat and memory can retain meeting content. The bot retains its own permissions. Advisory instructions do not enforce a tool sandbox. Use a dedicated bot and review its permissions before sharing sensitive information.
- The trusted worker uses the local Orca CLI. The message passed to agent send can be visible in local process arguments. Roundtable checks the exact bot and owner chat, waits for the request receipt and verifies the reply against the current request. Stopping the panel’s wait cannot recall a submitted chat message. If delivery is uncertain, check the Home Chat before sending again.

## Join a meeting on Orca Mobile

1. After the first message, select **Mobile** in Roundtable on desktop. For a read-only view, leave the checkbox off. To participate, choose **Allow replies from this tab**. Select **Open mobile tab**.
2. On a [paired phone](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/mobile.mdx), open the same workspace. In the session sidebar, select the **Roundtable · Mobile** browser tab. Choose **Mobile** for the phone layout. Keep the desktop connected and the Roundtable panel open.
3. In **Chat**, type a message and tap **Send**. Tap **@** or type it to choose an advisor or the chairman. Messages appear as **You** in the desktop meeting and can interrupt pending replies. They use the desktop’s **Chat only** or **Web search** setting. Switch out of **Full tools** on desktop before replying. **Notes**, pins and **Plan** are read-only.
4. Choose **Stop sharing** in the desktop panel or close the browser tab. Opening a new meeting or restarting the worker also ends the view. To reconnect after refreshing the tab, open a fresh mobile tab from Roundtable.

Sharing is off by default. Anyone who can view the paired browser tab can read this meeting, including private notes and earlier topics in the same meeting. If you allow replies, anyone controlling that tab can send as you and use your provider quota. To change modes, stop sharing and open a new tab.

The worker serves one tab on a temporary desktop loopback address for up to two hours. The tab claims a single-use connection within 90 seconds. Reply permission lasts only for that connection. No public URL or LAN listener is created.

### iPhone Duo and resizable windows

Keep the same Orca browser tab open when folding or rotating the phone. The layout follows the space Orca gives the page. On the cover display and in narrow windows, choose **Chat**, **Notes** or **Plan**. At 600 × 441 CSS pixels or larger, the discussion stays on the left while you switch between **Notes** and **Plan** on the right. Each side scrolls independently. Tap **Latest** to follow new messages again after scrolling up.

## Grok and DeepSeek

- **DeepSeek · Free via OpenCode** appears in People and New meeting when Orca lists `opencode/deepseek-v4.1-flash-free` for the local OpenCode CLI. Choose it and click **Invite DeepSeek**. It uses the OpenCode seat. If OpenCode is already invited, select that seat and choose the free model there. Use **@DeepSeek** in chat. The separate **DeepSeek API** tile is for direct or linked accounts.
- This [limited-time OpenCode model](https://opencode.ai/docs/console/models/) needs no DeepSeek API balance. Roundtable sends shared text and any supplied page excerpt through OpenCode, which may retain session history. It runs a temporary OpenCode 2 advisor with tools denied in all meeting modes. Roundtable checks the effective rules before sending a prompt. It stops if the model or permissions cannot be confirmed. If OpenCode reports a free usage limit, retry after the indicated delay. There is no automatic switch to paid inference.

- **Grok** uses the signed-in Grok CLI. Roundtable checks PATH and the user’s .grok/bin directory. Chat only denies tool calls. Web search allows the built-in web search tool. Full tools uses the CLI’s normal tools with noninteractive permissions. Cross-session memory and subagents are disabled.
- Select **DeepSeek API** in People or New meeting. When no reusable login is found, choose **Use an API key instead**. Enter a DeepSeek API key in the masked field. **Save key and choose model** checks the model list without sending chat content, then stores the verified key through Orca’s OS-protected secret store. This requires the secrets:own grant. If OS protection is unavailable, Roundtable refuses to save the key. **Remove key** in People deletes it from Roundtable and removes DeepSeek from the lineup. It does not revoke the key at DeepSeek.
- [DeepSeek](https://api-docs.deepseek.com/guides/anthropic_api/) receives shared context directly at api.deepseek.com. Its default is deepseek-flash. Chat only sends no tools, Web search enables [DeepSeek web search](https://api-docs.deepseek.com/guides/web_tools/) and Full tools also allows reading URLs. DeepSeek has no local CLI tools. API usage can incur charges. No key is included in meeting storage, model prompts, exports or CLI arguments.

## Tools and models

- **Web search** is the default. Ask a question normally, including follow-ups like “Can you look that up?” Roundtable asks the providers to use their own search tools when needed. Queries can leave the machine. Search activity reported by the provider is labeled **Searched web**. Check the linked sources for freshness and accuracy. A badge does not verify a claim.
- **Chat only** disables the built-in search tools for this discussion. The AI providers still receive your messages. Summaries always use chat only.
- **Full tools** is opt-in for the next discussion, including automated follow-ups. It loads the CLI's ordinary configured tools and integrations. They may read local files and access connected services. Only enable it for trusted topics. Each CLI retains its permissions, Codex runs read-only, Gemini stays in plan mode, and a tool needing an interactive approval may be unavailable. Full tools resets to the previous basic mode after the discussion and is never saved as a preference.
- Click an advisor in **People** or **New meeting**. Choose a model, then **Invite** or **Save**. Use the icon rail to switch advisors, or search across connected advisors by name or model. Enter a custom model ID in search if needed. **Provider default** lets the provider decide. **Remove** takes an advisor out of the room. Canceling New meeting discards draft selections.
- The menu requests live model lists from Orca or connected API providers. When discovery fails, the menu offers suggestions where available. **Refresh from Orca** clears the model cache. Model availability depends on the installed CLI and account. Effort and Fast appear for supported models. Changing either pins that model. Fast may increase cost.

## Website reviews and topic changes

In **Web search** or **Full tools**, send a public HTTPS link in a message. Roundtable opens your first HTTPS link and shares the desktop and phone views plus a short text excerpt with vision-capable participants. Text-only advisors receive the excerpt. The **Desktop + mobile** badge means the request included both images. Use a vision-capable model. Each request that includes images may cost more. **Continue** can refresh it. Website follow-ups can reuse your most recent link within this topic. Page requests go directly to the site from your computer and reveal your IP to the site. Avoid private or one-time links. **Chat only** and summaries never use the shared reader. Claude can also use WebSearch and WebFetch in web-enabled modes without interactive prompts.

Roundtable starts an installed Edge or Chrome browser with a fresh temporary profile. It runs page scripts and captures the visible portion at 1366 × 900 and 390 × 844 CSS pixels. These are two views of the same page. They do not show the rest of a long page or prove how links work. The reader checks public HTTPS addresses on port 443, including redirects and browser resources. It serves bounded GET requests without your signed-in browser cookies. Some sites may block automated requests or require login. If rendering fails, the fallback supplies up to 4,500 text characters from the first MiB of HTML or plain text when possible.

The worker releases its image cache after discussion, with an expiry for abandoned requests. Codex gets temporary JPEG files, Grok gets a temporary JSON file, Claude and Gemini get inline images and [DeepSeek Flash](https://api-docs.deepseek.com/guides/vision/) uses image inputs on the chat completions endpoint. Gemini requires plan mode and an image-capable ACP session. Roundtable removes temporary inputs after use and keeps the images out of meeting storage and exports. As with ordinary messages, provider logs and usage policies apply.

Click **New topic** above the composer, then send a message. You can also start with “New topic” or “/topic”. Prior messages stay visible in the transcript. The new subject gets its own model context, plan, and brief. All pins remain in Notes. A fresh audit or review request containing an HTTPS URL starts a topic automatically unless it looks like a comparison or follow-up. Use Reply to preserve context.

## Working with a meeting

The reply arrow quotes the selected message in context and addresses that AI first. All messages are shared. Click a speaker's name to see its discussion. **Notes** shows pinned replies and a private scratchpad. **Plan** leads with the question and the latest brief or blocker. Expand views, challenges, pins and shared links to inspect the evidence. Click a viewpoint to jump back to chat. Creating or refreshing the brief uses one AI call. **Export brief** saves a Markdown copy. Widen the panel to keep chat and a side pane visible together.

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

- Each local CLI turn starts a fresh process in a new temporary directory. No existing Orca chats are read. Most prompts use standard input. Kimi and Devin use process arguments and Grok visual turns use a temporary JSON prompt file. The plugin does not request workspace access. Direct DeepSeek API connections use a separate HTTPS request from the worker.
- Gemini gets `--skip-trust` for that process only, after Roundtable checks that its newly created turn directory is still a directory and empty. The worker refuses that turn if the check fails. Gemini stays in plan mode. Roundtable does not change global folder trust or add the project to the trusted folders list.
- The Node worker runs with the OS user's permissions. The plugin requests `storage:own` for the current meeting, notes and preferences. This storage is not a secret vault. The selected CLIs use their own credentials, providers, usage allowances and data policies. Their own logs and history can persist after a meeting is cleared.
- Selecting a new participant shares the original topic and recent discussion with it on its next request. Use content suitable for all participants. In Web search and Chat only, Codex disables shell and apps and ignores user settings, Claude uses restricted mode with an explicit tool list, Gemini loads a per-process policy in plan mode and Grok limits built-in tools. These settings do not guarantee complete isolation.
- Each message or **Continue** starts a discussion. Advisors can respond concurrently and pass when they have nothing new. New replies that arrive while an advisor is busy are combined for its next request. Without an automatic chairman, the discussion stops when resolved or quiet. Use **Stop** to interrupt. Requests, including passes and failures, can count toward usage.
- In open chat a safeguard limits runaway discussions to twice the number of eligible advisors plus two for an automatic chairman, with a minimum ceiling of six and a usual maximum of twelve requests, including chair reviews. Larger boards allow enough requests for each eligible opening plus three for chair reviews and a follow-up when automatic guidance is active. Discussion can finish much earlier. Near the 60-message storage limit there may be insufficient space for follow-ups or a chairman review.
- There are up to 60 messages per meeting. Host messages are limited to 2,000 characters, replies to 4,000, and each prompt to 24,000. Earlier messages may fall out of context. Export keeps the entire displayed discussion.
- Each request times out after 105 seconds. A failing speaker is skipped for the remainder of that run. After the discussion pauses, **Retry Gemini** (or the relevant name) sends just one request to that participant with the current discussion. Other participants are not called. An interrupted request might already have counted toward usage, so retries are manual.
- Saving files in a loaded development folder can interrupt a meeting. Make edits while the panel is idle. After a reload, completed messages remain and requests do not resume automatically.

## Verification

```powershell
orca plugin types . --json
orca plugin test . --json
orca plugin check . --json
```

The offline tests use scripted replies and local Node stand-ins. They never call a model. With the development dependencies in package.json available, run `npm run typecheck` as well. Orca's check command does not render HTML panels. To verify a loaded panel without sending a prompt, run the following.

```powershell
orca plugin dev request . room.roster --json
orca plugin shot local.roundtable --panel roundtable --width 340 --json
orca plugin logs local.roundtable --json
```
