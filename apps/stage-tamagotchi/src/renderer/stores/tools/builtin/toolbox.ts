import type { Tool } from '@xsai/shared-chat'

import { tool } from '@xsai/tool'
import { z } from 'zod'

import { AVATAR_STYLE_TOOL_NAME } from './avatar-style'
import { BROWSER_BACK_TOOL_NAME, BROWSER_CLICK_TOOL_NAME, BROWSER_CLOSE_TOOL_NAME, BROWSER_OPEN_TOOL_NAME, BROWSER_READ_TOOL_NAME, BROWSER_SCROLL_TOOL_NAME, BROWSER_TYPE_TOOL_NAME } from './browser'
import { FIND_FILES_TOOL_NAME, LIST_FOLDER_TOOL_NAME, MOVE_FILES_TOOL_NAME, OPEN_FILE_TOOL_NAME, TRASH_FILES_TOOL_NAME } from './files'
import { GAME_BUDDY_TOOL_NAME, SMART_SPOT_TOOL_NAME } from './game-buddy'
import { LEAGUE_LIVE_GAME_TOOL_NAME, LEAGUE_LOOKUP_TOOL_NAME } from './league'
import { PLAY_GAME_TOOL_NAME } from './mini-games'
import { MISCHIEF_MODE_TOOL_NAME } from './mischief'
import { CIRCLE_ON_SCREEN_TOOL_NAME, CLICK_ELEMENT_TOOL_NAME, CLICK_ON_TOOL_NAME, CLOSE_APP_TOOL_NAME, DESCRIBE_SCREEN_TOOL_NAME, DISCORD_MESSAGE_TOOL_NAME, DOODLE_TOOL_NAME, MEDIA_CONTROL_TOOL_NAME, OPEN_APP_TOOL_NAME, OPEN_WEBSITE_TOOL_NAME, PLAY_YOUTUBE_TOOL_NAME, PRESS_KEYS_TOOL_NAME, READ_APP_TOOL_NAME, SCROLL_TOOL_NAME, TYPE_TEXT_TOOL_NAME, WANDER_MODE_TOOL_NAME } from './pc-actions'
import { MESSAGE_PHONE_TOOL_NAME } from './phone-message'
import { CANCEL_REMINDER_TOOL_NAME, LIST_REMINDERS_TOOL_NAME, SET_REMINDER_TOOL_NAME } from './reminders'
import { CREATE_ROUTINE_TOOL_NAME, DELETE_ROUTINE_TOOL_NAME, LIST_ROUTINES_TOOL_NAME, PAUSE_ROUTINE_TOOL_NAME } from './routines'
import { STICKY_NOTE_TOOL_NAME } from './sticky-notes'
import { LIST_WATCHES_TOOL_NAME, STOP_WATCHING_TOOL_NAME, WATCH_FOR_TOOL_NAME } from './watch'
import { WEB_SEARCH_TOOL_NAME, WIKIPEDIA_TOOL_NAME } from './web-knowledge'

/**
 * FAIRY: the toolbox. Every tool description goes into every model request, and 40 tools cost thousands of tokens
 * on each message. So she carries only `open_toolbox`, and the groups she opens join her tools from the next step of
 * the same message. They close when the message ends.
 */

export const TOOLBOX_TOOL_NAME = 'open_toolbox'

export const TOOL_GROUPS = {
  pc: {
    about: 'open and close apps and websites, play YouTube, media keys, type, press keys, send a Discord direct message for the owner, wander mode',
    tools: [OPEN_APP_TOOL_NAME, CLOSE_APP_TOOL_NAME, OPEN_WEBSITE_TOOL_NAME, PLAY_YOUTUBE_TOOL_NAME, MEDIA_CONTROL_TOOL_NAME, TYPE_TEXT_TOOL_NAME, PRESS_KEYS_TOOL_NAME, DISCORD_MESSAGE_TOOL_NAME, WANDER_MODE_TOOL_NAME],
  },
  screen: {
    about: 'read and click buttons in apps, click what you see, look at the screen, scroll, circle things and draw doodles on the screen',
    tools: [READ_APP_TOOL_NAME, CLICK_ELEMENT_TOOL_NAME, CLICK_ON_TOOL_NAME, DESCRIBE_SCREEN_TOOL_NAME, SCROLL_TOOL_NAME, CIRCLE_ON_SCREEN_TOOL_NAME, DOODLE_TOOL_NAME],
  },
  browser: {
    about: 'your own browser window: open pages, read them, click, type, go back',
    tools: [BROWSER_OPEN_TOOL_NAME, BROWSER_READ_TOOL_NAME, BROWSER_CLICK_TOOL_NAME, BROWSER_TYPE_TOOL_NAME, BROWSER_BACK_TOOL_NAME, BROWSER_SCROLL_TOOL_NAME, BROWSER_CLOSE_TOOL_NAME],
  },
  files: {
    about: 'find, list, open, move, and trash the owner\'s files',
    tools: [FIND_FILES_TOOL_NAME, LIST_FOLDER_TOOL_NAME, OPEN_FILE_TOOL_NAME, MOVE_FILES_TOOL_NAME, TRASH_FILES_TOOL_NAME],
  },
  plans: {
    about: 'timers, reminders, routines that run at set times, watching the screen to tell the owner when something happens, sticky notes on the screen, and messages to the owner\'s phone',
    tools: [SET_REMINDER_TOOL_NAME, LIST_REMINDERS_TOOL_NAME, CANCEL_REMINDER_TOOL_NAME, CREATE_ROUTINE_TOOL_NAME, LIST_ROUTINES_TOOL_NAME, DELETE_ROUTINE_TOOL_NAME, PAUSE_ROUTINE_TOOL_NAME, WATCH_FOR_TOOL_NAME, LIST_WATCHES_TOOL_NAME, STOP_WATCHING_TOOL_NAME, STICKY_NOTE_TOOL_NAME, MESSAGE_PHONE_TOOL_NAME],
  },
  web: {
    about: 'search the web, Wikipedia, the weather, League of Legends player and live game facts',
    tools: [WEB_SEARCH_TOOL_NAME, WIKIPEDIA_TOOL_NAME, 'get_weather', LEAGUE_LOOKUP_TOOL_NAME, LEAGUE_LIVE_GAME_TOOL_NAME],
  },
  stage: {
    about: 'widgets on the stage, the image journal, mini games with the owner, mischief mode (pranks), game buddy mode (reacting to the owner\'s League matches), smart spot (staying off game menus), and switching between your Live2D model and your sprite avatar',
    tools: ['stage_widgets', 'image_journal', PLAY_GAME_TOOL_NAME, MISCHIEF_MODE_TOOL_NAME, GAME_BUDDY_TOOL_NAME, SMART_SPOT_TOOL_NAME, AVATAR_STYLE_TOOL_NAME],
  },
  // AIRI's own tools that she rarely needs. Their descriptions are long, so they wait in a group too.
  extras: {
    about: 'your wake words, recipes (step lists to reuse or propose), drawing cards, searching icons, and commands for connected modules such as game agents',
    tools: ['configure_wake_words', 'builtIn_useRecipe', 'builtIn_proposeRecipe', 'builtIn_drawCard', 'builtIn_searchIcons', 'builtIn_emitSparkCommand'],
  },
} as const

/** AIRI's tools that she never gets, such as its developer test tool. */
const NEVER_OFFERED = new Set(['builtIn_debugRandomNumber'])

export type ToolGroup = keyof typeof TOOL_GROUPS
const GROUP_NAMES = Object.keys(TOOL_GROUPS) as ToolGroup[]
const GROUP_OF = new Map<string, ToolGroup>(GROUP_NAMES.flatMap(group => TOOL_GROUPS[group].tools.map(name => [name, group] as const)))

/** The groups that she opened in the running message. */
const opened = new Set<ToolGroup>()

export function openGroups(groups: readonly ToolGroup[]) {
  for (const group of groups)
    opened.add(group)
}

/** Closes all groups. The main window calls this when a message ends. */
export function closeToolbox() {
  opened.clear()
}

/**
 * Opens the group of a tool that she called while the group was closed, and returns the note that she gets in place of
 * a result. She can know a tool from earlier messages and call it without the toolbox. Returns nothing for a tool
 * outside the groups.
 *
 * @example
 * openGroupFor('web_search') // => 'web_search did not run because its group "web" was closed. ...'
 */
export function openGroupFor(toolName: string): string | undefined {
  const group = GROUP_OF.get(toolName)
  if (!group)
    return undefined
  opened.add(group)
  return `${toolName} did not run because its group "${group}" was closed. The group is open now, so call ${toolName} again.`
}

/**
 * Keeps the toolbox, the tools of the opened groups, and every tool outside the groups, such as plugin tools.
 *
 * @example
 * toolsForStep([openToolbox, openApp, webSearch], new Set(['web'])) // => [openToolbox, webSearch]
 */
export function toolsForStep<T extends { function: { name: string } }>(tools: readonly T[], groups: ReadonlySet<ToolGroup> = opened): T[] {
  return tools.filter((candidate) => {
    if (NEVER_OFFERED.has(candidate.function.name))
      return false
    const group = GROUP_OF.get(candidate.function.name)
    return !group || groups.has(group)
  })
}

const tools: Promise<Tool>[] = [
  tool({
    name: TOOLBOX_TOOL_NAME,
    description: [
      'Open groups of your tools before you use them. Their tools are ready in your next step of this same message, so open a group and then call its tools.',
      'Open every group the task needs at once. The groups close when the message ends, so open a group again in each message, also for a tool you used before.',
      'You cannot see the tools of a closed group. So never tell the owner that you cannot do something, or that you have no tool for it, before you checked these groups.',
      `Groups: ${GROUP_NAMES.map(group => `${group} (${TOOL_GROUPS[group].about})`).join('; ')}.`,
    ].join(' '),
    execute: async (input: { groups: ToolGroup[] }) => {
      openGroups(input.groups)
      const names = input.groups.flatMap(group => TOOL_GROUPS[group].tools)
      return `Opened ${input.groups.join(', ')}. Ready now: ${names.join(', ')}.`
    },
    parameters: z.object({ groups: z.array(z.enum(GROUP_NAMES as [ToolGroup, ...ToolGroup[]])).min(1) }),
  }),
]

export const toolboxTools = async () => Promise.all(tools)
