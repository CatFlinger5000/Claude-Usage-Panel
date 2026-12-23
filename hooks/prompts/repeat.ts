// A prompt that is sent again each time Claude finishes, until its runs are used up, the
// person stops it, or something says that going on would do no good.
import type { EngineInterface, TurnCompleteReason } from 'claude-code'

import type { Repeat } from '../../types'
import { reason } from './keep'
import { ENDLESS } from './library'
import { getRepeat, setRepeat } from './state'

/** Milliseconds between an answer and the next run: time to stop it, or to say something. */
export const REST = 5000

type Wanted = Pick<Repeat, 'name' | 'text' | 'most'>

// The repeating prompt that was last put in the message box. It starts when it is sent.
let armed: Wanted | undefined
// Prompts of this mod that wait to reach Claude. No run is added on top of one.
let waiting = 0
let isLooking = false

/** Claude Code runs these only when the person sends them, so a mod can't repeat them. */
export const isCommand = (text: string): boolean => /^\s*[/!]/.test(text)

/** How often, in words: "up to 10 times". */
export const howOften = (most: number): string =>
  most === ENDLESS ? 'until you stop it' : `up to ${most} times`

export const arm = (one: Wanted): void => {
  armed = one
}

export async function begin($: EngineInterface, one: Wanted): Promise<void> {
  armed = undefined
  await setRepeat($, () => ({ ...one, runs: 1, isResting: false, restsUntil: 0 }))
}

/** Holds the next run back while a prompt is on its way. */
export async function whileSending<T>(send: () => Promise<T>): Promise<T> {
  waiting++
  try {
    return await send()
  } finally {
    waiting--
  }
}

/** Ends the repeating of a prompt that never went out. */
export async function drop($: EngineInterface, name: string): Promise<void> {
  await setRepeat($, now => (now?.name === name ? null : now))
}

const EDGE = 24

/** Whether a message is still that prompt: the person may have changed some of it. */
const isStill = (sent: string, text: string): boolean => {
  const whole = text.trim()

  return (
    whole !== '' &&
    (sent.includes(whole.slice(0, EDGE)) || sent.includes(whole.slice(-EDGE)))
  )
}

/** Told of each message the person sends: a repeating prompt they put in the box starts here. */
export async function heard($: EngineInterface, sent: string): Promise<void> {
  const one = armed
  armed = undefined
  if (one !== undefined && isStill(sent, one.text)) {
    await begin($, { ...one, text: sent })
  }
}

async function end($: EngineInterface, why: string): Promise<void> {
  await setRepeat($, () => null)
  $.ui.toast(why)
}

/** Any turn counts: what the person says in between is answered before the next run. */
export async function turnBegan($: EngineInterface): Promise<void> {
  if ((await getRepeat($))?.isResting === true) {
    await setRepeat($, now => now && { ...now, isResting: false })
  }
}

const WHY: Record<Exclude<TurnCompleteReason, 'answer'>, string> = {
  aborted: 'you interrupted Claude',
  refusal: 'Claude declined to answer',
  error: 'the last run ended in an error',
}

export async function turnEnded(
  $: EngineInterface,
  why: TurnCompleteReason,
): Promise<void> {
  // While a prompt is on its way to Claude, what ends is something from before it.
  const now = waiting > 0 ? null : await getRepeat($)
  if (now === null) {
    return
  }
  if (why !== 'answer') {
    await end($, `Stopped repeating "${now.name}": ${WHY[why]}.`)
  } else if (now.most !== ENDLESS && now.runs >= now.most) {
    await end($, `"${now.name}" ran ${now.runs} times and is done.`)
  } else {
    const restsUntil = (await $.clock.now()) + REST
    await setRepeat($, one => one && { ...one, isResting: true, restsUntil })
  }
}

/** An agent that Claude left at work wakes it once more, so Claude is not done yet. */
async function hasAgents($: EngineInterface): Promise<boolean> {
  try {
    return (await $.agent.list()).some(
      one => one.teammateId === undefined && ['pending', 'running', 'waiting'].includes(one.status),
    )
  } catch {
    return false
  }
}

/**
 * Sends the next run once it is due. `nearLimit` names a limit that is all but used
 * up, which ends it: the runs would go on to spend credits, with nobody watching.
 */
export async function sendDue(
  $: EngineInterface,
  nearLimit: () => Promise<string | undefined>,
): Promise<void> {
  if (isLooking || waiting > 0) {
    return
  }
  isLooking = true
  try {
    const now = await getRepeat($)
    if (now === null || !now.isResting || (await $.clock.now()) < now.restsUntil) {
      return
    }
    if (await hasAgents($)) {
      return
    }
    const limit = await nearLimit()
    if (limit !== undefined) {
      await end($, `Stopped repeating "${now.name}": ${limit}.`)

      return
    }
    // Stopped, or Claude at work again, since it was looked at: then nothing goes.
    const claim = { isMine: false }
    await setRepeat($, one => {
      claim.isMine = one !== null && one.isResting && one.restsUntil === now.restsUntil

      return claim.isMine && one ? { ...one, runs: one.runs + 1, isResting: false } : one
    })
    if (!claim.isMine) {
      return
    }
    try {
      const sent = await $.prompt.submit({ text: now.text, asUser: true })
      if (sent.drop !== undefined) {
        await end($, `Stopped repeating "${now.name}": ${sent.drop}`)
      }
    } catch (error) {
      await end($, `Stopped repeating "${now.name}": ${reason(error)}`)
    }
  } finally {
    isLooking = false
  }
}

/** Stops it for the person, and says so. What Claude is doing now goes on to its end. */
export async function stopRepeat($: EngineInterface): Promise<string> {
  const now = await getRepeat($)
  armed = undefined
  if (now === null) {
    return 'No prompt is repeating.'
  }
  await setRepeat($, () => null)

  return `"${now.name}" won't be sent again.${now.isResting ? '' : ' Claude finishes what it is doing.'}`
}

/** At the start of a session nothing repeats: one that did may have been left long ago. */
export async function startClean($: EngineInterface): Promise<void> {
  const now = await getRepeat($)
  if (now !== null) {
    await end($, `Stopped repeating "${now.name}": the session started anew.`)
  }
}
