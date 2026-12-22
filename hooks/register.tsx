import { atom, read, update } from 'claude-code'
import type { EngineInterface, PromptOrigin, Register, RenderChildren, SessionUsage, TurnUsage } from 'claude-code'

import type { Credits, Lifetime, Limit, Live, SessionCounts, Tokens, View } from '../types'

const PANE = 'usage'
const TITLE = 'Usage'

// Keys in $.store, which every session shares.
const STORE_KEY = 'lifetime'
const CREDITS_KEY = 'credits'
const COUNTS_KEY = 'sessionCounts'
const DETAILS_KEY = 'isDetailed'

// How many sessions' own counts are kept, for when one is resumed.
const KEPT_SESSIONS = 100

const USAGE = 'Usage: /usage-panel, /usage-panel credits, or /usage-panel credits <balance> (for example 12.78)'

const HOUR = 3_600_000

const ZERO: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

// The main conversation among the loops whose turns are running; the rest go by agent id.
const MAIN = 'main'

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

// What the person has opened in the pane: the details, and the field for the balance.
const view = atom({ plugin: 'usage-panel', key: 'view' } as const, { isDetailed: false, isEditing: false } as View)

// The time the pane was last asked to move its clocks on; it reads this to be drawn again.
const beat = atom({ plugin: 'usage-panel', key: 'beat' } as const, 0)

const total = (t: Tokens) => t.input + t.output + t.cacheRead + t.cacheWrite

const tokensOf = (u: TurnUsage): Tokens => ({
  input: u.input_tokens,
  output: u.output_tokens,
  cacheRead: u.cache_read_input_tokens,
  cacheWrite: u.cache_creation_input_tokens,
})

const plusTokens = <T extends Tokens>(to: T, add: Partial<Tokens>): T => ({
  ...to,
  input: to.input + (add.input ?? 0),
  output: to.output + (add.output ?? 0),
  cacheRead: to.cacheRead + (add.cacheRead ?? 0),
  cacheWrite: to.cacheWrite + (add.cacheWrite ?? 0),
})

// With what turns still running have used so far, which is not in the totals yet.
const soFar = <T extends Tokens>(to: T, s: Live): T => Object.values(s.running ?? {}).reduce((sum, turn) => plusTokens(sum, turn.used), to)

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

// How full the context window is, as the ring an app draws. A drawing cannot follow the
// app's theme, so its colors are ones that read on a light and a dark background alike.
function ringSvg(percent: number): string {
  const r = 26
  const around = 2 * Math.PI * r
  const filled = (Math.max(0, Math.min(100, percent)) / 100) * around
  const [from, to] = percent >= 90 ? ['#f08a80', '#d9534a'] : percent >= 75 ? ['#edb95e', '#d08a20'] : ['#86bdf7', '#4a8fe0']
  const arc =
    filled > 0
      ? `<circle class="arc" cx="32" cy="32" r="${r}" fill="none" stroke="url(#g)" stroke-width="7" stroke-linecap="round" stroke-dasharray="${filled.toFixed(1)} ${around.toFixed(1)}" transform="rotate(-90 32 32)"/>`
      : ''
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 64 64">' +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>` +
    `<style>.arc{animation:fill .7s ease-out}@keyframes fill{from{stroke-dasharray:0 ${around.toFixed(1)}}}@media (prefers-reduced-motion:reduce){.arc{animation:none}}</style>` +
    `<circle cx="32" cy="32" r="${r}" fill="none" stroke="#808080" stroke-opacity=".28" stroke-width="7"/>${arc}</svg>`
  )
}

// Whole-percent widths that fill a bar: every part that is not nothing shows, and the
// largest gives up the room for it.
function shares(parts: number[]): number[] {
  const sum = parts.reduce((a, b) => a + b, 0)
  if (sum <= 0) return parts.map(() => 0)
  const widths = parts.map(n => (n > 0 ? Math.max(1, Math.round((n / sum) * 100)) : 0))
  const largest = widths.indexOf(Math.max(...widths))
  widths[largest]! += 100 - widths.reduce((a, b) => a + b, 0)
  return widths
}

function duration(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  const h = Math.floor(minutes / 60)
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`
  return h > 0 ? `${h}h ${minutes % 60}m` : `${minutes}m`
}

// \s, not a space: newer runtimes put a narrow no-break space before AM and PM.
const clockTime = (at: Date) =>
  at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(':00', '').replace(/\s/g, '').toLowerCase()

// A day or more in days and hours, less than that to the second.
function countdown(ms: number): string {
  if (ms >= 24 * HOUR) return duration(ms)
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  return [h > 0 && `${h}h`, (h > 0 || m > 0) && `${m}m`, `${seconds % 60}s`].filter(Boolean).join(' ')
}

function resetText(iso: string, now: number): string {
  const at = new Date(iso)
  const ms = at.getTime() - now
  if (Number.isNaN(ms)) return ''
  if (ms <= 0) return 'Resetting now'
  const time = clockTime(at)
  const sameDay = at.toDateString() === new Date(now).toDateString()
  const when = sameDay ? time : `${at.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}, ${time}`
  return `Resets ${when} · in ${duration(ms)}`
}

// The reset as it fits under a bar: how long while that is hours, else the day.
function shortReset(iso: string, now: number): string {
  const at = new Date(iso)
  const ms = at.getTime() - now
  if (Number.isNaN(ms)) return ''
  if (ms <= 0) return 'Resetting now'
  if (ms < 24 * HOUR) return `Resets in ${countdown(ms)}`
  return `Resets ${at.toLocaleDateString('en-US', { weekday: 'short' })} ${clockTime(at)}`
}

// Where a limit is heading if the rest of its window goes as it has so far. Nothing is
// said of the first tenth of a window, which is too little to go by.
function pace(l: Limit, now: number): { text: string; isShort: boolean } | undefined {
  const length = l.kind === 'five_hour' ? 5 * HOUR : l.kind.startsWith('seven_day') ? 7 * 24 * HOUR : 0
  const left = l.resetsAt ? new Date(l.resetsAt).getTime() - now : NaN
  const gone = length - left
  if (!(left > 0 && gone >= length / 10) || l.percentUsed <= 0 || l.percentUsed >= 100) return undefined
  const atReset = (l.percentUsed / gone) * length
  if (atReset < 100) return { text: `~${Math.round(atReset)}% by reset`, isShort: false }
  return { text: `at this pace, used up in ${duration(((100 - l.percentUsed) / l.percentUsed) * gone)}`, isShort: true }
}

// "claude-opus-5-6" as Claude's own model picker writes it.
function modelName(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[.*\])?$/.exec(id)
  if (!m) return id.replace(/^claude-/, '')
  return `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}`
}

const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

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
// `loop` is whose turn has ended: its running figures give way to the turn's own total.
async function count($: EngineInterface, add: Partial<Tokens> & { messages?: number; replies?: number }, last: Partial<SessionCounts> = {}, loop?: string) {
  const plus = <T extends Tokens & { messages: number; replies: number }>(to: T): T => ({
    ...plusTokens(to, add),
    messages: to.messages + (add.messages ?? 0),
    replies: to.replies + (add.replies ?? 0),
  })
  const { sessionId, costBefore } = await update($, live, l => {
    const { [loop ?? '']: _ended, ...running } = l.running ?? {}
    return { ...plus(l), ...last, running }
  })
  await change<Record<string, SessionCounts>>($, COUNTS_KEY, (all = {}) => {
    const { [sessionId]: mine = NO_COUNTS, ...others } = all
    return Object.fromEntries([...Object.entries(others), [sessionId, { ...plus(mine), ...last, costBefore }] as const].slice(-KEPT_SESSIONS))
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
    ...(l.sessionId === id ? l : (kept?.[id] ?? { costBefore: costUsd })),
    sessionId: id,
    startedAt: usage.startedAt,
    contextTokens: usage.context.tokens,
    contextWindow: usage.context.window,
    contextPercent: usage.context.percent,
    costUsd,
    limits,
  }))
  const isDetailed = (await $.store.get(DETAILS_KEY)) === true
  await update($, view, v => ({ ...v, isDetailed }))
  await recordCost($, id, costUsd, limits)
}

// Claude Code empties $.state at a /clear or a resume and starts no new session.start,
// so every event first checks that the figures are for the session it belongs to.
async function sync($: EngineInterface) {
  if ((await read($, live)).sessionId !== (await $.session.id())) await openSession($)
}

// Takes in the engine's own figures: the context, the limits and the cost.
async function measure($: EngineInterface, usage: Pick<SessionUsage, 'context' | 'rateLimits' | 'cost'>) {
  await sync($)
  const limits = toLimits(usage.rateLimits)
  const figures = {
    contextTokens: usage.context.tokens,
    contextWindow: usage.context.window,
    contextPercent: usage.context.percent,
    limits,
  }
  const old = await read($, live)
  const costUsd = usage.cost?.usd ?? old.costUsd
  const isSame = JSON.stringify({ ...figures, costUsd }) === JSON.stringify({ ...Object.fromEntries(Object.keys(figures).map(k => [k, old[k as keyof Live]])), costUsd: old.costUsd })
  if (!isSame) await update($, live, l => ({ ...l, ...figures, costUsd }))
  if (usage.cost) await recordCost($, old.sessionId, costUsd, limits)
}

// Once a second while someone can see the pane, and once a minute to be safe where a
// surface does not say that it shows it. The field for the balance is left in peace.
async function tick($: EngineInterface, isMinute: boolean) {
  const isSeen = isMinute || (await $.ui.panes()).some(pane => pane.id === PANE && pane.isShown)
  if (!isSeen || (await read($, view)).isEditing) return
  await measure($, await $.session.usage())
  const now = await $.clock.now()
  await update($, beat, () => now)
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
  const kept = await read($, live)
  const s = soFar(kept, kept)
  const life = soFar(await read($, lifetime), kept)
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
  if (s.model !== '') lines.push(`Model: ${modelName(s.model)}`)
  return lines.join('\n')
}

// False where the text is no balance; nothing is saved then.
async function setBalance($: EngineInterface, text: string): Promise<boolean> {
  const balanceUsd = parseBalance(text)
  if (balanceUsd === undefined) return false
  const next: Credits = { balanceUsd, setAt: new Date(await $.clock.now()).toISOString(), spentUsd: 0 }
  await $.store.set(CREDITS_KEY, next)
  await update($, credits, () => next)
  return true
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
    let ticks = 0
    await quietly($, async () => $.clock.every(1000, () => void quietly($, () => tick($, ++ticks % 60 === 0))))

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
      if (balance !== undefined) {
        if (!(await setBalance($, balance))) return answer(`"${balance}" is not a balance. ${USAGE}`)
        return answer(`Usage-credit balance set to ${usd(parseBalance(balance)!)}. The pane counts down from here as credits are spent.`)
      }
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

  // A long turn makes many requests; each one's tokens show as it ends, not at the turn's end.
  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    const u = result.usage
    if (u) {
      await quietly($, async () => {
        await sync($)
        const loop = e.agentId ?? MAIN
        await update($, live, l => {
          const before = l.running?.[loop]
          const used = plusTokens(before?.turnId === e.turnId ? before.used : ZERO, tokensOf(u))
          return { ...l, running: { ...l.running, [loop]: { turnId: e.turnId, used } } }
        })
      })
    }

    return result
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    const u = e.usage
    if (u) {
      const used = tokensOf(u)
      await quietly($, async () => {
        await sync($)
        if (e.agentId) await count($, used, {}, e.agentId)
        else await count($, { ...used, replies: 1 }, { lastTurnTokens: total(used), model: u.model }, MAIN)
      })
    }

    return result
  })

  on('session.measure', async ($, e, next) => {
    await quietly($, () => measure($, e))

    return next(e)
  })

  // Drawn as Claude's own Usage page is: plain headings, dim captions, blue bars, and
  // color otherwise kept for what needs a look.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const Svg = e.surface === 'terminal' ? undefined : $.ui.resolve(e).Svg
    const isTerminal = e.surface === 'terminal'
    const kept = await read($, live)
    const s = soFar(kept, kept)
    const life = soFar(await read($, lifetime), kept)
    await read($, beat)
    const wallet = await read($, credits)
    const { isDetailed, isEditing, problem } = await read($, view)
    const now = await $.clock.now()

    const row = (label: string, value: string) => (
      <Box flexDirection="row" justifyContent="space-between" gap={1}>
        <Text dimColor>{label}</Text>
        <Text tabular>{value}</Text>
      </Box>
    )
    const heading = (title: string, value?: string) => (
      <Box flexDirection="row" justifyContent="space-between" gap={1}>
        <Text weight="semibold">{title}</Text>
        {value !== undefined && <Text tabular>{value}</Text>}
      </Box>
    )
    const caption = (text: string, color?: string) => (
      <Text size="caption" dimColor={color === undefined} color={color} wrap="wrap" tabular>
        {text}
      </Text>
    )
    const bar = (percent: number) => {
      const filled = Math.round(Math.max(0, Math.min(100, percent)))
      const { height, track, fill } = barStyle(percent, isTerminal)
      return (
        <Box flexGrow={1} height={height} backgroundColor={track}>
          {filled > 0 && <Box width={`${filled}%`} height={height} backgroundColor={fill} />}
        </Box>
      )
    }
    const usedUp = isUsedUp(s.limits, now) && (
      <Text color="warning">{wallet ? '● Paying from usage credits now' : '● Plan limit used up'}</Text>
    )

    // Above the prompt, and as the desktop app's small widget, there is room for a few
    // rows: what is worth a glance, with the rest in /usage-panel's text.
    if (e.props.placement === 'inline' || e.props.placement === 'widget') {
      const glance = (name: string, percent: number, label: string) => (
        <Box flexDirection="row" alignItems="center" gap={1} key={name}>
          <Box width={8}>
            <Text dimColor>{name}</Text>
          </Box>
          {bar(percent)}
          <Text tabular>{label}</Text>
        </Box>
      )
      const until = (l: Limit) => {
        const ms = l.resetsAt ? new Date(l.resetsAt).getTime() - now : NaN
        return ms > 0 ? ` · ${duration(ms)}` : ''
      }
      return (
        <Box flexDirection="column" paddingX={1}>
          {glance('Context', s.contextPercent ?? 0, s.contextPercent === undefined ? 'no reply yet' : `${s.contextPercent}%`)}
          {s.limits.map(l => glance(shortTitle(l.kind), l.percentUsed, `${l.percentUsed}%${until(l)}`))}
          {usedUp}
          {row('Cost (est.)', `${usd(s.costUsd)} · ${usd(life.costUsd)} all time`)}
          {wallet && row('Credits (est.)', usd(creditsLeft(wallet)))}
        </Box>
      )
    }

    const context = () => {
      if (s.contextPercent === undefined) {
        return (
          <Box flexDirection="column">
            {heading('Context window')}
            {caption('Waiting for the first reply.')}
          </Box>
        )
      }
      const left = `${short(Math.max(0, s.contextWindow - (s.contextTokens ?? 0)))} left`
      const used = `${short(s.contextTokens ?? 0)} of ${short(s.contextWindow)} tokens`
      if (!Svg) {
        return (
          <Box flexDirection="column">
            {heading('Context window', `${s.contextPercent}%`)}
            {bar(s.contextPercent)}
            {caption(`${used} · ${left}`)}
          </Box>
        )
      }
      return (
        <Box flexDirection="row" alignItems="center" gap={2}>
          <Svg source={ringSvg(s.contextPercent)} alt={`Context window ${s.contextPercent}% full`} width={56} height={56} />
          <Box flexDirection="column">
            <Text weight="semibold">Context window</Text>
            <Text size="title" weight="semibold" tabular>{`${s.contextPercent}%`}</Text>
            {caption(used)}
          </Box>
        </Box>
      )
    }

    const limit = (l: Limit) => {
      const going = pace(l, now)
      const reset = l.resetsAt ? shortReset(l.resetsAt, now) : ''
      return (
        <Box flexDirection="column" key={l.kind} rowGap={isTerminal ? 0 : 0.5}>
          {heading(limitTitle(l.kind), `${l.percentUsed}%`)}
          {bar(l.percentUsed)}
          {going?.isShort && caption(going.text.replace(/^./, c => c.toUpperCase()), 'warning')}
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            {caption(reset)}
            {going && !going.isShort && caption(going.text)}
          </Box>
        </Box>
      )
    }

    const edit = (isOpen: boolean) => update($, view, v => ({ ...v, isEditing: isOpen, problem: undefined }))
    const save = async (text: string) => {
      try {
        const isSaved = await setBalance($, text)
        await update($, view, v => ({ ...v, isEditing: !isSaved, problem: isSaved ? undefined : 'Type an amount, such as 12.78.' }))
      } catch (error) {
        await update($, view, v => ({ ...v, problem: `Not saved: ${error instanceof Error ? error.message : String(error)}` }))
      }
    }
    const balance = () => (
      <Box flexDirection="column" rowGap={isTerminal ? 0 : 0.5}>
        {heading('Usage credits', wallet ? usd(creditsLeft(wallet)) : undefined)}
        {!isEditing && caption(wallet ? `Estimate · ${usd(wallet.spentUsd)} spent since ${day(wallet.setAt).replace(/,.*/, '')}` : 'Add your balance to track it here.')}
        {isEditing && <Input key="balance" placeholder="12.78" submitLabel="save" autoFocus onSubmit={text => save(text)} />}
        {isEditing && caption(problem ?? 'It is in Settings → Usage.', problem && 'error')}
        <Box flexDirection="row">
          {isEditing ? (
            <Button key="cancel-balance" onPress={() => edit(false)}>
              Cancel
            </Button>
          ) : (
            <Button key="edit-balance" onPress={() => edit(true)}>
              {wallet ? 'Update balance' : 'Add balance'}
            </Button>
          )}
        </Box>
      </Box>
    )

    const figure = (value: string, label: string) => (
      <Box flexDirection="column" width="50%">
        <Text size="title" weight="semibold" tabular>
          {value}
        </Text>
        {caption(label)}
      </Box>
    )

    // The bar's colors are the table's dots, so that the table is its key.
    const kinds = [
      { label: 'Input', key: 'input', color: 'success' },
      { label: 'Output', key: 'output', color: 'claude' },
      { label: 'Cache read', key: 'cacheRead', color: 'suggestion' },
      { label: 'Cache write', key: 'cacheWrite', color: 'merged' },
    ] as const
    const cell = (value: RenderChildren) => (
      <Box width={isTerminal ? 10 : 8} flexShrink={0} justifyContent="flex-end">
        {value}
      </Box>
    )
    const tokens = () => {
      const { height, track } = barStyle(0, isTerminal)
      const widths = shares(kinds.map(k => s[k.key]))
      return (
        <Box flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between">
            <Text weight="semibold">Tokens</Text>
            <Box flexDirection="row">
              {cell(caption('Session'))}
              {cell(caption('All time'))}
            </Box>
          </Box>
          <Box flexDirection="row" height={height} backgroundColor={track} marginY={isTerminal ? 0 : 0.5}>
            {kinds.map((k, i) => widths[i]! > 0 && <Box key={k.key} width={`${widths[i]}%`} height={height} backgroundColor={k.color} />)}
          </Box>
          {kinds.map(k => (
            <Box flexDirection="row" justifyContent="space-between" key={k.label}>
              <Box flexDirection="row" gap={1}>
                <Text color={k.color}>●</Text>
                <Text dimColor wrap="truncate">
                  {k.label}
                </Text>
              </Box>
              <Box flexDirection="row">
                {cell(<Text tabular>{short(s[k.key])}</Text>)}
                {cell(<Text tabular>{short(life[k.key])}</Text>)}
              </Box>
            </Box>
          ))}
          <Box flexDirection="row" justifyContent="space-between">
            <Text weight="semibold">Total</Text>
            <Box flexDirection="row">
              {cell(
                <Text weight="semibold" tabular>
                  {short(total(s))}
                </Text>,
              )}
              {cell(
                <Text weight="semibold" tabular>
                  {short(total(life))}
                </Text>,
              )}
            </Box>
          </Box>
        </Box>
      )
    }

    const costed = Object.keys(life.sessionCosts ?? {}).length
    const details = () => (
      <Box flexDirection="column">
        {s.model !== '' && row('Model', modelName(s.model))}
        {s.startedAt > 0 && row('Started', `${duration(now - s.startedAt)} ago`)}
        {row('Your messages', `${s.messages} · ${short(life.messages)} all time`)}
        {row('Claude replies', `${s.replies} · ${short(life.replies)} all time`)}
        {row('Last reply', `${short(s.lastTurnTokens)} tokens`)}
        {row('Sessions', short(life.sessions))}
        {s.costBefore !== undefined && s.replies > 0 && row('Cost per reply', usd(Math.max(0, s.costUsd - s.costBefore) / s.replies))}
        {costed > 0 && row('Cost per session', usd(life.costUsd / costed))}
        {life.costSince && row('Costs since', day(life.costSince))}
      </Box>
    )
    const toggle = async () => {
      await update($, view, v => ({ ...v, isDetailed: !isDetailed }))
      await quietly($, () => $.store.set(DETAILS_KEY, !isDetailed))
    }

    return (
      <Box flexDirection="column" paddingX={1} rowGap={isTerminal ? 1 : 2}>
        {context()}
        {usedUp}
        {s.limits.length === 0 && (
          <Box flexDirection="column">
            {heading('Plan usage')}
            {caption('No limit reading yet.')}
          </Box>
        )}
        {s.limits.map(limit)}
        {balance()}
        <Box flexDirection="column" rowGap={isTerminal ? 0 : 0.5}>
          {heading('Cost')}
          <Box flexDirection="row">
            {figure(usd(s.costUsd), 'This session')}
            {figure(usd(life.costUsd), 'All time')}
          </Box>
          {caption('Estimate at API rates, not your bill.')}
        </Box>
        {tokens()}
        <Box flexDirection="column" rowGap={isTerminal ? 0 : 1}>
          <Box flexDirection="row">
            <Button key="details" plain dimColor onPress={toggle}>
              {isDetailed ? 'Hide details' : 'Show details'}
            </Button>
          </Box>
          {isDetailed && details()}
        </Box>
      </Box>
    )
  })
}
