export type AgentBadge = 'Running' | 'Waiting' | 'Done'

export type AgentRow = {
  id: string
  name: string
  activity: string
  badge: AgentBadge
  startedAt: number
}

export type TaskRow = {
  id: string
  subject: string
  status: 'pending' | 'in_progress' | 'completed'
  activeForm?: string
  /** 0..100 when the task's metadata carries a `progress` figure. */
  progress?: number
}

declare module 'claude-code' {
  interface PluginState {
    dashboard: {
      agents: Shaped<AgentRow[]>
      tasks: Shaped<TaskRow[]>
    }
  }
}
