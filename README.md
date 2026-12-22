# Usage Panel

A Claude Code mod that docks a **Usage** pane on the right with live stats for the session you're in, plus totals kept across every session.

## What it shows

- **Context window**: how full it is, and the tokens used.
- **Plan usage**: your current-session (5-hour) and weekly limits, when each resets, and where each is heading at the pace so far. It warns you when a limit would run out before it resets.
- **Usage credits**: an estimated balance that counts down while a plan limit is used up, plus your monthly spend limit if you have one.
- **Cost**: this session and all time. These are Claude Code's own estimates at API rates, not a bill.
- **Tokens**: input, output, cache read and cache write, for this session and all time.
- **Details**, behind a button: the model, when the session started, your messages, Claude's replies, sessions, and the average cost per reply and per session.

It is live: while the pane shows, the figures and countdowns move on every second, and tokens climb during a long reply rather than at its end.

Subagent tokens are counted in the totals but not as replies. `/clear` starts a new session; a resumed session carries on from its own counts.

## Install

Needs Claude Code 2.1.333 or newer (`claude --version`).

At the prompt of a Claude Code terminal session, including a cloud session:

```
/plugin install usage-panel --marketplace CatFlinger5000/Claude-Usage-Panel
```

Answer `y` to add the marketplace, then press Enter to pick the user scope. The pane opens straight away, and in every session after that.

It opens by itself only where it fits beside the conversation: in Claude Code's fullscreen layout, in a terminal at least 144 columns wide. Anywhere else, run `/usage-panel`. Where there is no room beside the conversation, it shows a short version above the prompt.

From a shell:

```bash
claude plugin install usage-panel --marketplace CatFlinger5000/Claude-Usage-Panel
```

In the desktop app, where `/plugin` doesn't run: click + next to the prompt box, then Plugins → Add marketplace with `CatFlinger5000/Claude-Usage-Panel`, then Add plugin.

To update, run `claude plugin marketplace update claude-usage-panel`, then `claude plugin update usage-panel@claude-usage-panel`, and start a new session. Claude Code doesn't update it by itself unless you turn on auto-update for this marketplace in `/plugin`. To remove it, run `claude plugin uninstall usage-panel@claude-usage-panel`.

If the update says you already have the latest version but this page has a newer one, your copy was installed from this repository's old address. Run `claude plugin marketplace remove claude-usage-panel`, then the install command above.

## Commands

| Command | What it does |
| --- | --- |
| `/usage-panel` | Opens the pane, and prints the main figures as text |
| `/usage-panel credits 12.78` | Sets your usage-credit balance (copy it from Settings → Usage → Current balance) |
| `/usage-panel credits` | Shows the estimated balance left |

The commands work while Claude is busy, and their answers aren't sent to Claude, so checking your usage doesn't add to it.

Claude Code doesn't give mods the credit balance, so you enter it once, with **Add balance** in the pane or the command above, and the pane counts down from there. Auto-reload top-ups aren't seen, so re-enter the balance after one.

## Your data

Totals, each session's cost and the balance you typed in stay in Claude Code's own plugin storage, on the machine it runs on. A cloud session runs on a machine of its own, so its totals are separate from your computer's. The mod makes no network requests, runs no other programs, and never saves your prompts or Claude's replies.

## Starting totals

The first time the mod runs, the all-time totals start from `baseline.json`, which ships as zeros. It is read only that once, so to include history from before you installed the mod, fork this repository, put your numbers in `baseline.json`, and install from your fork.

## Development

```
hooks/register.tsx    the mod: hooks, slash command and pane
types/index.d.ts      state types
tests/usage.test.tsx  tests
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
