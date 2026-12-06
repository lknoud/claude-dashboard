import { atom, read, update } from 'claude-code'
import type { AgentInfo, EngineInterface, Register } from 'claude-code'

import type { AgentBadge, AgentRow, TaskRow } from '../types'

const PANE = 'dashboard'
const TITLE = 'Dashboard'
const POLL_MS = 2000
const MAX_DONE = 8

// Warm minimal palette.
const C = {
  cream: '#FBF6EE',
  card: '#FFFDF8',
  line: '#EADFCF',
  ink: '#3A2E2A',
  muted: '#8A7A70',
  coral: '#E8604C',
  red: '#C2412D',
  peach: '#F7DED0',
  stone: '#ECE5DA',
} as const

// Bump a tag when a row's fields change: it declines what an older version stored.
const agents = atom({ plugin: 'dashboard', key: 'agents' } as const, [], {
  shape: 'agents-1',
})
const tasks = atom({ plugin: 'dashboard', key: 'tasks' } as const, [], {
  shape: 'tasks-1',
})

type Loose = Record<string, unknown>

const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? v : undefined

const clip = (s: string, n: number) => {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > n ? `${one.slice(0, n - 1)}…` : one
}

const base = (p: string) => p.split('/').filter(Boolean).pop() ?? p

/** A short, human line for what a tool call is doing. */
function describe(tool: string, a: Loose): string {
  const cmd = str(a.command)
  const file = str(a.file_path) ?? str(a.path) ?? str(a.notebook_path)
  switch (tool) {
    case 'Bash':
      return `Running ${clip(str(a.description) ?? cmd ?? 'a command', 60)}`
    case 'Read':
      return `Reading ${file ? base(file) : 'a file'}`
    case 'Edit':
    case 'Write':
    case 'NotebookEdit':
      return `Editing ${file ? base(file) : 'a file'}`
    case 'Grep':
      return `Searching for “${clip(str(a.pattern) ?? '', 40)}”`
    case 'Glob':
      return `Finding files ${clip(str(a.pattern) ?? '', 40)}`
    case 'WebFetch':
      return `Reading ${clip(str(a.url) ?? 'a web page', 50)}`
    case 'WebSearch':
      return `Searching the web for “${clip(str(a.query) ?? '', 40)}”`
    case 'Agent':
    case 'Task':
      return `Starting agent: ${clip(str(a.description) ?? 'subtask', 50)}`
    case 'TaskCreate':
    case 'TaskUpdate':
    case 'TodoWrite':
      return 'Updating the task list'
    default:
      return `Using ${tool.replace(/^mcp__[^_]+__/, '')}`
  }
}

// Module memory: what each loop did last, and whether the main loop is busy.
// A reload starts these over; the atoms keep what the pane shows.
const lastTool: Record<string, string> = {}
let mainBusy = false
let lastWritten = ''
let mainStartedAt = Date.now()

function badgeOf(info: AgentInfo): AgentBadge {
  switch (info.status) {
    case 'pending':
    case 'running':
      return 'Running'
    case 'waiting':
    case 'idle':
      return 'Waiting'
    default:
      return 'Done'
  }
}

async function refresh($: EngineInterface) {
  let list: readonly AgentInfo[] = []
  try {
    list = await $.agent.list()
  } catch {
    // No agent registry on this host: show the main session alone.
  }

  const main: AgentRow = {
    id: 'main',
    name: 'Main session',
    activity: mainBusy ? (lastTool.main ?? 'Thinking…') : 'Waiting for you',
    badge: mainBusy ? 'Running' : 'Waiting',
    startedAt: mainStartedAt,
  }

  const subs: AgentRow[] = list.map(info => {
    const badge = badgeOf(info)
    const label = str(info.label) ?? info.description
    const activity =
      badge === 'Running' ? (lastTool[info.id] ?? label) : badge === 'Done' ? label : label
    return {
      id: info.id,
      name: str(info.name) ?? str(info.description) ?? info.type,
      activity: clip(activity, 140),
      badge,
      startedAt: info.startTime,
    }
  })

  const rank = { Running: 0, Waiting: 1, Done: 2 } as const
  const live = subs.filter(r => r.badge !== 'Done')
  const done = subs.filter(r => r.badge === 'Done')
  const rows = [
    main,
    ...live.sort((x, y) => rank[x.badge] - rank[y.badge] || y.startedAt - x.startedAt),
    ...done.sort((x, y) => y.startedAt - x.startedAt).slice(0, MAX_DONE),
  ]

  const key = JSON.stringify(rows)
  if (key === lastWritten) return
  lastWritten = key
  await update($, agents, () => rows)
}

const asStatus = (v: unknown): TaskRow['status'] | undefined =>
  v === 'pending' || v === 'in_progress' || v === 'completed' ? v : undefined

const asProgress = (meta: unknown): number | undefined => {
  if (!meta || typeof meta !== 'object') return undefined
  const p = (meta as Loose).progress
  const n = typeof p === 'string' ? Number.parseFloat(p) : p
  if (typeof n !== 'number' || !Number.isFinite(n)) return undefined
  return Math.max(0, Math.min(100, n <= 1 && n > 0 ? n * 100 : n))
}

async function onTaskTool($: EngineInterface, tool: string, a: Loose, result: Loose) {
  if (tool === 'TaskCreate') {
    const t = (result.task ?? {}) as Loose
    const id = str(t.id)
    if (!id) return
    const row: TaskRow = {
      id,
      subject: str(t.subject) ?? str(a.subject) ?? 'Task',
      status: 'pending',
      activeForm: str(a.activeForm),
      progress: asProgress(a.metadata),
    }
    await update($, tasks, list => [...list.filter(x => x.id !== id), row])
    return
  }

  if (tool === 'TaskUpdate') {
    const id = str(a.taskId) ?? str(result.taskId)
    if (!id || result.success === false) return
    if (a.status === 'deleted') {
      await update($, tasks, list => list.filter(x => x.id !== id))
      return
    }
    await update($, tasks, list => {
      const at = list.find(x => x.id === id)
      const was: TaskRow = at ?? { id, subject: str(a.subject) ?? `Task ${id}`, status: 'pending' }
      const next: TaskRow = {
        ...was,
        subject: str(a.subject) ?? was.subject,
        status: asStatus(a.status) ?? was.status,
        activeForm: str(a.activeForm) ?? was.activeForm,
        progress: asProgress(a.metadata) ?? was.progress,
      }
      return at ? list.map(x => (x.id === id ? next : x)) : [...list, next]
    })
    return
  }

  if (tool === 'TaskList') {
    const got = Array.isArray(result.tasks) ? (result.tasks as Loose[]) : undefined
    if (!got) return
    await update($, tasks, list =>
      got.flatMap(t => {
        const id = str(t.id)
        if (!id) return []
        const old = list.find(x => x.id === id)
        return [
          {
            id,
            subject: str(t.subject) ?? old?.subject ?? `Task ${id}`,
            status: asStatus(t.status) ?? old?.status ?? 'pending',
            activeForm: old?.activeForm,
            progress: old?.progress,
          },
        ]
      }),
    )
    return
  }

  if (tool === 'TodoWrite') {
    const todos = Array.isArray(a.todos) ? (a.todos as Loose[]) : []
    await update($, tasks, list => [
      ...list.filter(x => !x.id.startsWith('todo-')),
      ...todos.map((t, i) => ({
        id: `todo-${i}`,
        subject: str(t.content) ?? `Todo ${i + 1}`,
        status: asStatus(t.status) ?? 'pending',
        activeForm: str(t.activeForm),
      })),
    ])
  }
}

async function openPane($: EngineInterface) {
  return $.ui.open({ id: PANE, title: TITLE })
}

async function isShown($: EngineInterface) {
  const panes = await $.ui.panes()
  return panes.some(p => p.id === PANE && p.isShown)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    mainStartedAt = await $.clock.now()
    await $.command.register({
      name: 'dashboard',
      description: 'Open, close or toggle the live Dashboard pane (open | close | toggle)',
    })
    void openPane($)
    await refresh($)
    $.clock.every(POLL_MS, () => void refresh($))
    return started
  })

  on('command.run', { command: 'dashboard' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    const wantOpen =
      arg === 'open' || arg === 'show' ? true : arg === 'close' || arg === 'hide' ? false : !(await isShown($))
    if (wantOpen) {
      await openPane($)
      await refresh($)
      return { text: 'Dashboard opened. Run /dashboard again (or /dashboard close) to close it.' }
    }
    await $.ui.close({ id: PANE })
    return { text: 'Dashboard closed. Run /dashboard to bring it back.' }
  })

  on('turn.start', async ($, e, next) => {
    const r = await next(e)
    if (!e.agentId) {
      mainBusy = true
      delete lastTool.main
    }
    await refresh($)
    return r
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (!e.agentId) {
      mainBusy = false
      delete lastTool.main
    } else {
      delete lastTool[e.agentId]
    }
    await refresh($)
    return r
  })

  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    void refresh($)
    return r
  })

  on('agent.report', async ($, e, next) => {
    const r = await next(e)
    void refresh($)
    return r
  })

  on('tool.call', async ($, e, next) => {
    const a = e as unknown as Loose
    lastTool[e.agentId ?? 'main'] = describe(e.tool, a)
    void refresh($)

    const ran = await next(e)

    if (
      (e.tool === 'TaskCreate' || e.tool === 'TaskUpdate' || e.tool === 'TaskList' || e.tool === 'TodoWrite') &&
      !ran.deny
    ) {
      const result = ((ran as Loose).result ?? {}) as Loose
      try {
        await onTaskTool($, e.tool, a, typeof result === 'object' ? result : {})
      } catch {
        // A result shape this build does not know: leave the list as it was.
      }
    }
    return ran
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const table = $.ui.resolve(e)
    const { Box, Text, Progress } = table
    const Svg = 'Svg' in table ? table.Svg : undefined
    const rows = await read($, agents)
    const list = await read($, tasks)
    const width = Math.max(24, e.props.bodyColumns)
    const isTerminal = e.surface === 'terminal'

    const active = rows.filter(r => r.badge !== 'Done').length
    const doneCount = list.filter(t => t.status === 'completed').length

    // The small minimized form on the desktop app: a glance.
    if (e.props.placement === 'widget') {
      return (
        <Box flexDirection="column" padding={1} backgroundColor={C.cream}>
          <Text color={C.coral} weight="bold" size="heading">
            {String(active)}
          </Text>
          <Text color={C.ink} size="caption">
            {active === 1 ? 'active agent' : 'active agents'} · {doneCount}/{list.length} tasks
          </Text>
        </Box>
      )
    }

    const title = Svg ? (
      <Svg
        alt={TITLE}
        height={40}
        source={`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="40" viewBox="0 0 320 40"><text x="0" y="30" font-family="Georgia, 'Iowan Old Style', 'Times New Roman', serif" font-size="28" fill="${C.ink}">Dashboard</text><circle cx="${12 + 28 * 5.1}" cy="27" r="3.5" fill="${C.coral}"/></svg>`}
      />
    ) : (
      <Text color={C.red} bold>
        {TITLE}
      </Text>
    )

    const badge = (b: AgentBadge) => {
      const look =
        b === 'Running'
          ? { bg: C.coral, fg: '#FFFFFF' }
          : b === 'Waiting'
            ? { bg: C.peach, fg: C.red }
            : { bg: C.stone, fg: C.muted }
      return (
        <Text backgroundColor={look.bg} color={look.fg} size="caption" weight="semibold">
          {` ${b} `}
        </Text>
      )
    }

    const section = (label: string, aside?: string) => (
      <Box flexDirection="row" justifyContent="space-between" marginTop={1}>
        <Text color={C.ink} size="heading" weight="semibold">
          {label}
        </Text>
        {aside ? (
          <Text color={C.muted} size="caption">
            {aside}
          </Text>
        ) : null}
      </Box>
    )

    const agentCards = rows.map(r => (
      <Box
        key={`agent-${r.id}`}
        flexDirection="column"
        borderStyle="round"
        borderColor={r.badge === 'Running' ? C.coral : C.line}
        backgroundColor={C.card}
        paddingX={1}
        marginTop={isTerminal ? 0 : 1}
      >
        <Box flexDirection="row" justifyContent="space-between" gap={1}>
          <Text color={C.ink} weight="semibold" wrap="truncate-end">
            {clip(r.name, Math.max(10, width - 14))}
          </Text>
          {badge(r.badge)}
        </Box>
        <Text color={C.muted} size="footnote" maxLines={2} wrap="truncate-end">
          {r.activity}
        </Text>
      </Box>
    ))

    const taskRows = list.map(t => {
      const value =
        t.status === 'completed' ? 100 : t.progress !== undefined ? t.progress : t.status === 'pending' ? 0 : undefined
      const text =
        t.status === 'completed'
          ? 'Done'
          : t.status === 'pending'
            ? 'Not started'
            : value !== undefined
              ? `${Math.round(value)}%`
              : 'In progress'
      return (
        <Box key={`task-${t.id}`} flexDirection="column" marginTop={isTerminal ? 0 : 1}>
          <Box flexDirection="row" justifyContent="space-between" gap={1}>
            <Text
              color={t.status === 'completed' ? C.muted : C.ink}
              strikethrough={t.status === 'completed'}
              wrap="truncate-end"
            >
              {clip(t.status === 'in_progress' && t.activeForm ? t.activeForm : t.subject, Math.max(10, width - 14))}
            </Text>
            <Text color={t.status === 'in_progress' ? C.coral : C.muted} size="caption">
              {text}
            </Text>
          </Box>
          <Progress
            label={t.subject}
            value={value}
            max={100}
            valueText={text}
            color={t.status === 'completed' ? C.muted : C.coral}
          />
        </Box>
      )
    })

    return (
      <Box flexDirection="column" backgroundColor={C.cream} paddingX={1} paddingY={isTerminal ? 0 : 1}>
        {title}

        <Box flexDirection="row" alignItems="flex-end" gap={1} marginTop={isTerminal ? 0 : 1}>
          <Text color={C.coral} size="title" weight="bold">
            {String(active)}
          </Text>
          <Text color={C.ink}>{active === 1 ? 'active agent' : 'active agents'}</Text>
        </Box>

        {section('Your agents', `${rows.length} total`)}
        {agentCards}

        {section('Tasks running', list.length ? `${doneCount} of ${list.length} done` : undefined)}
        {list.length === 0 ? (
          <Text color={C.muted} italic>
            No tasks yet. They appear here as soon as a task list is created.
          </Text>
        ) : (
          taskRows
        )}
      </Box>
    )
  })
}
