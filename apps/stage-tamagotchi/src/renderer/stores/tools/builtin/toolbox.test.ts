import { describe, expect, it } from 'vitest'

import { closeToolbox, openGroupFor, TOOL_GROUPS, TOOLBOX_TOOL_NAME, toolsForStep } from './toolbox'

const named = (name: string) => ({ function: { name } })

describe('toolsForStep', () => {
  const all = [named(TOOLBOX_TOOL_NAME), named('open_app'), named('web_search'), named('some_plugin_tool')]

  it('keeps only the toolbox and tools outside the groups while the toolbox is closed', () => {
    expect(toolsForStep(all, new Set()).map(tool => tool.function.name)).toEqual([TOOLBOX_TOOL_NAME, 'some_plugin_tool'])
  })

  it('adds the tools of an opened group', () => {
    expect(toolsForStep(all, new Set(['web'])).map(tool => tool.function.name)).toEqual([TOOLBOX_TOOL_NAME, 'web_search', 'some_plugin_tool'])
  })

  it('keeps AIRI\'s rare tools in the extras group and never offers the debug tool', () => {
    const airi = [named(TOOLBOX_TOOL_NAME), named('builtIn_writeMemory'), named('builtIn_emitSparkCommand'), named('builtIn_debugRandomNumber')]
    expect(toolsForStep(airi, new Set()).map(tool => tool.function.name)).toEqual([TOOLBOX_TOOL_NAME, 'builtIn_writeMemory'])
    expect(toolsForStep(airi, new Set(['extras'])).map(tool => tool.function.name)).toEqual([TOOLBOX_TOOL_NAME, 'builtIn_writeMemory', 'builtIn_emitSparkCommand'])
  })
})

describe('tool groups', () => {
  it('put each tool in one group only', () => {
    const names = Object.values(TOOL_GROUPS).flatMap(group => [...group.tools])
    expect(new Set(names).size).toBe(names.length)
  })
})

describe('openGroupFor', () => {
  const all = [named(TOOLBOX_TOOL_NAME), named('web_search'), named('some_plugin_tool')]

  it('opens the group of a tool that she called while it was closed, and tells her to call again', () => {
    closeToolbox()
    expect(openGroupFor('web_search')).toBe('web_search did not run because its group "web" was closed. The group is open now, so call web_search again.')
    expect(toolsForStep(all).map(tool => tool.function.name)).toContain('web_search')
    closeToolbox()
  })

  it('leaves a tool outside the groups alone', () => {
    expect(openGroupFor('some_plugin_tool')).toBeUndefined()
  })
})
