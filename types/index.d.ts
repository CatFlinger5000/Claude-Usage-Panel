export type Tokens = { input: number; output: number; cacheRead: number; cacheWrite: number }

export type Lines = { added: number; removed: number }

/** Lines written, by language. */
export type Code = Record<string, Lines>

export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

/** What the mod counts itself for one session; kept in the store so a resume carries on from it. */
export type SessionCounts = Tokens & {
  messages: number
  replies: number
  lastTurnTokens: number
  code?: Code
  model: string
  /** What the session had cost before the mod began to count its replies; unknown for one first counted by 0.2.5 or older. */
  costBefore?: number
}

export type Live = SessionCounts & {
  /** The session these figures are for; empty until the first sync. */
  sessionId: string
  contextTokens?: number
  contextWindow: number
  contextPercent?: number
  costUsd: number
  limits: Limit[]
  startedAt: number
  /** What the turns now running have used so far, by agent id, "main" for the conversation's own. */
  running?: Record<string, { turnId: string; used: Tokens }>
}

export type Lifetime = Tokens & {
  messages: number
  replies: number
  sessions: number
  costUsd: number
  code?: Code
  since: string
  /** Each session's own running cost, by session id; costUsd is their sum. */
  sessionCosts?: Record<string, number>
  /** When per-session cost counting began. */
  costSince?: string
  /** Whether what the mod saved under its old name is in here. */
  isMoved?: true
}

/** The usage-credit balance the person entered, and what has been paid from credits since. */
export type Credits = {
  balanceUsd: number
  setAt: string
  spentUsd: number
}

/** What the person has opened in the pane. */
export type View = {
  /** Whether everything shows above the message box, in place of the one line. The desktop app only. */
  isOpen?: boolean
  isDetailed: boolean
  /** Whether the field for the credit balance shows, and what was wrong with the last text in it. */
  isEditing: boolean
  /** Whether the widgets are being customized. The figures stand still meanwhile. */
  isCustomizing?: boolean
  /** Whether the countdowns to the second run where the pane is drawn; unknown until one says so. */
  countdown?: 'running' | 'failed'
  problem?: string
}

/** All the figures the pane draws, as they were at one time. */
export type Shown = { live: Live; lifetime: Lifetime; credits: Credits | null; now: number }

/** How one widget is drawn. */
export type Look = { size?: 'small' | 'medium' | 'large'; shape?: 'bar' | 'ring' }

/** By widget: `context`, `cost`, `tokens`, `code`, or a limit's kind. */
export type Looks = Record<string, Look>

declare module 'claude-code' {
  interface PluginState {
    'usage-dial': { live: Live; lifetime: Lifetime; credits: Credits | null; view: View; looks: Looks; shown: Shown | null }
  }
}
