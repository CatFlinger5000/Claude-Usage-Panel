<img src=".claude-plugin/icon.svg" width="72" alt="Usage Dial icon">

# Usage Dial

A Claude Code mod that docks a live dial for your Claude usage beside the conversation: how full the context window is, your plan limits, credits, cost, tokens and lines of code, for the session you're in and across every session.

![Usage Dial as a small widget, docked, with circles, being customized, and in the full window](assets/pane.png)

*Drawn from the pane's own layout with sample figures.*

## What it shows

- **Context window**: how full it is, and the tokens used.
- **Plan usage**: your current-session (5-hour) and weekly limits, when each resets, and where each is heading at the pace so far. It warns you when a limit would run out before it resets.
- **Usage credits**: an estimated balance that counts down while a plan limit is used up, plus your monthly spend limit if you have one.
- **Cost**: this session and all time. These are Claude Code's own estimates at API rates, not a bill.
- **Tokens**: input, output, cache read and cache write, for this session and all time.
- **Lines of code**: what Claude added and removed, by language (JavaScript, Python and about 30 more), for this session and all time.
- **Details**, behind a button: the model, when the session started, your messages, Claude's replies, sessions, the average cost per reply and per session, and the version of Usage Dial.

**Customize**, at the top of the pane, sets how each widget looks: small, medium or large, and a bar or a circle. Your choices are kept for every session. The terminal can't draw circles, so there it sets the size only.

**In the desktop app** it is one quiet line above the message box: context, session and week with their circles, and the cost. **Usage** opens everything in the same place, and **Close** folds it up again. If you'd rather have it beside the conversation, **Side panel** in the opened view puts it there, under a tab that the app labels as a plugin's.

**In a terminal** it is a pane beside the conversation. A pane fits its room: one column when docked, or up to four side by side in the full window.

It is live: every figure is checked once a second and shows as soon as it changes, and the time until a limit resets counts down by the second. When nothing else has changed, only the countdown is redrawn; where the app can't draw it by itself, the pane is redrawn with it. The figures wait while you scroll. In the small widget, in VS Code and in the mobile apps, that time goes by the minute.

Claude Code learns how much of a plan limit is used from Claude's replies. So between replies those percentages stand still, and what you use in another chat shows after the next reply in this one.

Lines of code are counted from the first session with version 0.4.0 or newer: what Claude's file tools write, and what its shell commands write where Claude Code reports it. That is in the project's git folder, and not in every kind of session. Commands that bring in existing code, such as `git pull` or switching branches, aren't counted, nor are Markdown, JSON and other text or data files.

Claude Code gives mods the session limit and the weekly limit for all models, but not a weekly limit for one model, such as Fable. If it starts to, the pane shows that limit under its own name.

Subagent tokens are counted in the totals but not as replies. `/clear` starts a new session; a resumed session carries on from its own counts.

## Install

Needs Claude Code 2.1.333 or newer (`claude --version`).

**Do you have Usage Panel?** That is what Usage Dial was called before version 0.4.0. Close your other Claude Code sessions and remove the old copy first, or the install below won't find the new name:

```bash
claude plugin marketplace remove claude-usage-panel
```

It warns that saved data goes too. Your totals and balance are kept all the same, and Usage Dial takes them over the first time it runs.

At the prompt of a Claude Code terminal session, including a cloud session:

```
/plugin install usage-dial --marketplace CatFlinger5000/Claude-Usage-Panel
```

Answer `y` to add the marketplace, then press Enter to pick the user scope. The pane opens straight away, and in every session after that.

It opens by itself only where it fits beside the conversation: in Claude Code's fullscreen layout, in a terminal at least 144 columns wide. Anywhere else, run `/usage-dial`. Where there is no room beside the conversation, it shows a short version above the prompt.

From a shell:

```bash
claude plugin install usage-dial --marketplace CatFlinger5000/Claude-Usage-Panel
```

In the desktop app, where `/plugin` doesn't run: click + next to the prompt box, then Plugins → Add marketplace with `CatFlinger5000/Claude-Usage-Panel`, then Add plugin.

### In every chat on your Claude account

An install on your computer doesn't reach cloud sessions. To have Usage Dial in every new cloud session, and in every terminal session where you're signed in to Claude, add it to your account once:

1. Open [claude.ai/customize/plugins](https://claude.ai/customize/plugins).
2. Choose Add → Add marketplace → Add from a repository, and enter `CatFlinger5000/Claude-Usage-Panel`.
3. Find Usage Dial under Discover and choose Add.
4. Start a new session. Sessions that are already open don't change.

A few things to know:

- For sessions the desktop app runs on your own computer, install it there as above too. Claude's documentation doesn't say clearly whether account plugins load in them.
- Where both are present, the copy installed on the computer is the one that runs.
- It works in Claude Code only, not in ordinary Claude chats.
- Each cloud session starts on a fresh machine, so there "All time" covers that session alone, and the credit balance has to be entered again.

### Update or remove

To update, run `claude plugin marketplace update usage-dial`, then `claude plugin update usage-dial@usage-dial`, and start a new session. Claude Code doesn't update it by itself unless you turn on auto-update for this marketplace in `/plugin`. To remove it, run `claude plugin uninstall usage-dial@usage-dial`.

## Commands

| Command | What it does |
| --- | --- |
| `/usage-dial` | Opens the pane; in the desktop app, opens or closes the full view above the message box. Where neither can be shown, it prints the main figures instead |
| `/usage-dial 12.78` | Sets your usage-credit balance (copy it from Settings → Usage → Current balance). `/usage-dial credits 12.78` does the same |
| `/usage-dial credits` | Shows the estimated balance left |

The commands work while Claude is busy, and their answers aren't sent to Claude, so checking your usage doesn't add to it.

Claude Code doesn't give mods the credit balance, so you enter it once and the pane counts down from there. **Add balance** in the pane opens the page that shows it, [Settings → Usage](https://claude.ai/settings/usage); type the figure in the field below the link. Auto-reload top-ups aren't seen, so re-enter the balance after one.

## Troubleshooting

- **The pane doesn't open.** Run `/usage-dial`. If Claude Code doesn't know the command, check that `claude --version` is 2.1.333 or newer and that `claude plugin list` shows usage-dial as enabled, then start a new session.
- **It says "No limit reading yet" or "Waiting for the first reply".** Claude Code passes those figures on with Claude's replies, so they come with the first one. An API key has no plan limits to show.
- **The credit balance is off.** It is an estimate. Press **Update balance** and type in the current figure.
- **The totals on two machines differ.** Each machine keeps its own.

For anything else, [open an issue](https://github.com/CatFlinger5000/Claude-Usage-Panel/issues) with your Usage Dial version, at the end of **Show details**.

## Your data

Totals, each session's cost and counts, how you set the widgets, and the balance you typed in stay in Claude Code's own plugin storage, on the machine it runs on: the files that start with `usage-dial` in `~/.claude/plugins/store`. Uninstalling leaves them there, so delete them if you want the data gone. A cloud session runs on a machine of its own, so its totals are separate from your computer's. The mod makes no network requests, runs no other programs, and never saves your prompts, Claude's replies or your code: of a file Claude edits, it keeps only the language and the number of lines. If you had Usage Panel, it reads that mod's saved totals once, to bring them over.

## Starting totals

The first time the mod runs, the all-time totals start from `baseline.json`, which ships as zeros. It is read only that once, so to include history from before you installed the mod, fork this repository, put your numbers in `baseline.json`, and install from your fork.

## Development

```
hooks/register.tsx    the mod: hooks, slash command and pane
types/index.d.ts      state types
tests/usage.test.tsx  tests
CHANGELOG.md          what changed in each version
```

Run it from a clone with `claude --plugin-dir .`, and check a change with:

```bash
claude plugin validate . --profile directory
```

```bash
claude plugin test .
```

The version lives in `.claude-plugin/plugin.json`. Raise it with every release, or installed copies won't update.

## License

[MIT](LICENSE)
