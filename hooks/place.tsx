// Where the mod shows, and which of its two pages is open there: the pane, or in the desktop
// app the line above the message box, which opens in its place.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderChildren, RenderInput } from 'claude-code'

import type { Page, Place } from '../types'

export const PANE = 'info'
export const TITLE = 'Info+'

/** What one of the pages is drawn in. */
export type Site = RenderInput<'Pane'> | RenderInput<'AbovePrompt', 'desktop'>

const place = atom({ plugin: 'info-plus', key: 'place' } as const, { line: null, pane: 'usage' } as Place)

export async function getPlace($: EngineInterface): Promise<Place> {
  return read($, place)
}

export async function setPlace($: EngineInterface, next: Partial<Place>): Promise<void> {
  await update($, place, now => ({ ...now, ...next }))
}

// The id of the line, once the desktop app has drawn it.
let lineId: string | undefined

export const sawLine = (requestId: string): void => {
  lineId = requestId
}

export async function hasLine($: EngineInterface): Promise<boolean> {
  return lineId !== undefined && (await $.session.surfaces()).includes('desktop')
}

export async function isPaneShown($: EngineInterface): Promise<boolean> {
  return (await $.ui.panes()).some(pane => pane.id === PANE && pane.isShown)
}

/** Opens a page where the person has the mod: the line, unless the side panel is in sight. */
export async function openPage($: EngineInterface, page: Page): Promise<{ isPlaced: boolean; reason?: string }> {
  if ((await hasLine($)) && !(await isPaneShown($))) {
    await setPlace($, { line: page })
    return { isPlaced: true }
  }
  await setPlace($, { pane: page })
  // Prompts are typed at; the figures are for a look, and leave the keys where they are.
  return page === 'prompts' ? $.ui.open({ id: PANE, title: TITLE, focus: true }) : $.ui.open({ id: PANE, title: TITLE })
}

/** Folds the line up once a prompt went from it to the message box below. */
export async function foldPrompts($: EngineInterface): Promise<void> {
  if ((await getPlace($)).line === 'prompts') await setPlace($, { line: null })
}

/** Moves the keys onto something the prompts page draws, where that page has them. */
export async function focusOnKey($: EngineInterface, key: string): Promise<void> {
  const requestId = (await getPlace($)).line === 'prompts' && lineId !== undefined ? lineId : PANE
  await $.ui.focus({ requestId, key })
}

// The words every page is written in: plain headings with a figure or a button at their right,
// and dim captions.
export function look($: EngineInterface, e: Site) {
  const table = $.ui.resolve(e)
  const { Box, Text } = table
  const isTerminal = e.surface === 'terminal'
  const heading = (title: string, value?: string, color?: string) => (
    <Box flexDirection="row" justifyContent="space-between" gap={1}>
      <Text weight="semibold">{title}</Text>
      {value !== undefined && (
        <Text tabular color={color}>
          {value}
        </Text>
      )}
    </Box>
  )
  const caption = (text: string, color?: string, wrap: 'wrap' | 'truncate' = 'wrap') => (
    <Text size="caption" dimColor={color === undefined} color={color} wrap={wrap} tabular>
      {text}
    </Text>
  )
  // One column where there is little room, and side by side where there is room for two or
  // more: each is then this wide, shares what is left over, and goes below the others where
  // it does not fit.
  const room = e.props.bodyColumns - 2
  const abreast = Math.max(1, Math.min(4, Math.floor((room + 4) / 40)))
  return {
    ...table,
    heading,
    caption,
    isTerminal,
    isWide: room >= 76,
    abreast,
    width: Math.floor((room - 4 * (abreast - 1)) / abreast) - 1,
    /** Between one part of a page and the next, and between the lines of one. */
    apart: isTerminal ? 1 : 2,
    near: isTerminal ? 0 : 0.5,
  }
}

/** The row at the top of a page: the two pages by name, and what can be done with this one. */
export function header(
  $: EngineInterface,
  e: Site,
  page: Page,
  turn: (to: Page | null) => Promise<void>,
  { left, right }: { left?: RenderChildren; right?: RenderChildren } = {},
) {
  const { Box, Text, Button, isWide } = look($, e)
  const isLine = e.component !== 'Pane'
  const pages = [
    { id: 'usage', name: 'Usage' },
    { id: 'prompts', name: 'Prompts' },
  ] as const
  return (
    <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap={1} width={isWide ? '100%' : undefined} key="header">
      <Box flexDirection="row" alignItems="center" columnGap={2}>
        {left ??
          pages.map(({ id, name }) =>
            id === page ? (
              <Text weight="semibold" key={id}>
                {name}
              </Text>
            ) : (
              <Button key={`page-${id}`} plain dimColor onPress={() => turn(id)}>
                {name}
              </Button>
            ),
          )}
      </Box>
      <Box flexDirection="row" alignItems="center" columnGap={1}>
        {right}
        {isLine && (
          <Button
            key="dock"
            plain
            dimColor
            onPress={async () => {
              await turn(null)
              await setPlace($, { pane: page })
              await $.ui.open({ id: PANE, title: TITLE })
            }}
          >
            Side panel
          </Button>
        )}
        {isLine && (
          <Button key="close" plain dimColor onPress={() => turn(null)}>
            Close
          </Button>
        )}
      </Box>
    </Box>
  )
}
