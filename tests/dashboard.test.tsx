import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'dashboard',
  component: 'Pane',
  requestId: 'dashboard',
  props: {
    title: 'Dashboard',
    isFocused: false,
    bodyColumns: 48,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

test('agents, the counter and task progress show on every surface', async ($, on) => {
  on('command.register', () => ({ value: { command: 'dashboard' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.now', () => ({ value: 1000 }))
  on('clock.every', () => ({ value: undefined }))
  on('agent.list', () => ({
    value: [
      {
        id: 'a1',
        description: 'Audit the API',
        type: 'Explore',
        status: 'running',
        kind: 'local_agent',
        taskStatus: 'running',
        label: 'Audit the API',
        startTime: 2000,
        cwd: '/',
        tokenCount: 0,
        tokenSamples: [],
        hasRow: true,
      },
      {
        id: 'a2',
        description: 'Write docs',
        type: 'general-purpose',
        status: 'completed',
        kind: 'local_agent',
        taskStatus: 'completed',
        label: 'Wrote the docs',
        startTime: 1500,
        cwd: '/',
        tokenCount: 0,
        tokenSamples: [],
        hasRow: true,
      },
    ],
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', (_, e) =>
    e.tool === 'TaskCreate'
      ? { result: { task: { id: '1', subject: 'Build the panel' } } }
      : e.tool === 'TaskUpdate'
        ? { result: { success: true, taskId: '1', updatedFields: ['status'] } }
        : { result: {} },
  )

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Grep', pattern: 'route', agentId: 'a1' })
  await $.tool.call({ tool: 'TaskCreate', subject: 'Build the panel', description: 'x' })
  await $.tool.call({ tool: 'TaskUpdate', taskId: '1', status: 'in_progress', metadata: { progress: 40 } })

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^2$/ }))?.text).toBe('2')
    expect((await ui.find({ type: 'Text', text: /Audit the API/ }))?.text).toBe('Audit the API')
    expect((await ui.find({ type: 'Text', text: /Searching for/ }))?.text).toContain('route')
    expect((await ui.find({ type: 'Text', text: /Wrote the docs/ }))?.text).toBe('Wrote the docs')
    expect((await ui.find({ type: 'Text', text: /Done/ }))?.text).toContain('Done')
    expect((await ui.find({ type: 'Text', text: /^40%$/ }))?.text).toBe('40%')
    // The kit draws a Progress as Box and Text everywhere but mobile.
    if (surface === 'mobile') {
      expect((await ui.find({ type: 'Progress' }))?.props).toMatchObject({ value: 0.4, valueText: '40%' })
    } else {
      expect(await ui.find({ text: /Build the panel/ })).toBeDefined()
    }
    await ui.unmount()
  }
})

test('an empty dashboard says so', async ($, on) => {
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /No tasks yet/ }))?.text).toContain('No tasks yet')
  await ui.unmount()
})
