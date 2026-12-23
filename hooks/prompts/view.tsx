// The prompts page. Each function draws one of its views, as the rows that go under the header.
import type { EngineInterface, RenderChildren, RenderElement, RenderInput } from 'claude-code'

import { look } from '../place'
import type { Site } from '../place'
import type { PromptBlank, PromptDraft, PromptSort, PromptView, SavedPrompt } from '../../types'
import { blanksOf, parse } from './blanks'
import {
  attempt,
  bringBack,
  duplicate,
  editSaved,
  improve,
  openCopy,
  openEditor,
  openNew,
  resume,
  saveEditor,
  show,
  takeSuggestion,
  useLastSent,
} from './edit'
import { openWith } from './commands'
import { toBackup } from './files'
import { bringIn, load, reason, savePrefs, syncCommands, takeOut } from './keep'
import {
  TRASH_DAYS,
  ago,
  count,
  emptyTrash,
  pin,
  preview,
  remove,
  restore,
  save,
  search,
  sorted,
  summary,
  tagsOf,
} from './library'
import { STARTERS } from './starters'
import {
  NO_FILTER,
  getDraft,
  getFilter,
  getLastSent,
  getLibrary,
  getParked,
  getPrefs,
  getProject,
  getView,
  setAnswers,
  setDraft,
  setFilter,
  setParked,
  setView,
} from './state'
import type { Given, Target } from './use'
import { finish, focusOn, formNumber, isDoublePress, openPrompts, start, targetNamed } from './use'

type ViewAt<At extends PromptView['at']> = Extract<PromptView, { at: At }>

/** Prompts on one page of the list: fewer above the message box, which is not to go far. */
const PAGE = { Pane: 20, AbovePrompt: 8 }
const TRASH_ROWS = 50
/** How much of a prompt its form shows. */
const FORM_LINES = 6
const PINNED = 6

// Presses under way: sending waits until Claude is done with what it is doing.
const pressed = new Set<string>()

/** Uses a prompt from a press, and says in a toast what came of it. */
export async function press($: EngineInterface, source: Target['source'], name: string, given: Given): Promise<void> {
  const act = `${given.how}:${source}:${name}`
  if (pressed.has(act)) {
    $.ui.toast(`"${name}" is already on its way.`)

    return
  }
  pressed.add(act)
  try {
    // Another session may have changed it since this one drew it.
    await load($)
    const target = await targetNamed($, source, name)
    const outcome = target === undefined ? { text: `"${name}" is not in the library any more.` } : await start($, target, given)
    $.ui.toast(outcome.text)
  } catch (error) {
    $.ui.toast(`That did not work: ${reason(error)}`)
  } finally {
    pressed.delete(act)
  }
}

/** The person's prompts and the project's that fit a search, best first. */
async function matching($: EngineInterface, query: string) {
  const { prompts } = await getLibrary($)
  const shared = await getProject($)
  const { sort } = await getPrefs($)
  const { tag } = await getFilter($)

  return {
    found: search(sorted(prompts, sort), query, tag),
    foundShared: search(
      shared.filter(one => !prompts.some(own => own.name === one.name)),
      query,
      tag,
    ),
  }
}

/** Uses the best match for what stands in the search box. */
async function useFirst($: EngineInterface, typed: string): Promise<void> {
  if (await isDoublePress($)) {
    return
  }
  const { found, foundShared } = await matching($, typed)
  const [first] = found
  const [firstShared] = foundShared
  if (first !== undefined) {
    await press($, 'own', first.name, { how: 'insert', isAsking: true })
  } else if (firstShared !== undefined) {
    await press($, 'project', firstShared.name, { how: 'insert', isAsking: true })
  }
}

export async function drawPrompts($: EngineInterface, e: Site): Promise<RenderChildren> {
  const now = await getView($)
  switch (now.at) {
    case 'edit':
      return drawEditor($, e, now)
    case 'fill':
      return drawForm($, e, now)
    case 'history':
      return drawHistory($, e, now)
    case 'trash':
      return drawTrash($, e, now)
    case 'transfer':
      return drawTransfer($, e, now)
    case 'settings':
      return drawSettings($, e)
    default:
      return drawList($, e)
  }
}

/** The buttons and shapes these views share, on top of what every page has. */
function shapes($: EngineInterface, e: Site) {
  const all = look($, e)
  const { Box, Text, Button, near } = all
  const quiet = (key: string, label: string, onPress: () => unknown) => (
    <Button key={key} label={label} plain dimColor onPress={() => void onPress()} />
  )
  const buttons = (key: string, children: RenderChildren) => (
    <Box flexDirection="row" alignItems="center" columnGap={1} flexWrap="wrap" key={key}>
      {children}
    </Box>
  )
  /** A title with one thing at its right: the way back, or what this part is for. */
  const titled = (title: string, right?: RenderChildren) => (
    <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} key={`title-${title}`}>
      <Text weight="semibold">{title}</Text>
      {right}
    </Box>
  )
  const group = (key: string, children: RenderChildren) => (
    <Box flexDirection="column" rowGap={near} key={key}>
      {children}
    </Box>
  )

  return { ...all, quiet, buttons, titled, group, back: () => quiet('back', 'Back', () => show($, { at: 'list' })) }
}

async function drawList($: EngineInterface, e: Site): Promise<RenderChildren> {
  const { Box, Button, Input, Select, Text, caption, quiet, buttons, titled, group, isWide, abreast, width, near } = shapes($, e)
  const { prompts, trash } = await getLibrary($)
  const shared = await getProject($)
  const { sort } = await getPrefs($)
  const { query, initial, tag, page, form } = await getFilter($)
  const held = await getParked($)
  const add = <Button key="new" label="New prompt" hotkey="n" onPress={() => openNew($)} />
  const unsaved =
    held !== null &&
    buttons('unsaved', [
      <Button key="resume" label={`Go on editing ${held.name ?? 'your new prompt'} (not saved)`} onPress={() => resume($)} />,
      quiet('discard', 'Discard', () => setParked($, () => null)),
    ])
  const bin = trash.length > 0 && quiet('trash', `Trash (${trash.length})`, () => show($, { at: 'trash', isSure: false }))

  if (prompts.length === 0 && shared.length === 0) {
    return [
      unsaved,
      group('none', [
        <Text weight="semibold" key="title">
          No prompts yet.
        </Text>,
        caption('Save the ones you type again and again, then call them with /p and their name.'),
      ]),
      buttons('first', [
        add,
        <Button key="starters" label="Add starter prompts" onPress={() => addStarters($)} />,
        quiet('transfer', 'Import', () => openTransfer($)),
        bin,
      ]),
    ]
  }

  const { found, foundShared } = await matching($, query)
  const size = PAGE[e.component]
  const pages = Math.max(1, Math.ceil(found.length / size))
  const at = Math.min(page, pages - 1)
  const tags = tagsOf([...prompts, ...shared])

  // A prompt: its name, which puts it in the message box, what else to do with it, and a line about it.
  const row = (name: string, title: string, about: string, use: () => unknown, others: RenderChildren) => (
    <Box flexDirection="column" width={isWide ? width : undefined} flexGrow={isWide ? 1 : undefined} flexShrink={isWide ? 1 : undefined} key={`row-${name}`}>
      <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={1}>
        <Button key={name} plain onPress={() => void use()}>
          {title}
        </Button>
        <Box flexDirection="row" flexShrink={0} gap={1}>
          {others}
        </Box>
      </Box>
      {caption(about, undefined, 'truncate')}
    </Box>
  )
  // Side by side where there is room; the empty ones keep a last row from stretching.
  const rows = (key: string, all: RenderElement[]) => (
    <Box flexDirection={isWide ? 'row' : 'column'} flexWrap={isWide ? 'wrap' : undefined} columnGap={4} rowGap={near} key={key}>
      {all}
      {isWide && Array.from({ length: abreast - 1 }, (_, i) => <Box width={width} flexGrow={1} flexShrink={1} key={`${key}-room-${i}`} />)}
    </Box>
  )

  return [
    unsaved,
    group('find', [
      <Input
        key={`search:${form}`}
        label="Search"
        placeholder="name, word or #tag"
        value={initial}
        submitLabel="use the first"
        autoFocus
        onInput={typed => void setFilter($, now => ({ ...now, query: typed, page: 0 }))}
        onSubmit={typed => useFirst($, typed)}
      />,
      <Box flexDirection="row" alignItems="center" columnGap={2} flexWrap="wrap" key="order">
        {tags.length > 0 && (
          <Select
            key="tag"
            label="Tag"
            value={tag}
            options={[{ value: '', label: 'any' }, ...tags.map(one => ({ value: one, label: `#${one}` }))]}
            onSelect={picked => void setFilter($, now => ({ ...now, tag: picked, page: 0 }))}
          />
        )}
        <Select
          key="sort"
          label="Sort"
          value={sort}
          options={[
            { value: 'name', label: 'by name' },
            { value: 'recent', label: 'last used' },
            { value: 'most', label: 'most used' },
            { value: 'newest', label: 'newest' },
          ]}
          onSelect={picked => void savePrefs($, { sort: picked as PromptSort })}
        />
        {(query !== '' || tag !== '') &&
          quiet('clear', 'Clear search', async () => {
            await setFilter($, () => ({ ...NO_FILTER, form: form + 1 }))
            await focusOn($, `search:${form + 1}`)
          })}
      </Box>,
    ]),
    found.length + foundShared.length === 0 && caption('Nothing matches.'),
    found.length > 0 &&
      rows(
        'own',
        found.slice(at * size, (at + 1) * size).map(one =>
          row(
            `use:${one.name}`,
            one.isPinned ? `★ ${one.name}` : one.name,
            [summary(one), ...one.tags.map(word => `#${word}`)].join('  '),
            () => press($, 'own', one.name, { how: 'insert', isAsking: true }),
            [
              quiet(`send:${one.name}`, 'Send', () => press($, 'own', one.name, { how: 'send', isAsking: true })),
              quiet(`edit:${one.name}`, 'Edit', () => editSaved($, one.name)),
            ],
          ),
        ),
      ),
    pages > 1 &&
      buttons('pages', [
        at > 0 && quiet('before', 'Previous', () => setFilter($, now => ({ ...now, page: at - 1 }))),
        caption(`Page ${at + 1} of ${pages}`),
        at < pages - 1 && quiet('after', 'Next', () => setFilter($, now => ({ ...now, page: at + 1 }))),
      ]),
    foundShared.length > 0 && titled('From this project'),
    foundShared.length > 0 &&
      rows(
        'shared',
        foundShared.map(one =>
          row(
            `shared:${one.name}`,
            one.name,
            summary(one),
            () => press($, 'project', one.name, { how: 'insert', isAsking: true }),
            quiet(`keep:${one.name}`, 'Save a copy', () => openCopy($, one)),
          ),
        ),
      ),
    buttons('more', [add, quiet('transfer', 'Import and export', () => openTransfer($)), quiet('settings', 'Settings', () => show($, { at: 'settings' })), bin]),
  ]
}

async function addStarters($: EngineInterface): Promise<void> {
  const isAdded = await attempt($, (from, now) =>
    STARTERS.reduce((so, one) => (so.prompts.some(own => own.name === one.name) ? so : save(so, one, now)), from),
  )
  if (isAdded) {
    await show($, { at: 'list' })
    $.ui.toast(`Added ${count(STARTERS.length, 'prompt')}. Press one to try it.`)
  }
}

async function openTransfer($: EngineInterface): Promise<void> {
  await show($, { at: 'transfer', form: formNumber(), note: '' })
}

async function drawEditor($: EngineInterface, e: Site, form: ViewAt<'edit'>): Promise<RenderChildren> {
  const { Button, Input, Text, caption, quiet, buttons, titled, group } = shapes($, e)
  const { prompts } = await getLibrary($)
  const last = await getLastSent($)
  const one = prompts.find(own => own.name === form.name)
  const type = (field: keyof PromptDraft) => (typed: string) => {
    void setDraft($, now => ({ ...now, [field]: typed }))
  }
  const submit = (field: keyof PromptDraft) => async (typed: string) => {
    await setDraft($, now => ({ ...now, [field]: typed }))
    await saveEditor($, false)
  }

  return [
    titled(form.name === null ? 'New prompt' : `Edit ${form.name}`),
    group('fields', [
      <Input
        key={`name:${form.form}`}
        label="Name"
        placeholder="short-name"
        value={form.initial.name}
        submitLabel="save"
        {...(form.name === null ? { autoFocus: true as const } : {})}
        onInput={type('name')}
        onSubmit={submit('name')}
      />,
      <Input
        key={`text:${form.form}`}
        label="Prompt"
        placeholder="What Claude should do"
        value={form.initial.text}
        rows={e.component === 'Pane' ? 10 : 6}
        submitLabel="save"
        onInput={type('text')}
        onSubmit={submit('text')}
      />,
      <Input
        key={`description:${form.form}`}
        label="Description"
        placeholder="one line, for the list (optional)"
        value={form.initial.description}
        submitLabel="save"
        onInput={type('description')}
        onSubmit={submit('description')}
      />,
      <Input
        key={`tags:${form.form}`}
        label="Tags"
        placeholder="review, tests (optional)"
        value={form.initial.tags}
        submitLabel="save"
        onInput={type('tags')}
        onSubmit={submit('tags')}
      />,
    ]),
    form.error !== '' && (
      <Text color="error" key="error">
        {form.error}
      </Text>
    ),
    buttons('save', [
      form.isRisky ? (
        <Button key="save-anyway" label="Save anyway" onPress={() => saveEditor($, true)} />
      ) : (
        <Button key="save" label="Save" variant="primary" onPress={() => saveEditor($, false)} />
      ),
      quiet('cancel', 'Cancel', () => show($, { at: 'list' })),
      form.name === null && last !== '' && quiet('last', 'Use my last message', () => useLastSent($)),
      quiet('improve', form.isBusy ? 'Asking Claude…' : 'Improve with Claude', () => improve($)),
    ]),
    form.suggestion !== '' &&
      group('suggestion', [
        titled('Claude suggests'),
        <Text key="text">{form.suggestion}</Text>,
        buttons('take-or-leave', [
          <Button key="take" label="Use this" variant="primary" onPress={() => takeSuggestion($)} />,
          <Button key="leave" label="Keep mine" onPress={() => setView($, now => (now.at === 'edit' ? { ...now, suggestion: '' } : now))} />,
        ]),
      ]),
    one !== undefined &&
      buttons('with', [
        quiet('pin', one.isPinned ? 'Unpin' : 'Pin to the top', () => attempt($, from => pin(from, one.name, !one.isPinned))),
        quiet('duplicate', 'Duplicate', () => duplicate($, one.name)),
        <Button
          key="copy"
          label="Copy"
          plain
          dimColor
          onPress={async on => {
            const { text } = await getDraft($)
            const { isCopied } = await $.ui.copy({ text, surface: on.surface })
            $.ui.toast(isCopied ? `Copied "${one.name}".` : 'Could not reach the clipboard.')
          }}
        />,
        quiet('history', `History (${one.versions.length})`, () => show($, { at: 'history', name: one.name, was: form.was })),
        quiet('delete', 'Delete', () => throwAway($, one.name)),
      ]),
    caption(
      'Blanks: {{file}}, {{tone=friendly}}, {{size:small|large}}. These fill themselves: ' +
        '{{date}}, {{folder}}, {{branch}}, {{selection}}, {{draft}}, {{reply}}.',
    ),
  ]
}

export async function throwAway($: EngineInterface, name: string): Promise<boolean> {
  const isGone = await attempt($, (from, now) => remove(from, name, now))
  if (isGone) {
    await show($, { at: 'list' })
    $.ui.toast(`"${name}" is in the trash for ${TRASH_DAYS} days.`)
  }

  return isGone
}

const placeholderOf = (blank: PromptBlank): string => {
  if (blank.fallback === undefined) {
    return blank.hint
  }

  return blank.fallback === '' ? 'optional' : `${blank.fallback} (if left empty)`
}

const isLong = (key: string): boolean => ['selection', 'draft', 'reply', 'args'].includes(key)

async function drawForm($: EngineInterface, e: Site, form: ViewAt<'fill'>): Promise<RenderChildren> {
  const { Button, Input, Select, Text, quiet, buttons, group } = shapes($, e)
  const target = await targetNamed($, form.source, form.name)
  const set = async (key: string, typed: string): Promise<void> => {
    await setAnswers($, now => ({ ...now, [key]: typed }))
  }

  return [
    group('prompt', [
      <Text weight="semibold" key="name">
        {form.name}
      </Text>,
      <Text size="caption" dimColor maxLines={FORM_LINES} key="text">
        {target?.prompt.text ?? ''}
      </Text>,
    ]),
    ...form.blanks.map((blank, index) =>
      blank.options.length > 0 ? (
        <Select
          key={`${blank.key}:${form.form}`}
          label={blank.label}
          value={form.initial[blank.key] ?? blank.options[0] ?? ''}
          options={blank.options.map(value => ({ value, label: value }))}
          onSelect={async picked => {
            await set(blank.key, picked)
            await setView($, now => (now.at === 'fill' && now.form === form.form ? { ...now, initial: { ...now.initial, [blank.key]: picked } } : now))
          }}
        />
      ) : (
        <Input
          key={`${blank.key}:${form.form}`}
          label={blank.label}
          placeholder={placeholderOf(blank)}
          value={form.initial[blank.key] ?? ''}
          rows={isLong(blank.key) ? 5 : 1}
          submitLabel={form.how === 'send' ? 'send' : 'put in the box'}
          {...(index === 0 ? { autoFocus: true as const } : {})}
          onInput={typed => void set(blank.key, typed)}
          onSubmit={async typed => {
            await set(blank.key, typed)
            if (!(await isDoublePress($))) {
              await finish($, form.how, false)
            }
          }}
        />
      ),
    ),
    form.error !== '' && (
      <Text color="error" key="error">
        {form.error}
      </Text>
    ),
    buttons('go', [
      <Button key="insert" label="Put in the box" {...(form.how === 'insert' ? { variant: 'primary' as const } : {})} onPress={() => finish($, 'insert', false)} />,
      form.source === 'own' && (
        <Button key="send" label="Send" {...(form.how === 'send' ? { variant: 'primary' as const } : {})} onPress={() => finish($, 'send', false)} />
      ),
      quiet('as-is', 'Leave the blanks', () => finish($, 'insert', true)),
      quiet('cancel', 'Cancel', () => show($, { at: 'list' })),
    ]),
  ]
}

async function backToEditor($: EngineInterface, one: SavedPrompt | undefined, was: PromptDraft | null): Promise<void> {
  if (one === undefined) {
    await show($, { at: 'list' })
  } else {
    // What was typed before the history was opened is still in the draft.
    await openEditor($, one.name, await getDraft($), was)
  }
}

async function drawHistory($: EngineInterface, e: Site, at: ViewAt<'history'>): Promise<RenderChildren> {
  const { Text, caption, quiet, titled, group } = shapes($, e)
  const { prompts } = await getLibrary($)
  const one = prompts.find(own => own.name === at.name)
  const now = await $.clock.now()
  const versions = one?.versions ?? []

  return [
    titled(
      `Earlier versions of ${at.name}`,
      quiet('back', 'Back', () => backToEditor($, one, at.was)),
    ),
    versions.length === 0 && caption('None yet. Each time you change the text, the one before is kept here.'),
    ...versions.map((old, index) =>
      group(`version-${index}`, [
        titled(
          `Replaced ${ago(old.at, now)}`,
          quiet(`back:${index}`, 'Bring back', () => bringBack($, at.name, old.text)),
        ),
        <Text size="caption" dimColor maxLines={6} key="text">
          {preview(old.text, 600)}
        </Text>,
      ]),
    ),
  ]
}

async function drawTrash($: EngineInterface, e: Site, at: ViewAt<'trash'>): Promise<RenderChildren> {
  const { Button, caption, quiet, titled, group, back } = shapes($, e)
  const { trash } = await getLibrary($)
  const now = await $.clock.now()

  return [
    titled('Trash', back()),
    caption(trash.length === 0 ? 'Empty. Deleted prompts wait here before they go.' : `Deleted prompts stay for ${TRASH_DAYS} days.`),
    ...trash.slice(0, TRASH_ROWS).map(one =>
      group(`gone-${one.prompt.name}-${one.deletedAt}`, [
        titled(
          one.prompt.name,
          quiet(`restore:${one.prompt.name}:${one.deletedAt}`, 'Restore', async () => {
            await attempt($, from => restore(from, one.prompt.name, one.deletedAt))
            await focusOn($, 'back')
          }),
        ),
        caption(`${ago(one.deletedAt, now)}  ${summary(one.prompt)}`, undefined, 'truncate'),
      ]),
    ),
    trash.length > 0 && !at.isSure && quiet('empty', 'Empty the trash', () => show($, { at: 'trash', isSure: true })),
    trash.length > 0 && at.isSure && (
      <Button
        key="empty-sure"
        label={`Delete ${count(trash.length, 'prompt')} for good`}
        onPress={async () => {
          await attempt($, from => emptyTrash(from, trash))
          await show($, { at: 'trash', isSure: false })
        }}
      />
    ),
  ]
}

async function transfer($: EngineInterface, run: 'in' | 'out', typed: string): Promise<void> {
  let note: string
  try {
    note = run === 'in' ? await bringIn($, typed) : await takeOut($, typed)
  } catch (error) {
    note = `That did not work: ${reason(error)}`
  }
  await show($, { at: 'transfer', form: formNumber(), note })
}

async function drawTransfer($: EngineInterface, e: Site, at: ViewAt<'transfer'>): Promise<RenderChildren> {
  const { Button, Input, Text, caption, buttons, titled, back } = shapes($, e)

  return [
    titled('Import', back()),
    <Input
      key={`in:${at.form}`}
      label="From"
      placeholder="a backup, a Markdown file or a folder; or paste a backup"
      value=""
      submitLabel="import"
      onSubmit={typed => {
        if (typed.trim() !== '') {
          void transfer($, 'in', typed)
        }
      }}
    />,
    buttons('from', <Button key="commands" label="Import my Claude Code commands" onPress={() => transfer($, 'in', 'commands')} />),
    titled('Export'),
    <Input
      key={`out:${at.form}`}
      label="To"
      placeholder="a .json file, or a folder for Markdown files"
      value=""
      submitLabel="export"
      onSubmit={typed => void transfer($, 'out', typed)}
    />,
    buttons('to', [
      <Button key="backup" label="Save a backup in my home folder" onPress={() => transfer($, 'out', '')} />,
      <Button
        key="copy-backup"
        label="Copy a backup"
        onPress={async on => {
          const text = toBackup(await getLibrary($), await $.clock.now())
          const { isCopied } = await $.ui.copy({ text, surface: on.surface })
          $.ui.toast(isCopied ? 'The backup is on the clipboard.' : 'Could not reach the clipboard.')
        }}
      />,
    ]),
    at.note !== '' && <Text key="note">{at.note}</Text>,
    caption('A folder of Markdown files at .claude/prompts in a project shows up here for everyone who works on it.'),
  ]
}

async function drawSettings($: EngineInterface, e: Site): Promise<RenderChildren> {
  const { Box, Button, Select, Text, caption, titled, group, back } = shapes($, e)
  const now = await getPrefs($)
  const either = (key: string, text: string, isOn: boolean, onPress: () => unknown) => (
    <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} key={`set-${key}`}>
      <Text>{text}</Text>
      <Button key={key} label={isOn ? 'On' : 'Off'} onPress={() => void onPress()} />
    </Box>
  )

  return [
    titled('Settings', back()),
    <Select
      key="commands"
      label="Slash commands like /p-review for"
      value={now.commands}
      options={[
        { value: 'all', label: 'every prompt' },
        { value: 'pinned', label: 'pinned prompts' },
        { value: 'off', label: 'no prompts' },
      ]}
      onSelect={async picked => {
        await savePrefs($, { commands: picked === 'pinned' || picked === 'off' ? picked : 'all' })
        await syncCommands($)
      }}
    />,
    group('switches', [
      either('bar', 'Pinned prompts as buttons above the message box', now.hasBar, () => savePrefs($, { hasBar: !now.hasBar })),
      either('inline', 'Swap ;;name in a message for the prompt', now.hasInline, () => savePrefs($, { hasInline: !now.hasInline })),
    ]),
    caption("Your prompts stay on this computer, as plain text in Claude Code's own folder."),
  ]
}

/** The pinned prompts as a row of buttons, where that is turned on and there are any. */
export async function drawPinned($: EngineInterface, e: RenderInput<'AbovePrompt'>): Promise<RenderElement | undefined> {
  const { hasBar } = await getPrefs($)
  if (!hasBar) {
    return undefined
  }
  const { prompts } = await getLibrary($)
  const pinned = sorted(prompts, 'name').filter(one => one.isPinned)
  if (pinned.length === 0) {
    return undefined
  }
  const { Box, Button } = $.ui.resolve(e)

  return (
    <Box flexDirection="row" columnGap={1} flexWrap="wrap" paddingX={e.surface === 'desktop' ? 1 : 0} key="pinned">
      {pinned.slice(0, PINNED).map(one => (
        <Button key={`bar:${one.name}`} label={one.name} dimColor onPress={() => press($, 'own', one.name, { how: 'insert', isAsking: true })} />
      ))}
      {e.surface !== 'desktop' && <Button key="bar-more" label="Prompts…" dimColor onPress={() => openPrompts($)} />}
    </Box>
  )
}

/** Whether a prompt has a place for selected text, for the right-click menu. */
const takesSelection = (one: SavedPrompt): boolean => blanksOf(parse(one.text)).some(blank => blank.key === 'selection')

/** What the desktop app's right-click menu offers on a text; nothing where there is none. */
export async function drawMenu($: EngineInterface, e: RenderInput<'ContextMenu'>): Promise<RenderElement | undefined> {
  const text = e.props.selection?.text ?? (e.props.code?.isBlock ? e.props.code.text : '')
  if (text.trim() === '') {
    return undefined
  }
  const { Box, Button } = $.ui.resolve(e)
  const { prompts } = await getLibrary($)
  const fitting = sorted(prompts, 'most').filter(takesSelection).slice(0, 4)

  return (
    <Box flexDirection="column">
      <Button key="save-prompt" label="Save as prompt" onPress={() => openWith($, text)} />
      {fitting.map(one => (
        <Button key={`with:${one.name}`} label={`Use ${one.name} on this`} onPress={() => press($, 'own', one.name, { how: 'insert', values: { selection: text } })} />
      ))}
    </Box>
  )
}
