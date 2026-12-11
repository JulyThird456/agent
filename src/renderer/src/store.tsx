import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useReducer,
  useRef,
  type Dispatch,
  type ReactNode
} from 'react'
import type {
  AgentEvent,
  AppConfigView,
  ReplayBlock,
  ReplayMessage,
  RunStatus,
  SessionData,
  SessionMeta,
  UiBlock,
  UiItem,
  UiToolBlock
} from '../../shared/types'

export interface PermissionRequest {
  id: string
  toolName: string
  input: unknown
}

export interface AppState {
  config: AppConfigView | null
  sessions: SessionMeta[]
  sessionId: string
  items: UiItem[]
  run: RunStatus
  permissions: PermissionRequest[]
  settingsOpen: boolean
  settingsProviderId: string | null
  lockedTitle: string | null
  resendReq: { id: string; text: string } | null
}

type Action =
  | { type: 'config'; cfg: AppConfigView }
  | { type: 'sessions'; metas: SessionMeta[] }
  | { type: 'session-new'; id: string }
  | { type: 'session-switched'; id: string }
  | { type: 'session-loaded'; data: SessionData | null; id: string }
  | { type: 'user'; text: string }
  | { type: 'event'; e: AgentEvent }
  | { type: 'start' }
  | { type: 'abort' }
  | { type: 'permission-resolved'; id: string }
  | { type: 'settings'; open: boolean; providerId?: string }
  | { type: 'title-locked'; title: string }
  | { type: 'resend'; id: string; text: string }
  | { type: 'resend-clear' }
  | { type: 'truncate'; items: UiItem[] }

let nextId = 1
const newId = (): string => `item-${Date.now()}-${nextId++}`

function cloneLastAssistant(items: UiItem[], mutate: (item: UiItem) => void): UiItem[] {
  const copy = [...items]
  const last = copy[copy.length - 1]
  if (last?.kind === 'assistant') {
    const cloned: UiItem = { ...last, blocks: last.blocks ? [...last.blocks] : undefined }
    mutate(cloned)
    copy[copy.length - 1] = cloned
  }
  return copy
}

function openBlock(state: AppState, block: UiBlock): AppState {
  const items = [...state.items]
  const last = items[items.length - 1]
  if (last?.kind === 'assistant' && last.streaming) {
    const cloned: UiItem = { ...last, blocks: [...(last.blocks ?? []), block] }
    items[items.length - 1] = cloned
  } else {
    items.push({ id: newId(), kind: 'assistant', blocks: [block], streaming: true })
  }
  return { ...state, items }
}

function applyEvent(state: AppState, e: AgentEvent): AppState {
  switch (e.type) {
    case 'system':
      return { ...state, items: [...state.items, { id: newId(), kind: 'system', text: e.text }] }
    case 'stream-text-start':
      return openBlock(state, { kind: 'text', text: '' })
    case 'stream-text-delta': {
      let changed = false
      const items = cloneLastAssistant(state.items, (item) => {
        const blocks = item.blocks ?? []
        const blk = blocks[blocks.length - 1]
        if (blk?.kind === 'text') {
          blocks[blocks.length - 1] = { ...blk, text: blk.text + e.text }
          item.blocks = blocks
          changed = true
        }
      })
      return changed ? { ...state, items } : state
    }
    case 'stream-tool-start': {
      const block: UiToolBlock = {
        kind: 'tool',
        id: e.id,
        name: e.name,
        input: undefined,
        rawInput: '',
        status: 'running'
      }
      return openBlock(state, block)
    }
    case 'stream-tool-delta': {
      let changed = false
      const items = cloneLastAssistant(state.items, (item) => {
        const blocks = item.blocks ?? []
        for (let i = blocks.length - 1; i >= 0; i--) {
          const b = blocks[i]
          if (b?.kind === 'tool' && b.status === 'running' && b.result === undefined) {
            blocks[i] = { ...b, rawInput: (b.rawInput ?? '') + e.partialJson }
            item.blocks = blocks
            changed = true
            break
          }
        }
      })
      return changed ? { ...state, items } : state
    }
    case 'assistant': {
      const last = state.items[state.items.length - 1]
      if (last?.kind === 'assistant' && last.streaming) {
        const items = cloneLastAssistant(state.items, (item) => {
          item.streaming = false
          const blocks = item.blocks ?? []
          for (const b of e.blocks) {
            if (b.kind === 'tool' && !blocks.some((x) => x.kind === 'tool' && x.id === b.id)) {
              blocks.push({ kind: 'tool', id: b.id, name: b.name, input: b.input, status: 'running' })
            }
          }
          item.blocks = blocks
        })
        return { ...state, items }
      }
      const blocks: UiBlock[] = e.blocks.map((b) =>
        b.kind === 'text' ? b : { kind: 'tool', id: b.id, name: b.name, input: b.input, status: 'running' }
      )
      return { ...state, items: [...state.items, { id: newId(), kind: 'assistant', blocks }] }
    }
    case 'tool-result': {
      const items = state.items.map((it) => {
        if (it.kind !== 'assistant' || !it.blocks) return it
        let hit = false
        const blocks = it.blocks.map((b) => {
          if (b.kind === 'tool' && b.id === e.result.toolUseId) {
            hit = true
            return {
              ...b,
              status: e.result.isError ? ('error' as const) : ('done' as const),
              result: e.result.content
            }
          }
          return b
        })
        return hit ? { ...it, blocks } : it
      })
      return { ...state, items }
    }
    case 'permission-request':
      return {
        ...state,
        permissions: [...state.permissions, { id: e.id, toolName: e.toolName, input: e.input }]
      }
    case 'done': {
      const items = state.items.map((it) =>
        it.kind === 'assistant' && it.streaming ? { ...it, streaming: false } : it
      )
      return {
        ...state,
        items,
        run: { running: false, ok: e.ok, doneText: e.text, costUsd: e.costUsd, durationMs: e.durationMs }
      }
    }
    case 'error':
      return { ...state, items: [...state.items, { id: newId(), kind: 'error', text: e.message }] }
    default:
      return state
  }
}

function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'config':
      return { ...state, config: action.cfg }
    case 'sessions':
      return { ...state, sessions: action.metas }
    case 'session-new':
      return {
        ...state,
        sessionId: action.id,
        items: [],
        run: { running: false },
        permissions: [],
        lockedTitle: null,
        resendReq: null,
        sessions: [{ id: action.id, title: '新会话', updatedAt: Date.now() }, ...state.sessions]
      }
    case 'session-switched':
      return { ...state, sessionId: action.id, permissions: [], resendReq: null }
    case 'session-loaded': {
      if (!action.data) {
        return {
          ...state,
          sessionId: action.id,
          items: [],
          run: { running: false },
          permissions: [],
          lockedTitle: null,
          resendReq: null
        }
      }
      return {
        ...state,
        sessionId: action.id,
        items: action.data.items ?? [],
        run: action.data.run?.running ? { running: false } : (action.data.run ?? { running: false }),
        permissions: [],
        lockedTitle: action.data.titleLocked ? action.data.title : null,
        resendReq: null
      }
    }
    case 'user':
      return { ...state, items: [...state.items, { id: newId(), kind: 'user', text: action.text }] }
    case 'event':
      return applyEvent(state, action.e)
    case 'start':
      return { ...state, run: { running: true } }
    case 'abort':
      return { ...state, run: { ...state.run, running: false } }
    case 'permission-resolved':
      return { ...state, permissions: state.permissions.filter((p) => p.id !== action.id) }
    case 'settings':
      return {
        ...state,
        settingsOpen: action.open,
        settingsProviderId: action.open ? (action.providerId ?? null) : null
      }
    case 'title-locked':
      return { ...state, lockedTitle: action.title }
    case 'resend':
      return { ...state, resendReq: { id: action.id, text: action.text } }
    case 'resend-clear':
      return { ...state, resendReq: null }
    case 'truncate':
      return { ...state, items: action.items }
    default:
      return state
  }
}

const initialState: AppState = {
  config: null,
  sessions: [],
  sessionId: '',
  items: [],
  run: { running: false },
  permissions: [],
  settingsOpen: false,
  settingsProviderId: null,
  lockedTitle: null,
  resendReq: null
}

const StateCtx = createContext<AppState>(initialState)
const DispatchCtx = createContext<Dispatch<Action>>(() => undefined)

export function sessionToMarkdown(items: UiItem[]): string {
  const pretty = (v: unknown): string => {
    try {
      return typeof v === 'string' ? v : JSON.stringify(v, null, 2)
    } catch {
      return String(v)
    }
  }
  const lines: string[] = []
  for (const it of items) {
    if (it.kind === 'user' && it.text) {
      lines.push(`## 用户\n\n${it.text}\n`)
    } else if (it.kind === 'assistant' && it.blocks) {
      for (const b of it.blocks) {
        if (b.kind === 'text') {
          lines.push(`${b.text}\n`)
        } else {
          lines.push(`<details><summary>工具:${b.name}${b.status === 'error' ? '(失败)' : ''}</summary>\n`)
          lines.push(`\n输入:\n\n\`\`\`json\n${pretty(b.rawInput ?? b.input)}\n\`\`\`\n`)
          if (b.result) lines.push(`\n输出:\n\n\`\`\`\n${b.result}\n\`\`\`\n`)
          lines.push(`\n</details>\n`)
        }
      }
    } else if (it.kind === 'error') {
      lines.push(`> 出错:${it.text}\n`)
    } else if (it.kind === 'system') {
      lines.push(`> ${it.text}\n`)
    }
  }
  return lines.join('\n')
}

export function buildHistory(items: UiItem[], maxItems = 60): ReplayMessage[] {
  const tail = items.slice(-maxItems)
  const last = tail[tail.length - 1]
  const effective =
    last?.kind === 'assistant' && (last.blocks ?? []).some((b) => b.kind === 'tool' && b.result === undefined)
      ? tail.slice(0, -1)
      : tail
  const out: ReplayMessage[] = []
  for (const it of effective) {
    if (it.kind === 'user' && it.text) {
      out.push({ role: 'user', content: [{ type: 'text', text: it.text }] })
    } else if (it.kind === 'assistant' && it.blocks && it.blocks.length > 0) {
      const content: ReplayBlock[] = []
      for (const b of it.blocks) {
        if (b.kind === 'text') {
          if (b.text) content.push({ type: 'text', text: b.text })
        } else {
          let input: unknown = b.input
          if (b.rawInput) {
            try {
              input = JSON.parse(b.rawInput)
            } catch {
              input = {}
            }
          }
          content.push({ type: 'tool_use', id: b.id, name: b.name, input })
          if (b.result !== undefined) {
            content.push({
              type: 'tool_result',
              toolUseId: b.id,
              content: b.result.length > 4000 ? b.result.slice(0, 4000) + '\n…(已截断)' : b.result,
              isError: b.status === 'error'
            })
          }
        }
      }
      if (content.length > 0) out.push({ role: 'assistant', content })
    }
  }
  return out
}

export interface SessionActions {
  newSession: () => void
  switchSession: (id: string) => Promise<void>
  deleteSession: (id: string) => Promise<void>
}

const ActionsCtx = createContext<SessionActions>({
  newSession: () => undefined,
  switchSession: async () => undefined,
  deleteSession: async () => undefined
})

export function AppProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [state, dispatch] = useReducer(reducer, initialState)
  const stateRef = useRef(state)
  stateRef.current = state
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    window.api
      .getConfig()
      .then((cfg) => dispatch({ type: 'config', cfg }))
      .catch((err) => dispatch({ type: 'event', e: { type: 'error', sessionId: '', message: String(err) } }))
    const off = window.api.onAgentEvent((e) => dispatch({ type: 'event', e }))
    return off
  }, [])

  useEffect(() => {
    if (!state.config) return
    document.documentElement.dataset.theme = state.config.theme
    document.documentElement.dataset.accent = state.config.accent
  }, [state.config?.theme, state.config?.accent])

  useEffect(() => {
    let cancelled = false
    window.api
      .listSessions()
      .then(async (metas) => {
        if (cancelled) return
        dispatch({ type: 'sessions', metas })
        const latest = metas[0]
        if (latest) {
          const data = await window.api.loadSession(latest.id)
          if (!cancelled) dispatch({ type: 'session-loaded', data, id: latest.id })
        } else {
          dispatch({ type: 'session-new', id: crypto.randomUUID() })
        }
      })
      .catch(() => {
        if (!cancelled) dispatch({ type: 'session-new', id: crypto.randomUUID() })
      })
    return () => {
      cancelled = true
    }
  }, [])

  const persist = useCallback(() => {
    const s = stateRef.current
    if (!s.sessionId) return
    const derived =
      s.items.find((i) => i.kind === 'user')?.text?.slice(0, 24) ??
      s.sessions.find((m) => m.id === s.sessionId)?.title ??
      '新会话'
    const title = s.lockedTitle ?? derived
    const data: SessionData = {
      id: s.sessionId,
      title,
      titleLocked: !!s.lockedTitle,
      items: s.items,
      run: s.run,
      createdAt: 0,
      updatedAt: Date.now()
    }
    void window.api.saveSession(data)
  }, [])

  useEffect(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(persist, 400)
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current)
    }
  }, [state.sessionId, state.items, state.run, state.lockedTitle, persist])

  useEffect(() => {
    const flush = (): void => {
      if (saveTimer.current) clearTimeout(saveTimer.current)
      persist()
    }
    window.addEventListener('beforeunload', flush)
    return () => window.removeEventListener('beforeunload', flush)
  }, [persist])

  useEffect(() => {
    const s = stateRef.current
    if (!s.sessionId) return
    const title =
      s.lockedTitle ??
      s.items.find((i) => i.kind === 'user')?.text?.slice(0, 24) ??
      s.sessions.find((m) => m.id === s.sessionId)?.title ??
      '新会话'
    if (s.sessions.some((m) => m.id === s.sessionId && m.title !== title)) {
      const metas = s.sessions
        .map((m) => (m.id === s.sessionId ? { ...m, title, updatedAt: Date.now() } : m))
        .sort((a, b) => b.updatedAt - a.updatedAt)
      dispatch({ type: 'sessions', metas })
    }
  }, [state.items, state.lockedTitle])

  const newSession = useCallback(() => {
    if (stateRef.current.run.running) return
    dispatch({ type: 'session-new', id: crypto.randomUUID() })
  }, [])

  const switchSession = useCallback(async (id: string) => {
    if (stateRef.current.run.running || id === stateRef.current.sessionId) return
    persist()
    dispatch({ type: 'session-switched', id })
    const data = await window.api.loadSession(id)
    dispatch({ type: 'session-loaded', data, id })
  }, [persist])

  const deleteSession = useCallback(
    async (id: string) => {
      if (stateRef.current.run.running) return
      const metas = await window.api.deleteSession(id)
      dispatch({ type: 'sessions', metas })
      if (stateRef.current.sessionId === id) {
        const next = metas[0]
        if (next) {
          const data = await window.api.loadSession(next.id)
          dispatch({ type: 'session-loaded', data, id: next.id })
        } else {
          dispatch({ type: 'session-new', id: crypto.randomUUID() })
        }
      }
    },
    []
  )

  const actions: SessionActions = { newSession, switchSession, deleteSession }

  const actionsRef = useRef(actions)
  actionsRef.current = actions

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return
      const k = e.key.toLowerCase()
      if (k === 'n') {
        e.preventDefault()
        actionsRef.current.newSession()
      } else if (k === 'e') {
        e.preventDefault()
        const s = stateRef.current
        if (s.items.length === 0) return
        const title = s.sessions.find((m) => m.id === s.sessionId)?.title ?? '会话'
        void window.api.saveTextFile(`${title}.md`, sessionToMarkdown(s.items))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <StateCtx.Provider value={state}>
      <DispatchCtx.Provider value={dispatch}>
        <ActionsCtx.Provider value={actions}>{children}</ActionsCtx.Provider>
      </DispatchCtx.Provider>
    </StateCtx.Provider>
  )
}

export function useAppState(): AppState {
  return useContext(StateCtx)
}

export function useAppDispatch(): Dispatch<Action> {
  return useContext(DispatchCtx)
}

export function useSessionActions(): SessionActions {
  return useContext(ActionsCtx)
}
