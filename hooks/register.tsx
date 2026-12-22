import { atom, read, update } from 'claude-code'
import type { EngineInterface, PromptOrigin, Register } from 'claude-code'

import type { Credits, Lifetime, Limit, Live, SessionCounts, Tokens } from '../types'

const PANE = 'usage'
const TITLE = 'Usage'

// Keys in $.store, which every session shares.
const STORE_KEY = 'lifetime'
const CREDITS_KEY = 'credits'
const COUNTS_KEY = 'sessionCounts'

// How many sessions' own counts are kept, for when one is resumed.
const KEPT_SESSIONS = 100

const USAGE = 'Usage: /usage-panel, /usage-panel credits, or /usage-panel credits <balance> (for example 12.78)'

const ZERO: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

const NO_COUNTS: SessionCounts = { ...ZERO, messages: 0, replies: 0, lastTurnTokens: 0, model: '' }

const live = atom({ plugin: 'usage-panel', key: 'live' } as const, {
  ...NO_COUNTS,
  sessionId: '',
  contextWindow: 0,
  costUsd: 0,
  limits: [],
  startedAt: 0,
} as Live)

const lifetime = atom({ plugin: 'usage-panel', key: 'lifetime' } as const, {
  ...ZERO,
  messages: 0,
  replies: 0,
  sessions: 0,
  costUsd: 0,
  since: '',
} as Lifetime)

// Claude Code does not give mods the credit balance, so the person enters it once
// (/usage-panel credits 12.78) and the pane counts down from it.
const credits = atom({ plugin: 'usage-panel', key: 'credits' } as const, null as Credits | null)

const total = (t: Tokens) => t.input + t.output + t.cacheRead + t.cacheWrite

// Each unit starts where the one below would round up to 1000 of itself.
function short(n: number): string {
  if (n >= 999_950_000) return `${(n / 1e9).toFixed(2)}B`
  if (n >= 999_950) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 1e4) return `${(n / 1e3).toFixed(1)}K`
  return String(Math.round(n))
}

function usd(n: number): string {
  if (n >= 999.995) return `$${Math.round(n).toLocaleString('en-US')}`
  return n > 0 && n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`
}

// A bar as each surface draws one: a full row in the terminal, in the colors of Claude's own
// usage bar there; a thin line in an app, in the theme colors every surface has.
function barStyle(percent: number, isTerminal: boolean) {
  const calm = isTerminal ? 'rate_limit_fill' : 'suggestion'
  return {
    height: isTerminal ? 1 : 0.3,
    track: isTerminal ? 'rate_limit_empty' : 'promptBorder',
    fill: percent >= 90 ? 'error' : percent >= 75 ? 'warning' : calm,
  }
}

function duration(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  const h = Math.floor(minutes / 60)
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`
  return h > 0 ? `${h}h ${minutes % 60}m` : `${minutes}m`
}

function resetText(iso: string, now: number): string {
  const at = new Date(iso)
  const ms = at.getTime() - now
  if (Number.isNaN(ms)) return ''
  if (ms <= 0) return 'Resetting now'
  // \s, not a space: newer runtimes put a narrow no-break space before AM and PM.
  const time = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(':00', '').replace(/\s/g, '').toLowerCase()
  const sameDay = at.toDateString() === new Date(now).toDateString()
  const when = sameDay ? time : `${at.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}, ${time}`
  return `Resets ${when} · in ${duration(ms)}`
}

// The same titles Claude's /usage screen uses.
function limitTitle(kind: string): string {
  if (kind === 'five_hour') return 'Current session'
  if (kind === 'seven_day') return 'Current week (all models)'
  if (kind === 'spend_limit') return 'Monthly spend limit'
  return kind.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())
}

// As it fits beside a bar in the short view.
function shortTitle(kind: string): string {
  if (kind === 'five_hour') return 'Session'
  if (kind === 'seven_day') return 'Week'
  if (kind === 'spend_limit') return 'Spend'
  return limitTitle(kind).slice(0, 8)
}

const toLimits = (rateLimits: Limit[]): Limit[] =>
  rateLimits.map(r => ({ kind: r.kind, percentUsed: r.percentUsed, resetsAt: r.resetsAt }))

// Credits pay for usage only while a plan limit is used up; then the session's
// cost, at API rates, is what they are charged. A reading past its reset is stale.
const isUsedUp = (limits: Limit[], now: number) =>
  limits.some(
    l =>
      (l.kind === 'five_hour' || l.kind === 'seven_day') &&
      l.percentUsed >= 100 &&
      !(l.resetsAt && new Date(l.resetsAt).getTime() <= now),
  )

const creditsLeft = (c: Credits) => Math.max(0, c.balanceUsd - c.spentUsd)

// "12.78", "$12.78" or "$1,234.50"; undefined for anything else, "12,78" included,
// so a mistyped balance is never saved as some other amount.
function parseBalance(text: string): number | undefined {
  const m = /^\$?\s*(\d+|\d{1,3}(?:,\d{3})+)(\.\d{1,2})?$/.exec(text.trim())
  return m ? Number(`${m[1]!.replace(/,/g, '')}${m[2] ?? ''}`) : undefined
}

// Prompts the person did not write: notifications, schedules, other sessions, other mods.
const NOT_THE_PERSON: ReadonlySet<PromptOrigin['kind']> = new Set([
  'task-notification',
  'scheduled-trigger',
  'peer',
  'peer-send-message',
  'projects-relay',
  'coordinator',
  'observer',
  'observer-activity',
  'auto-continuation',
  'plugin',
])

// Counting must never get in the way of the session: a failure is logged and the
// next event catches up.
async function quietly($: EngineInterface, work: () => Promise<unknown>) {
  try {
    await work()
  } catch (error) {
    try {
      $.ui.log(`usage-panel: ${error instanceof Error ? error.message : String(error)}`)
    } catch {}
  }
}

// Changes one stored value. Open sessions share the store and one session's hooks can
// overlap, so the write lands only on the version it was worked out from, else it is
// worked out again. Answering `old` itself writes nothing.
async function change<T>($: EngineInterface, key: string, next: (old: T | undefined) => T | Promise<T>): Promise<T> {
  for (let tries = 0; tries < 25; tries++) {
    const { value, version } = await $.store.get(key, { isVersioned: true })
    const old = value as T | undefined
    const wanted = await next(old)
    if (wanted === old) return wanted
    const { isSet } = await $.store.set(key, wanted, { ifVersion: version })
    if (isSet) return wanted
  }
  throw new Error(`could not save ${key}: other sessions kept writing it`)
}

// The first run's totals, seeded from baseline.json.
async function firstTotals($: EngineInterface): Promise<Lifetime> {
  let seed: Record<string, unknown> = {}
  try {
    seed = JSON.parse(await $.fs.read(`${$.plugin.root}/baseline.json`)) ?? {}
  } catch {}
  const seeded = (key: string) => {
    const n = Number(seed[key])
    return Number.isFinite(n) && n > 0 ? n : 0
  }
  return {
    input: seeded('input'),
    output: seeded('output'),
    cacheRead: seeded('cacheRead'),
    cacheWrite: seeded('cacheWrite'),
    messages: seeded('messages'),
    replies: seeded('replies'),
    sessions: seeded('sessions'),
    costUsd: 0,
    since: new Date(await $.clock.now()).toISOString(),
  }
}

async function changeLifetime($: EngineInterface, next: (old: Lifetime) => Lifetime | Promise<Lifetime>) {
  const saved = await change<Lifetime>($, STORE_KEY, async old => next(old ?? (await firstTotals($))))
  await update($, lifetime, () => saved)
}

// Adds to this session's counts and to the all-time totals. The session's own come
// first, in memory, so the pane stays right even where the store cannot be written.
async function count($: EngineInterface, add: Partial<Tokens> & { messages?: number; replies?: number }, last: Partial<SessionCounts> = {}) {
  const plus = <T extends Tokens & { messages: number; replies: number }>(to: T): T => ({
    ...to,
    input: to.input + (add.input ?? 0),
    output: to.output + (add.output ?? 0),
    cacheRead: to.cacheRead + (add.cacheRead ?? 0),
    cacheWrite: to.cacheWrite + (add.cacheWrite ?? 0),
    messages: to.messages + (add.messages ?? 0),
    replies: to.replies + (add.replies ?? 0),
  })
  const { sessionId } = await update($, live, l => ({ ...plus(l), ...last }))
  await change<Record<string, SessionCounts>>($, COUNTS_KEY, (all = {}) => {
    const { [sessionId]: mine = NO_COUNTS, ...others } = all
    return Object.fromEntries([...Object.entries(others), [sessionId, { ...plus(mine), ...last }] as const].slice(-KEPT_SESSIONS))
  })
  await changeLifetime($, plus)
}

// The all-time cost is the sum of each session's own total, as /cost reports it, so
// reloads, resumes and missed measurements cannot lose or double-count any of it.
// A session is counted when its cost is first noted.
async function recordCost($: EngineInterface, id: string, cost: number, limits: Limit[]) {
  let spent = 0
  const now = await $.clock.now()
  await changeLifetime($, old => {
    const before = old.sessionCosts?.[id]
    // Totals counted before v0.2.1 were increments that cannot be split by session; they restart here.
    spent = before === undefined ? 0 : cost - before
    if (before !== undefined && spent <= 0) return old
    const sessionCosts = { ...old.sessionCosts, [id]: cost }
    return {
      ...old,
      sessions: old.sessions + (before === undefined ? 1 : 0),
      sessionCosts,
      costUsd: Object.values(sessionCosts).reduce((a, b) => a + b, 0),
      costSince: old.sessionCosts ? old.costSince : new Date(now).toISOString(),
    }
  })
  if (spent > 0 && isUsedUp(limits, now)) {
    await change<Credits | undefined>($, CREDITS_KEY, old => old && { ...old, spentUsd: old.spentUsd + spent })
  }
  await loadCredits($)
}

async function loadCredits($: EngineInterface): Promise<Credits | null> {
  const saved = ((await $.store.get(CREDITS_KEY)) as Credits | undefined) ?? null
  await update($, credits, () => saved)
  return saved
}

// Points the pane at the session that is open now, picking up its counts where they
// were left. Just after a /clear or a resume a read can still answer the session
// before, so nothing is carried over from a value with another session's id.
async function openSession($: EngineInterface) {
  const id = await $.session.id()
  const usage = await $.session.usage()
  const kept = (await $.store.get(COUNTS_KEY)) as Record<string, SessionCounts> | undefined
  const limits = toLimits(usage.rateLimits)
  const costUsd = usage.cost?.usd ?? 0
  await update($, live, (l): Live => ({
    ...NO_COUNTS,
    // The same session is opened again by a reload, or by two events at once: then the
    // counts in memory are the newer ones.
    ...(l.sessionId === id ? l : kept?.[id]),
    sessionId: id,
    startedAt: usage.startedAt,
    contextTokens: usage.context.tokens,
    contextWindow: usage.context.window,
    contextPercent: usage.context.percent,
    costUsd,
    limits,
  }))
  await recordCost($, id, costUsd, limits)
}

// Claude Code empties $.state at a /clear or a resume and starts no new session.start,
// so every event first checks that the figures are for the session it belongs to.
async function sync($: EngineInterface) {
  if ((await read($, live)).sessionId !== (await $.session.id())) await openSession($)
}

async function version($: EngineInterface): Promise<string> {
  try {
    return String(JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`)).version)
  } catch {
    return 'version unknown'
  }
}

// The pane's main figures as plain lines, for /usage-panel where no pane can be drawn.
async function summary($: EngineInterface): Promise<string> {
  const s = await read($, live)
  const life = await read($, lifetime)
  const wallet = await read($, credits)
  const now = await $.clock.now()
  const lines = [
    s.contextPercent === undefined
      ? 'Context window: waiting for the first reply'
      : `Context window: ${s.contextPercent}% (${short(s.contextTokens ?? 0)} of ${short(s.contextWindow)} tokens)`,
    ...s.limits.map(l => [`${limitTitle(l.kind)}: ${l.percentUsed}% used`, l.resetsAt && resetText(l.resetsAt, now)].filter(Boolean).join(' · ')),
  ]
  if (wallet) lines.push(`Usage credits (est.): ${usd(creditsLeft(wallet))}`)
  lines.push(
    `Cost (est.): ${usd(s.costUsd)} this session · ${usd(life.costUsd)} all time`,
    `Tokens: ${short(total(s))} this session · ${short(total(life))} all time`,
    `Messages: ${s.messages} · Replies: ${s.replies} · Sessions: ${short(life.sessions)}`,
  )
  if (s.model !== '') lines.push(`Model: ${s.model.replace(/^claude-/, '')}`)
  return lines.join('\n')
}

async function setBalance($: EngineInterface, text: string): Promise<string> {
  const balanceUsd = parseBalance(text)
  if (balanceUsd === undefined) return `"${text}" is not a balance. ${USAGE}`
  const next: Credits = { balanceUsd, setAt: new Date(await $.clock.now()).toISOString(), spentUsd: 0 }
  await $.store.set(CREDITS_KEY, next)
  await update($, credits, () => next)
  return `Usage-credit balance set to ${usd(balanceUsd)}. The pane counts down from here as credits are spent.`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)

    await quietly($, () =>
      $.command.register({
        name: 'usage-panel',
        description: 'Open the usage stats pane, or set your usage-credit balance',
        argumentHint: '[credits <balance>]',
        // Runs while Claude is working too, instead of waiting for the turn to end.
        immediate: true,
      }),
    )
    await quietly($, () => openSession($))
    // "in 2h 5m" and "3h ago" move on while the session sits idle.
    await quietly($, async () => $.clock.every(60_000, () => $.ui.invalidate('ui.render')))

    return result
  })

  // Opens the pane by itself only where it docks beside the conversation. Elsewhere (a
  // terminal without the fullscreen layout, tmux by default) it would take rows from the
  // prompt at every start, so there it waits for /usage-panel. The site above the prompt is
  // always drawn, and is where the layout is told; nothing of ours is drawn in it. A remote
  // surface may not say, and is left to place the pane as it can.
  let isOffered = false
  on('ui.render', { component: 'AbovePrompt' }, ($, e, next) => {
    const isDocking = e.viewport?.isFullscreen
    if (!isOffered && (e.surface === 'terminal' ? isDocking === true : isDocking !== false)) {
      isOffered = true
      void quietly($, () => $.ui.open({ id: PANE, title: TITLE }))
    }

    return next(e)
  })

  // A /clear, a resume or a branch inside this process. Both events are heard: the terminal
  // raises session.load once the new session's id and cost are in, which SessionStart can
  // come ahead of, and other hosts raise SessionStart alone. The second finds nothing to do.
  on('classic.SessionStart', { source: ['clear', 'resume', 'fork'] }, async ($, e, next) => {
    const result = await next(e)
    await quietly($, () => sync($))

    return result
  })
  on('session.load', async ($, e, next) => {
    const result = await next(e)
    await quietly($, () => sync($))

    return result
  })

  // What was spent after the last measurement: background agents, an interrupted turn.
  on('session.end', async ($, e, next) => {
    await quietly($, async () => {
      const usage = await $.session.usage()
      if (usage.cost) await recordCost($, e.sessionId, usage.cost.usd, toLimits(usage.rateLimits))
    })

    return next(e)
  })

  // Every answer is for the person alone: reading the usage should not add to it.
  on('command.run', { command: 'usage-panel' }, async ($, e) => {
    const answer = (text: string) => ({ text, isTextDisplayOnly: true as const })
    const args = e.args.trim()
    const balance = /^credits\s+(.+)$/i.exec(args)?.[1]
    try {
      if (balance !== undefined) return answer(await setBalance($, balance))
      if (/^credits$/i.test(args)) {
        const c = await loadCredits($)
        return answer(
          c
            ? `About ${usd(creditsLeft(c))} left (${usd(c.balanceUsd)} entered ${c.setAt.slice(0, 10)}, ${usd(c.spentUsd)} spent since).`
            : 'No balance set. Copy it from Settings → Usage → Current balance: /usage-panel credits 12.78',
        )
      }
    } catch (error) {
      return answer(`The credit balance could not be ${balance === undefined ? 'read' : 'saved'}: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (args !== '') return answer(USAGE)

    await quietly($, () => sync($))
    let note = 'Usage pane opened.'
    try {
      const opened = await $.ui.open({ id: PANE, title: TITLE })
      if (!opened.isPlaced) note = `The pane can't be shown here (${opened.reason}).`
    } catch (error) {
      note = `The pane could not be opened (${error instanceof Error ? error.message : String(error)}).`
    }

    // The figures always come as text too: a cloud session's page can count the pane as
    // placed and still not show it, and a -p run draws no panes at all.
    return answer(`${await summary($)}\n\n${note} (usage-panel ${await version($)})`)
  })

  on('prompt.submit', async ($, e, next) => {
    const result = await next(e)
    if (result.drop === undefined && !e.isMeta && !NOT_THE_PERSON.has(e.origin.kind)) {
      await quietly($, async () => {
        await sync($)
        await count($, { messages: 1 })
      })
    }

    return result
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    const u = e.usage
    if (u) {
      const used: Tokens = {
        input: u.input_tokens,
        output: u.output_tokens,
        cacheRead: u.cache_read_input_tokens,
        cacheWrite: u.cache_creation_input_tokens,
      }
      await quietly($, async () => {
        await sync($)
        if (e.agentId) await count($, used)
        else await count($, { ...used, replies: 1 }, { lastTurnTokens: total(used), model: u.model })
      })
    }

    return result
  })

  on('session.measure', async ($, e, next) => {
    await quietly($, async () => {
      await sync($)
      const limits = toLimits(e.rateLimits)
      const now = await update($, live, l => ({
        ...l,
        contextTokens: e.context.tokens,
        contextWindow: e.context.window,
        contextPercent: e.context.percent,
        costUsd: e.cost?.usd ?? l.costUsd,
        limits,
      }))
      if (e.cost) await recordCost($, now.sessionId, e.cost.usd, limits)
    })

    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const s = await read($, live)
    const life = await read($, lifetime)
    const wallet = await read($, credits)
    const now = await $.clock.now()

    const heading = (text: string) => (
      <Box marginTop={1}>
        <Text bold color="claude">
          {text}
        </Text>
      </Box>
    )
    const row = (label: string, value: string, color?: string) => (
      <Box flexDirection="row" justifyContent="space-between">
        <Text dimColor>{label}</Text>
        <Text color={color} tabular>
          {value}
        </Text>
      </Box>
    )
    // A usage bar with the figure to its right, and in the short view its name to its left.
    const meter = (percent: number, label: string, name?: string) => {
      const filled = Math.round(Math.max(0, Math.min(100, percent)))
      const { height, track, fill } = barStyle(percent, e.surface === 'terminal')
      return (
        <Box flexDirection="row" alignItems="center" gap={1} key={name}>
          {name !== undefined && (
            <Box width={8}>
              <Text dimColor>{name}</Text>
            </Box>
          )}
          <Box flexGrow={1} height={height} backgroundColor={track}>
            {filled > 0 && <Box width={`${filled}%`} height={height} backgroundColor={fill} />}
          </Box>
          <Text tabular>{label}</Text>
        </Box>
      )
    }
    const note = (text: string) => (
      <Text dimColor wrap="wrap">
        {text}
      </Text>
    )
    // Token table: label, this session, all time, in right-aligned columns.
    const cell = (text: string, bold?: boolean, dim?: boolean) => (
      <Box width={9} justifyContent="flex-end">
        <Text tabular bold={bold} dimColor={dim}>
          {text}
        </Text>
      </Box>
    )
    const tokenRow = (label: string, session: number, all: number, bold?: boolean) => (
      <Box flexDirection="row" justifyContent="space-between">
        <Text dimColor={!bold} bold={bold}>
          {label}
        </Text>
        <Box flexDirection="row">
          {cell(short(session), bold)}
          {cell(short(all), bold)}
        </Box>
      </Box>
    )

    const pct = s.contextPercent ?? 0
    const plan = s.limits.filter(l => l.kind !== 'spend_limit')
    const spend = s.limits.find(l => l.kind === 'spend_limit')
    const perReply = s.replies > 0 ? s.costUsd / s.replies : 0

    // Above the prompt, and as the desktop app's small widget, there is room for a few
    // rows: what is worth a glance, with the rest in /usage-panel's text.
    if (e.props.placement === 'inline' || e.props.placement === 'widget') {
      const until = (l: Limit) => {
        const ms = l.resetsAt ? new Date(l.resetsAt).getTime() - now : NaN
        return ms > 0 ? ` · ${duration(ms)}` : ''
      }
      return (
        <Box flexDirection="column" paddingX={1}>
          {meter(pct, s.contextPercent === undefined ? 'no reply yet' : `${pct}%`, 'Context')}
          {s.limits.map(l => meter(l.percentUsed, `${l.percentUsed}%${until(l)}`, shortTitle(l.kind)))}
          {isUsedUp(s.limits, now) && <Text color="warning">{wallet ? '● Paying from usage credits now' : '● Plan limit used up'}</Text>}
          {row('Cost (est.)', `${usd(s.costUsd)} · ${usd(life.costUsd)} all time`)}
          {wallet && row('Credits (est.)', usd(creditsLeft(wallet)))}
        </Box>
      )
    }

    const costedSessions = Object.keys(life.sessionCosts ?? {}).length
    const perSession = costedSessions > 0 ? life.costUsd / costedSessions : 0

    return (
      <Box flexDirection="column" paddingX={1}>
        {heading('Context window')}
        {s.contextPercent === undefined ? (
          note('Waiting for the first reply.')
        ) : (
          <Box flexDirection="column">
            {meter(pct, `${pct}%`)}
            {note(`${short(s.contextTokens ?? 0)} of ${short(s.contextWindow)} tokens · ${short(Math.max(0, s.contextWindow - (s.contextTokens ?? 0)))} left`)}
          </Box>
        )}

        {plan.length === 0 && heading('Plan usage')}
        {plan.length === 0 && note('No limit reading yet.')}
        {plan.map(l => (
          <Box flexDirection="column" key={l.kind}>
            {heading(limitTitle(l.kind))}
            {meter(l.percentUsed, `${l.percentUsed}% used`)}
            {l.resetsAt && note(resetText(l.resetsAt, now))}
          </Box>
        ))}

        {heading('Usage credits')}
        {isUsedUp(s.limits, now) && <Text color="warning">{wallet ? '● Paying from usage credits now' : '● Plan limit used up'}</Text>}
        {wallet && row('Balance (est.)', usd(creditsLeft(wallet)), 'claude')}
        {wallet && row('Spent since set', usd(wallet.spentUsd))}
        {wallet &&
          note(`${usd(wallet.balanceUsd)} entered ${wallet.setAt.slice(0, 10)}, less what was spent while a limit was used up. Auto-reload top-ups are not seen: update it with /usage-panel credits <balance>.`)}
        {!wallet && note('Copy your balance from Settings → Usage → Current balance, then run /usage-panel credits 12.78. The pane counts down from it.')}
        {spend && (
          <Box flexDirection="column">
            {meter(spend.percentUsed, `${spend.percentUsed}% used`)}
            {note(`${limitTitle(spend.kind)}${spend.resetsAt ? ` · ${resetText(spend.resetsAt, now)}` : ''}`)}
          </Box>
        )}

        {heading('Cost (est.)')}
        {row('This session', usd(s.costUsd), 'claude')}
        {row('Per reply (avg)', usd(perReply))}
        {row('All time', usd(life.costUsd))}
        {row('Per session (avg)', usd(perSession))}
        {note(`Claude Code's estimate at API rates${life.costSince ? `; all time counts sessions since ${life.costSince.slice(0, 10)}` : ''}. On a Pro or Max plan you pay the plan price, plus any usage credits.`)}

        {heading('Tokens')}
        <Box flexDirection="row" justifyContent="flex-end">
          {cell('Session', false, true)}
          {cell('All time', false, true)}
        </Box>
        {tokenRow('Input', s.input, life.input)}
        {tokenRow('Output', s.output, life.output)}
        {tokenRow('Cache read', s.cacheRead, life.cacheRead)}
        {tokenRow('Cache write', s.cacheWrite, life.cacheWrite)}
        {tokenRow('Total', total(s), total(life), true)}

        {heading('Activity')}
        {row('Your messages', `${s.messages} · ${short(life.messages)} all time`)}
        {row('Claude replies', `${s.replies} · ${short(life.replies)} all time`)}
        {row('Last reply', `${short(s.lastTurnTokens)} tokens`)}
        {row('Sessions', short(life.sessions))}
        {s.startedAt > 0 && row('Started', `${duration(now - s.startedAt)} ago`)}
        {s.model !== '' && row('Model', s.model.replace(/^claude-/, ''))}
      </Box>
    )
  })
}
