// The prompts page where the desktop app has it: above the message box, in place of the line.
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { HOME, NOW, ROOT, stage } from './stage'

const LINE = {
  plugin: 'info-plus',
  component: 'AbovePrompt',
  requestId: 'above-prompt',
  surface: 'desktop',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 40,
    bodyColumns: 90,
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const one = (name: string, text: string, more: object = {}) => ({
  name,
  text,
  description: '',
  tags: [] as string[],
  isPinned: false,
  createdAt: NOW - 1000,
  updatedAt: NOW - 1000,
  lastUsedAt: 0,
  uses: 0,
  versions: [] as { text: string; at: number }[],
  ...more,
})
const PROMPTS = [
  one('clean-up', 'Tidy the code.', {
    tags: ['style'],
    isPinned: true,
    versions: [{ text: 'Tidy.', at: NOW - 5000 }],
  }),
  one('explain', 'Explain {{what}} in {{tone=plain}} words, {{size:short|long}}.'),
]

const begin = async ($: Engine) =>
  $.session.start({ cwd: ROOT, surface: 'desktop', isInteractive: true })
const run = async ($: Engine, command: string, args = '') => {
  const origin = { kind: 'composer' } as const
  const presentation = { isFullscreen: true, columns: 80 }

  return (await $.command.run({ command, args, origin, presentation })).text
}

test('the line opens into the prompts, and folds up when one goes in the message box', async ($, on) => {
  const so = stage(on, { prompts: PROMPTS })
  await begin($)
  const ui = await $.ui.mount(LINE)
  expect(await ui.find({ key: 'use:clean-up' })).toBeUndefined()
  await ui.press({ key: 'open-prompts' })
  expect(await ui.find({ key: 'use:clean-up' })).toBeDefined()

  // The two pages are a press apart, and neither is a pane with a tab.
  await ui.press({ key: 'page-usage' })
  expect(await ui.find({ text: 'Usage credits' })).toBeDefined()
  await ui.press({ key: 'page-prompts' })
  expect(so.opened).toEqual([])

  await ui.press({ key: 'use:clean-up' })
  expect(so.box.text).toBe('Tidy the code.')
  expect(await ui.find({ key: 'use:clean-up' })).toBeUndefined()
  expect(await ui.find({ key: 'open-prompts' })).toBeDefined()

  await ui.press({ key: 'open-prompts' })
  await ui.press({ key: 'close' })
  expect(await ui.find({ key: 'open-prompts' })).toBeDefined()
  await ui.unmount()
})

test('/prompts and the blanks of a prompt show there too', async ($, on) => {
  const so = stage(on, { prompts: PROMPTS })
  await begin($)
  const ui = await $.ui.mount(LINE)
  expect(await run($, 'prompts', 'expl')).toBeUndefined()
  expect(await ui.find({ key: 'use:explain' })).toBeDefined()
  expect(await ui.find({ key: 'use:clean-up' })).toBeUndefined()

  await run($, 'info')
  expect(await ui.find({ text: 'Usage credits' })).toBeDefined()

  await run($, 'p-explain')
  const field = (await ui.findAll({ type: 'Input' }))[0]?.key ?? ''
  expect(field).toMatch(/^what:/)
  await ui.input({ key: field, text: 'the parser', kind: 'change' })
  await ui.press({ key: 'insert' })
  expect(so.box.text).toBe('Explain the parser in plain words, short.')
  expect(await ui.find({ key: 'open-prompts' })).toBeDefined()
  expect(so.opened).toEqual([])
  await ui.unmount()
})

test('a prompt that goes nowhere leaves the page open', async ($, on) => {
  const so = stage(on, { prompts: PROMPTS })
  so.without.add('box')
  so.without.add('clipboard')
  await begin($)
  const ui = await $.ui.mount(LINE)
  await ui.press({ key: 'open-prompts' })
  await ui.press({ key: 'use:clean-up' })
  expect(so.toasts.at(-1)).toMatch(/could not reach the prompt box/)
  expect(await ui.find({ key: 'use:clean-up' })).toBeDefined()
  await ui.unmount()
})

test('the side panel takes over the page that was open', async ($, on) => {
  const so = stage(on, { prompts: PROMPTS })
  await begin($)
  const ui = await $.ui.mount(LINE)
  await ui.press({ key: 'open-prompts' })
  await ui.press({ key: 'dock' })
  expect(so.opened).toEqual(['info'])
  expect(await ui.find({ key: 'open-prompts' })).toBeDefined()
  await ui.unmount()
})

test('a figure that moves draws no form anew', async ($, on) => {
  const so = stage(on, { prompts: PROMPTS })
  let drawn = 0
  on('ui.invalidate', () => {
    drawn++

    return { value: undefined }
  })
  await begin($)
  const ui = await $.ui.mount(LINE)
  await ui.press({ key: 'open-prompts' })
  await ui.press({ key: 'new' })
  const field = (await ui.findAll({ type: 'Input' }))[0]?.key ?? ''
  await ui.input({ key: field, text: 'half a na', kind: 'change' })
  const before = drawn
  await so.clock.advance(5000)
  expect(drawn).toBe(before)
  expect((await ui.findAll({ type: 'Input' }))[0]?.key).toBe(field)
  await ui.unmount()
})

test('nothing on the page is nested deeper than the desktop app draws', async ($, on) => {
  type Node = string | { type: string; children?: Node[] }
  const depth = (node: Node): number =>
    typeof node === 'string' ? 0 : 1 + Math.max(0, ...(node.children ?? []).map(depth))
  const trash = [{ prompt: one('gone', 'x'), deletedAt: NOW - 1000 }]
  const so = stage(on, {
    library: { schema: 1, prompts: PROMPTS, trash },
    prefs: { hasBar: true },
  })
  so.files.set(`${ROOT}/.claude/prompts/ship.md`, 'Ship {{it}}')
  await begin($)
  for (const bodyColumns of [45, 90, 200]) {
    const ui = await $.ui.mount({ ...LINE, props: { ...LINE.props, bodyColumns } })
    const check = async () =>
      expect(depth((await ui.drawn()) as Node)).toBeLessThanOrEqual(6)
    await check()
    await ui.press({ key: 'open-prompts' })
    await check()
    // Each view, and the way back from it.
    for (const [key, back] of [
      ['new', 'cancel'],
      ['transfer', 'back'],
      ['settings', 'back'],
      ['trash', 'back'],
      ['shared:ship', 'cancel'],
      ['edit:clean-up', 'history'],
    ] as const) {
      await ui.press({ key })
      await check()
      await ui.press({ key: back })
      await check()
    }
    await ui.press({ key: 'back' })
    await ui.press({ key: 'cancel' })
    await ui.press({ key: 'close' })
    await ui.unmount()
  }
})

test('what Prompt Keeper saved comes along once, and is left where it was', async ($, on) => {
  const so = stage(on, { prompts: [one('clean-up', 'Mine.')] })
  const file = `${HOME}/.claude/plugins/store/prompt-keeper_prompt-keeper-0a1b2c3d4e5f.json`
  const theirs = JSON.stringify({
    library: {
      schema: 1,
      prompts: PROMPTS,
      trash: [{ prompt: one('gone', 'x'), deletedAt: NOW - 1000 }],
    },
    prefs: { sort: 'most', hasBar: true },
  })
  so.files.set(file, theirs)
  so.files.set(file.replace('_prompt-keeper-', '_inline-'), theirs.replaceAll('explain', 'other'))
  await begin($)
  const kept = () =>
    so.kept.get('library')?.value as { prompts: { name: string }[]; trash: unknown[] }
  expect(kept().prompts.map(own => own.name)).toEqual(['clean-up', 'clean-up-2', 'explain'])
  expect(kept().trash.length).toBe(1)
  expect(so.kept.get('prefs')?.value).toMatchObject({ sort: 'most', hasBar: true })
  expect(so.commands).toContain('p-explain')
  expect(so.files.get(file)).toBe(theirs)

  await run($, 'p-del', 'explain')
  await begin($)
  expect(kept().prompts.map(own => own.name)).toEqual(['clean-up', 'clean-up-2'])
})

test('a prompt put in a message counts as one message of the person', async ($, on) => {
  const so = stage(on, { prompts: PROMPTS })
  await begin($)
  await $.prompt.submit({ text: 'First: ;;clean-up', wait: false, origin: { kind: 'composer' } })
  expect(so.sent.at(-1)?.text).toBe('First: Tidy the code.')
  await $.prompt.submit({ text: ';;explain', wait: false, origin: { kind: 'composer' } })
  expect((so.kept.get('lifetime')?.value as { messages: number }).messages).toBe(1)
})
