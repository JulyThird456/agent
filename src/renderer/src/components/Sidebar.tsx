import { useEffect, useRef, useState } from 'react'
import { sessionToMarkdown, useAppDispatch, useAppState, useSessionActions } from '../store'

function formatTime(ts: number): string {
  if (!ts) return ''
  const d = new Date(ts)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  const yesterday = new Date(now.getTime() - 86400000).toDateString() === d.toDateString()
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  if (sameDay) return hm
  if (yesterday) return `昨天 ${hm}`
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

export default function Sidebar(): React.JSX.Element {
  const state = useAppState()
  const dispatch = useAppDispatch()
  const actions = useSessionActions()
  const cfg = state.config
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (confirmTimer.current) clearTimeout(confirmTimer.current)
    },
    []
  )

  const onDeleteClick = (id: string): void => {
    if (confirmId === id) {
      if (confirmTimer.current) clearTimeout(confirmTimer.current)
      setConfirmId(null)
      void actions.deleteSession(id)
    } else {
      setConfirmId(id)
      if (confirmTimer.current) clearTimeout(confirmTimer.current)
      confirmTimer.current = setTimeout(() => setConfirmId(null), 2500)
    }
  }

  const startRename = (id: string, title: string): void => {
    if (state.run.running) return
    setEditingId(id)
    setEditText(title)
  }

  const commitRename = async (id: string): Promise<void> => {
    const title = editText.trim()
    setEditingId(null)
    if (!title) return
    const metas = await window.api.renameSession(id, title)
    dispatch({ type: 'sessions', metas })
    if (id === state.sessionId) dispatch({ type: 'title-locked', title })
  }

  const changeWorkingDir = async (): Promise<void> => {
    const dir = await window.api.pickDirectory()
    if (dir) {
      const updated = await window.api.saveConfig({ workingDir: dir })
      dispatch({ type: 'config', cfg: updated })
    }
  }

  const toggleAutoApprove = async (): Promise<void> => {
    const updated = await window.api.saveConfig({ autoApprove: !cfg?.autoApprove })
    dispatch({ type: 'config', cfg: updated })
  }

  const exportSession = async (): Promise<void> => {
    const title = state.sessions.find((s) => s.id === state.sessionId)?.title ?? '会话'
    const md = sessionToMarkdown(state.items)
    await window.api.saveTextFile(`${title}.md`, md)
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-title">
        <div className="app-name">Agent 桌面版</div>
        <div className="app-sub">本地多模型编程助手</div>
      </div>

      <div className="side-section session-section">
        <div className="side-label">会话</div>
        <button className="side-btn new-session" disabled={state.run.running} onClick={actions.newSession}>
          + 新建会话
        </button>
        <div className="session-list">
          {state.sessions.map((s) => (
            <div
              key={s.id}
              className={`session-row ${s.id === state.sessionId ? 'active' : ''}`}
              onClick={() => void actions.switchSession(s.id)}
            >
              {editingId === s.id ? (
                <input
                  className="session-rename-input"
                  value={editText}
                  autoFocus
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setEditText(e.target.value)}
                  onBlur={() => void commitRename(s.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void commitRename(s.id)
                    if (e.key === 'Escape') setEditingId(null)
                  }}
                />
              ) : (
                <span
                  className="session-title"
                  title={`${s.title}\n(双击重命名)`}
                  onDoubleClick={(e) => {
                    e.stopPropagation()
                    startRename(s.id, s.title)
                  }}
                >
                  {s.title}
                </span>
              )}
              <span className="session-time">{formatTime(s.updatedAt)}</span>
              {confirmId === s.id ? (
                <button
                  className="session-confirm"
                  onClick={(e) => {
                    e.stopPropagation()
                    onDeleteClick(s.id)
                  }}
                >
                  确认删除?
                </button>
              ) : (
                <button
                  className="session-del"
                  title="删除会话"
                  onClick={(e) => {
                    e.stopPropagation()
                    onDeleteClick(s.id)
                  }}
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="side-section">
        <div className="side-label">工作目录</div>
        <button className="side-dir" title={cfg?.workingDir ?? ''} onClick={changeWorkingDir}>
          {cfg?.workingDir ?? '未设置(点击选择)'}
        </button>
      </div>

      <div className="side-section">
        <label className="side-toggle">
          <input type="checkbox" checked={cfg?.autoApprove ?? false} onChange={toggleAutoApprove} />
          <span>自动批准工具调用</span>
        </label>
        <div className="side-hint">关闭时,每次执行工具都会弹窗询问</div>
      </div>

      <div className="side-footer">
        <button className="side-btn ghost" disabled={state.items.length === 0} onClick={() => void exportSession()}>
          导出为 Markdown
        </button>
        <button className="side-btn ghost" onClick={() => dispatch({ type: 'settings', open: true })}>
          设置
        </button>
      </div>
    </aside>
  )
}
