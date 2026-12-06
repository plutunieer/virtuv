# Virtuv

Plan first. Then let Claude Code build.

Virtuv is a Mac app: on the left your Claude Code terminal, on the right your idea as a flowchart with short,
testable requirements. You comment, move blocks and answer Claude's open questions. Nothing gets built until you
click **Approve** — then Claude builds exactly that version in the same terminal: code, independent review, test, commit.

## Requirements

- macOS (only tested on Macs with Apple chip)
- [Node.js](https://nodejs.org) 23.6 or newer
- [Claude Code](https://claude.com/claude-code), installed and logged in with your Claude subscription

Claude Code is the default. Grok is optional; see below. You do not need Grok to keep using Virtuv as you do today.

## Install and start

```bash
git clone https://github.com/plutunieer/virtuv.git
cd virtuv
npm install
npm run app:start
```

## Build your own .dmg

```bash
npm run app
```

The .dmg lands in `release/` and is built for Apple chip (arm64) only. Raise `version` in `package.json` before
building again. The app is ad-hoc signed (no Apple developer account): if macOS blocks it, go to
**System Settings → Privacy & Security** and click **Open Anyway**.

## Claude Code plugin

Prefer working in your normal terminal? Use the plugin instead: [plutunieer/virtuv-plugin](https://github.com/plutunieer/virtuv-plugin).

## Use Grok instead of Claude Code

The workbench can start [Grok Build](https://docs.grok.com/build/overview) (`grok`) in the terminal instead of Claude Code.
Planning, the independent review, and building then go through Grok. Claude stays the default, and its flags and
checks are unchanged until you switch.

Install the CLI and sign in (browser, or an API key for scripts):

```bash
curl -fsSL https://x.ai/cli/unified/install.sh | bash
grok
```

The independent SMART review runs headless through that same CLI. If the CLI is not installed, Virtuv calls the
[xAI API](https://docs.grok.com/developers/quickstart) instead. Create a key in the [xAI console](https://console.x.ai/) and export it
(never commit it):

```bash
export XAI_API_KEY="your_api_key"
# optional: export XAI_MODEL="grok-4.7"
```

Switch provider in the app (the **Claude Code / Grok** menu; it applies to the next chat) or before start:

```bash
export URS_APP_ANBIETER=grok   # or VIRTUV_PROVIDER=grok
npm run app:start
```

`claude` (or leaving the variable unset) is Claude Code. A value in the environment wins over the menu.
The first time a Grok chat starts, Virtuv adds an `urs-werkbank` block to `.grok/config.toml` in the project
so Grok can see the plan tools. It does not get the app key, so it still cannot approve.

Why this route: Grok Build is a terminal agent with the same shape as Claude Code (session, system prompt, MCP,
deny rules). The xAI HTTP API is the documented fallback for the one-shot review when that CLI is not there.
A raw API loop would not match the terminal on the left.

## External agent

A Grok chat (or any other agent) that runs **on this Mac**, not inside Virtuv's terminal, can drive the same
plan-first flow over HTTP. Virtuv listens only on `127.0.0.1`. Each start creates a random agent key, separate
from the Mac app's window key. The agent key cannot approve.

When you start with `npm start`, Virtuv prints the key. It also writes `~/.urs-app/agent.json` (mode `0600`)
with `base`, `header`, and `key`. In the Mac app, open **Agent** in the header and copy the key. That panel
is available only to the app window. If both the app and `npm start` are running, the file names whichever
started last; the panel and the printed line always match their own process.

```bash
KEY=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.env.HOME+"/.urs-app/agent.json","utf8")).key)')
BASE=http://127.0.0.1:8812   # Mac app picks another port; see agent.json
H="x-urs-agent: $KEY"
```

| Call | What it does |
| --- | --- |
| `GET $BASE/api/agent` | Short status. Needs the agent key. |
| `POST $BASE/api/agent/plan` | Create the next version (`projekt_ordner`, `urs`, and `stand` from the last feedback when the user has commented). Does not build. |
| `GET $BASE/api/agent/feedback?projekt_ordner=` | Open comments, answers, unanswered questions, diagram edits, and `stand`. |
| `GET $BASE/api/agent/approval?projekt_ordner=` | Whether this app has a real approval. `darfBauen` is false until then. |
| `GET $BASE/api/agent/approved?projekt_ordner=` and `POST $BASE/api/agent/build` | The approved spec, or an error. Refused until you click **Approve**. |

There is no approve call. `POST /api/agent/freigeben` is rejected. A `projekt.json` that merely claims approval
is not enough: Virtuv also checks the approval record it wrote when you clicked **Approve**. Send `stand` back
on the next plan so you do not overwrite comments you have not read.

Claude Code in the app does not use this HTTP API. It still talks to the stdio MCP tools (`urs_submit`,
`urs_get_feedback`, `urs_get_approved`), which also cannot approve.

## Security

Virtuv listens only on `127.0.0.1`. In the Mac app every request needs a random key created at each start.
The browser and plugin mode (`npm start`, the plugin) has no such key yet: other programs on your Mac can reach
the pages. The agent API is the exception: it always requires the per-start agent key, including under `npm start`.
The approval lock guards against mistakes; it is not a hard security boundary. The agent key is not the window
key, and neither key is passed into the Claude or Grok terminal.

## Tests

```bash
npm test
```

## License

MIT — see [LICENSE](LICENSE).
