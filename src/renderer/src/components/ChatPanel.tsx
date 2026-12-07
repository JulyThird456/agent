import { useEffect, useRef, useState } from 'react'
import type { ReplayMessage } from '../../../shared/types'
import { buildHistory, useAppDispatch, useAppState } from '../store'
import MessageItem from './MessageItem'
import PermissionModal from './PermissionModal'
import ConfigDrawer from './ConfigDrawer'
import iconUrl from '../../../../resources/icon.png'

const EXAMPLES = [
  '帮我看看当前目录的项目是干什么的',
  '写一个 Python 脚本统计当前目录所有文件的行数',
  '检查代码里有没有明显的 bug 或安全隐患'
]

const EFFORT_LABELS: Record<string, string> = {
  low: '思考:少',
  medium: '思考:中',
  high: '思考:深'
}

function ArrowUpIcon(): React.JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 19V5" />
      <path d="m5 12 7-7 7 7" />
    </svg>
  )
}

export default function ChatPanel(): React.JSX.Element {
  const state = useAppState()
  const dispatch = useAppDispatch()
  const [input, setInput] = useState('')
  const [showJump, setShowJump] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [attachments, setAttachments] = useState<{ mediaType: string; data: string; name: string }[]>([])
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const stickToBottom = useRef(true)

  const cfg = state.config
  const provider = cfg?.providers.find((p) => p.id === cfg?.activeProviderId)

  const lastItem = state.items[state.items.length - 1]
  const toolRunning =
    lastItem?.kind === 'assistant' &&
    (lastItem.blocks ?? []).some((b) => b.kind === 'tool' && b.status === 'running')
  const streamingText = lastItem?.kind === 'assistant' && lastItem.streaming
  const thinking = state.run.running && !toolRunning && !streamingText

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight
    } else {
      setShowJump(true)
    }
  }, [state.items, state.run])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setDrawerOpen(false)
        if (state.settingsOpen) dispatch({ type: 'settings', open: false })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state.settingsOpen, dispatch])

  const onListScroll = (): void => {
    const el = listRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120
    stickToBottom.current = nearBottom
    setShowJump(!nearBottom)
  }

  const jumpToBottom = (): void => {
    stickToBottom.current = true
    setShowJump(false)
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }

  const autoGrow = (el: HTMLTextAreaElement): void => {
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`
  }

  const send = async (text: string, historyOverride?: ReplayMessage[]): Promise<void> => {
    const trimmed = text.trim()
    if ((!trimmed && attachments.length === 0) || state.run.running) return
    const finalPrompt = trimmed || '请看这张图片,告诉我你看到了什么'
    const res = await window.api.startAgent({
      prompt: finalPrompt,
      history: historyOverride ?? buildHistory(state.items),
      images: attachments.map((a) => ({ mediaType: a.mediaType, data: a.data }))
    })
    if (!res.ok) {
      dispatch({ type: 'event', e: { type: 'error', sessionId: '', message: res.error ?? '启动失败' } })
      return
    }
    dispatch({ type: 'user', text: trimmed || '[图片]' })
    dispatch({ type: 'start' })
    setInput('')
    setAttachments([])
    if (inputRef.current) inputRef.current.style.height = 'auto'
    stickToBottom.current = true
    inputRef.current?.focus()
  }

  useEffect(() => {
    if (state.resendReq && !state.run.running) {
      const { id, text } = state.resendReq
      dispatch({ type: 'resend-clear' })
      const idx = state.items.findIndex((i) => i.id === id)
      const base = idx >= 0 ? state.items.slice(0, idx) : state.items
      if (idx >= 0) dispatch({ type: 'truncate', items: base })
      void send(text, buildHistory(base))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.resendReq])

  const stop = (): void => {
    void window.api.abortAgent()
  }

  const cycleEffort = async (): Promise<void> => {
    const order: ('low' | 'medium' | 'high')[] = ['low', 'medium', 'high']
    const cur = cfg?.effort ?? 'medium'
    const next = order[(order.indexOf(cur) + 1) % order.length]
    const updated = await window.api.saveConfig({ effort: next })
    dispatch({ type: 'config', cfg: updated })
  }

  const toggleTheme = async (): Promise<void> => {
    const updated = await window.api.saveConfig({ theme: cfg?.theme === 'light' ? 'dark' : 'light' })
    dispatch({ type: 'config', cfg: updated })
  }

  const addFiles = (files: FileList | null): void => {
    if (!files) return
    for (const f of Array.from(files)) {
      if (!f.type.startsWith('image/')) continue
      if (f.size > 10 * 1024 * 1024) {
        dispatch({ type: 'event', e: { type: 'error', sessionId: '', message: `${f.name} 超过 10MB,已跳过` } })
        continue
      }
      const reader = new FileReader()
      reader.onload = () => {
        const data = String(reader.result ?? '').split(',')[1] ?? ''
        setAttachments((prev) => [...prev, { mediaType: f.type, data, name: f.name }])
      }
      reader.readAsDataURL(f)
    }
  }

  return (
    <main className="chat">
      <div className="chat-header">
        <div className="chat-brand">
          <img className="chat-brand-icon" src={iconUrl} alt="" />
          <span className="chat-brand-name">Agent 桌面版</span>
        </div>
        <div className="chat-controls">
          {state.run.running ? (
            <span className="running-tag">
              <span className="spinner" /> 运行中
            </span>
          ) : state.run.ok !== undefined ? (
            <span className={state.run.ok ? 'done-tag' : 'fail-tag'}>
              {state.run.ok ? '完成' : '异常结束'}
              {typeof state.run.durationMs === 'number' && state.run.durationMs > 0
                ? ` · ${(state.run.durationMs / 1000).toFixed(1)}s`
                : ''}
              {typeof state.run.costUsd === 'number' ? ` · $${state.run.costUsd.toFixed(4)}` : ''}
            </span>
          ) : null}
          <button className="icon-btn" title={cfg?.theme === 'light' ? '切换深色主题' : '切换浅色主题'} onClick={() => void toggleTheme()}>
            {cfg?.theme === 'light' ? (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
            )}
          </button>
          <button
            className="icon-btn"
            title="设置"
            onClick={() => dispatch({ type: 'settings', open: true })}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>
      </div>

      <div className="chat-messages" ref={listRef} onScroll={onListScroll}>
        {state.items.length === 0 && (
          <div className="chat-empty">
            <img className="chat-empty-icon" src={iconUrl} alt="" />
            <div className="chat-empty-title">你好,我是你的 Agent</div>
            <div className="chat-empty-hint">
              我能在工作目录里读代码、写文件、执行命令
              <br />
              每次执行工具前都会向你确认
            </div>
            <div className="chat-examples">
              {EXAMPLES.map((ex) => (
                <button key={ex} className="chat-example" onClick={() => void send(ex)}>
                  <span className="chat-example-arrow">›</span>
                  {ex}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="msg-column">
          {state.items.map((item) => (
            <MessageItem key={item.id} item={item} />
          ))}
          {thinking && (
            <div className="thinking-row">
              <span className="thinking-dots">
                <i />
                <i />
                <i />
              </span>
              <span className="thinking-text">思考中</span>
            </div>
          )}
        </div>
      </div>

      {showJump && (
        <button className="jump-btn" onClick={jumpToBottom}>
          ↓ 回到底部
        </button>
      )}

      {provider && !provider.hasKey && (
        <div className="chat-key-hint" onClick={() => dispatch({ type: 'settings', open: true })}>
          当前模型后端({provider.name})还没填 API Key,点击这里打开设置
        </div>
      )}

      <div
        className="chat-input-area"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          addFiles(e.dataTransfer.files)
        }}
      >
        <div className="input-shell">
          {attachments.length > 0 && (
            <div className="attach-list">
              {attachments.map((a, i) => (
                <span key={i} className="attach-chip">
                  {a.name}
                  <button
                    className="attach-remove"
                    onClick={() => setAttachments((prev) => prev.filter((_, idx) => idx !== i))}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          <textarea
            ref={inputRef}
            className="chat-input"
            placeholder="描述你要做的事…(可拖入图片)"
            value={input}
            rows={1}
            onChange={(e) => {
              setInput(e.target.value)
              autoGrow(e.target)
            }}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData.files ?? [])
              if (files.length > 0) addFiles(e.clipboardData.files)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void send(input)
              }
            }}
          />
          <div className="input-toolbar">
            <div className="toolbar-left">
              <button
                className="model-pill"
                onClick={() => setDrawerOpen(true)}
              >
                <span className="model-pill-name">{provider?.name ?? '未配置'}</span>
                <span className="model-pill-sep">·</span>
                <span className="model-pill-model">{provider?.model ?? '-'}</span>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
              <button className="effort-pill" title="点击切换思考深度" onClick={() => void cycleEffort()}>
                {EFFORT_LABELS[cfg?.effort ?? 'medium']}
              </button>
            </div>
            <div className="input-actions">
              {state.run.running ? (
                <button className="send-round stop" title="停止" onClick={stop}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                    <rect x="5" y="5" width="14" height="14" rx="2" />
                  </svg>
                </button>
              ) : (
                <button
                  className="send-round"
                  title="发送"
                  disabled={!input.trim() && attachments.length === 0}
                  onClick={() => void send(input)}
                >
                  <ArrowUpIcon />
                </button>
              )}
            </div>
          </div>
        </div>
        <div className="input-hint">Enter 发送 · Shift+Enter 换行 · 工具执行前会弹窗确认</div>
      </div>

      <ConfigDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
      <PermissionModal />
    </main>
  )
}
