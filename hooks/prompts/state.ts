// What the prompts page draws from. These last as long as the conversation; the
// library itself is in `$.store`, and `library` here is this session's copy.
//
// The engine lists the values a mod keeps by reading each file by itself, so
// they are declared and used in this one file, and the rest calls what follows.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type {
  ParkedDraft,
  ProjectPrompt,
  PromptDraft,
  PromptFilter,
  PromptLibrary,
  PromptPrefs,
  PromptView,
  Repeat,
} from '../../types'
import { DEFAULT_PREFS, EMPTY } from './library'

const FIRST_VIEW: PromptView = { at: 'list' }
export const NO_FILTER: PromptFilter = {
  query: '',
  initial: '',
  tag: '',
  page: 0,
  form: 0,
}
export const NO_DRAFT: PromptDraft = { name: '', description: '', tags: '', text: '' }

const library = atom({ plugin: 'info-plus', key: 'promptLibrary' } as const, EMPTY, {
  shape: 'library-1',
})
const project = atom({ plugin: 'info-plus', key: 'promptProject' } as const, [], {
  shape: 'project-1',
})
const prefs = atom({ plugin: 'info-plus', key: 'promptPrefs' } as const, DEFAULT_PREFS, {
  shape: 'prefs-1',
})
const view = atom({ plugin: 'info-plus', key: 'promptView' } as const, FIRST_VIEW, {
  shape: 'view-2',
})
const filter = atom({ plugin: 'info-plus', key: 'promptFilter' } as const, NO_FILTER, {
  shape: 'filter-1',
})
// What is typed into the open form. No drawing reads these two, so that typing
// never redraws the field being typed in.
const draft = atom({ plugin: 'info-plus', key: 'promptDraft' } as const, NO_DRAFT, {
  shape: 'draft-1',
})
const answers = atom(
  { plugin: 'info-plus', key: 'promptAnswers' } as const,
  {},
  {
    shape: 'answers-1',
  },
)
const parked = atom({ plugin: 'info-plus', key: 'promptParked' } as const, null, {
  shape: 'parked-1',
})
const lastSent = atom({ plugin: 'info-plus', key: 'lastSent' } as const, '')
const repeating = atom({ plugin: 'info-plus', key: 'promptRepeat' } as const, null, {
  shape: 'repeat-1',
})

// A drawing that calls a `get` is drawn again when that value is next set.

export async function getLibrary($: EngineInterface): Promise<PromptLibrary> {
  return read($, library)
}

export async function setLibrary(
  $: EngineInterface,
  change: (now: PromptLibrary) => PromptLibrary,
): Promise<void> {
  await update($, library, change)
}

export async function getProject($: EngineInterface): Promise<ProjectPrompt[]> {
  return read($, project)
}

export async function setProject(
  $: EngineInterface,
  change: (now: ProjectPrompt[]) => ProjectPrompt[],
): Promise<void> {
  await update($, project, change)
}

export async function getPrefs($: EngineInterface): Promise<PromptPrefs> {
  return read($, prefs)
}

export async function setPrefs(
  $: EngineInterface,
  change: (now: PromptPrefs) => PromptPrefs,
): Promise<void> {
  await update($, prefs, change)
}

export async function getView($: EngineInterface): Promise<PromptView> {
  return read($, view)
}

export async function setView(
  $: EngineInterface,
  change: (now: PromptView) => PromptView,
): Promise<void> {
  await update($, view, change)
}

export async function getFilter($: EngineInterface): Promise<PromptFilter> {
  return read($, filter)
}

export async function setFilter(
  $: EngineInterface,
  change: (now: PromptFilter) => PromptFilter,
): Promise<void> {
  await update($, filter, change)
}

export async function getDraft($: EngineInterface): Promise<PromptDraft> {
  return read($, draft)
}

export async function setDraft(
  $: EngineInterface,
  change: (now: PromptDraft) => PromptDraft,
): Promise<void> {
  await update($, draft, change)
}

export async function getParked($: EngineInterface): Promise<ParkedDraft | null> {
  return read($, parked)
}

export async function setParked(
  $: EngineInterface,
  change: (now: ParkedDraft | null) => ParkedDraft | null,
): Promise<void> {
  await update($, parked, change)
}

export const isSameDraft = (a: PromptDraft, b: PromptDraft): boolean =>
  a.name === b.name &&
  a.description === b.description &&
  a.tags === b.tags &&
  a.text === b.text &&
  (a.repeat ?? '') === (b.repeat ?? '')

/**
 * Puts an unsaved edit aside, for the list to offer again. Called before
 * something other than the editor's own buttons takes the editor's place.
 */
export async function park($: EngineInterface): Promise<void> {
  const now = await read($, view)
  if (now.at !== 'edit' && now.at !== 'history') {
    return
  }
  const typed = await read($, draft)
  if (!isSameDraft(typed, now.was ?? NO_DRAFT)) {
    await update($, parked, () => ({ name: now.name, was: now.was, draft: typed }))
  }
}

export async function getAnswers($: EngineInterface): Promise<Record<string, string>> {
  return read($, answers)
}

export async function setAnswers(
  $: EngineInterface,
  change: (now: Record<string, string>) => Record<string, string>,
): Promise<void> {
  await update($, answers, change)
}

export async function getLastSent($: EngineInterface): Promise<string> {
  return read($, lastSent)
}

export async function setLastSent(
  $: EngineInterface,
  change: (now: string) => string,
): Promise<void> {
  await update($, lastSent, change)
}

export async function getRepeat($: EngineInterface): Promise<Repeat | null> {
  return read($, repeating)
}

export async function setRepeat(
  $: EngineInterface,
  change: (now: Repeat | null) => Repeat | null,
): Promise<void> {
  await update($, repeating, change)
}
