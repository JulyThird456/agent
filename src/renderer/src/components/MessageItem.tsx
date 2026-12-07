import { Children, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { UiItem, UiToolBlock } from '../../../shared/types'
import { useAppDispatch } from '../store'
import iconUrl from '../../../../resources/icon.png'

function prettyJson(v: unknown): string {
  if (v === undefined || v === null) return ''
  if (typeof v === 'string') {
    try {
      return JSON.stringify(JSON.parse(v), null, 2)
    } catch {
      return v
    }
  }
  try {
    return JSON.stringify(v, null, 2)
  } catch {
    return String(v)
  }
}

function useCopy(): { copied: boolean; copy: (text: string) => void } {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const copy = (text: string): void => {
    navigator.clipboard
      .writeText(text)
      .catch(() => {
        const ta = document.createElement('textarea')
        ta.value = text
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        ta.remove()
      })
      .finally(() => {
        setCopied(true)
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => setCopied(false), 1500)
      })
  }
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    []
  )
  return { copied, copy }
}

function CopyBtn({ text, label }: { text: string; label?: string }): React.JSX.Element | null {
  const { copied, copy } = useCopy()
  if (!text) return null
  return (
    <button className="copy-btn" title="复制" onClick={() => copy(text)}>
      {copied ? '已复制' : label ?? '复制'}
    </button>
  )
}

function ToolIcon({ name }: { name: string }): React.JSX.Element {
  const common = {
    width: 13,
    height: 13,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const
  }
  if (name === 'Bash') {
    return (
      <svg {...common}>
        <path d="m4 17 6-6-6-6" />
        <path d="M12 19h8" />
      </svg>
    )
  }
  if (name === 'Read') {
    return (
      <svg {...common}>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6" />
        <path d="M8 13h8M8 17h5" />
      </svg>
    )
  }
  if (name === 'Write' || name === 'Edit') {
    return (
      <svg {...common}>
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
      </svg>
    )
  }
  if (name === 'Glob' || name === 'Grep') {
    return (
      <svg {...common}>
        <circle cx="11" cy="11" r="7" />
        <path d="m21 21-4.3-4.3" />
      </svg>
    )
  }
  if (name === 'WebFetch' || name === 'WebSearch') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18" />
        <path d="M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18" />
      </svg>
    )
  }
  if (name === 'Task' || name === 'Agent') {
    return (
      <svg {...common}>
        <circle cx="6" cy="6" r="2.5" />
        <circle cx="18" cy="18" r="2.5" />
        <path d="M8.5 6h11M6 8.5V15a3 3 0 0 0 3 3h6.5" />
      </svg>
    )
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v4l2.5 2.5" />
    </svg>
  )
}

function ToolCard({ block }: { block: UiToolBlock }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const prevRunning = useRef(false)

  useEffect(() => {
    if (block.status === 'running' && !prevRunning.current) {
      setOpen(true)
    }
    prevRunning.current = block.status === 'running'
  }, [block.status])

  const statusLabel = block.status === 'running' ? '执行中' : block.status === 'error' ? '失败' : '完成'
  const inputText = prettyJson(block.rawInput !== undefined && block.rawInput !== '' ? block.rawInput : block.input)
  const resultText = block.result ?? ''
  return (
    <div className={`tool-card ${block.status}`}>
      <button className="tool-head" onClick={() => setOpen(!open)}>
        <span className={`tool-dot ${block.status}`} />
        <span className="tool-icon">
          <ToolIcon name={block.name} />
        </span>
        <span className="tool-name">{block.name}</span>
        <span className="tool-status">{statusLabel}</span>
        <span className="tool-arrow">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="tool-body">
          {inputText && (
            <div className="tool-section">
              <div className="tool-section-head">
                <span className="tool-section-title">输入</span>
                <CopyBtn text={inputText} />
              </div>
              <pre className="tool-pre">{inputText}</pre>
            </div>
          )}
          {resultText && (
            <div className="tool-section">
              <div className="tool-section-head">
                <span className="tool-section-title">结果</span>
                <CopyBtn text={resultText} />
              </div>
              <pre className="tool-pre">{resultText.length > 8000 ? resultText.slice(0, 8000) + '\n…(已截断)' : resultText}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function extractCodeText(node: ReactNode): string {
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(extractCodeText).join('')
  if (node && typeof node === 'object' && 'props' in node) {
    return extractCodeText((node as ReactElement<{ children?: ReactNode }>).props.children)
  }
  return ''
}

function Pre({ children }: { children?: ReactNode }): React.JSX.Element {
  let lang = 'code'
  let codeText = ''
  try {
    const child = Children.only(children) as ReactElement<{ className?: string; children?: ReactNode }>
    const match = /language-([\w+-]+)/.exec(child.props.className ?? '')
    if (match) lang = match[1]
    codeText = extractCodeText(child.props.children).replace(/\n$/, '')
  } catch {
    /* keep defaults */
  }
  return (
    <div className="codeblock">
      <div className="codeblock-head">
        <span className="codeblock-lang">{lang}</span>
        <CopyBtn text={codeText} />
      </div>
      <pre>{children}</pre>
    </div>
  )
}

function AssistantBody({ item }: { item: UiItem }): React.JSX.Element {
  return (
    <div className="assistant-body">
      {item.blocks?.map((b, i) =>
        b.kind === 'text' ? (
          <div key={i} className="assistant-text-wrap">
            <div className="assistant-text">
              <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ pre: Pre }}>
                {b.text}
              </ReactMarkdown>
            </div>
            <CopyBtn text={b.text} />
          </div>
        ) : (
          <ToolCard key={b.id} block={b} />
        )
      )}
    </div>
  )
}

function UserBubble({ item }: { item: UiItem }): React.JSX.Element {
  const dispatch = useAppDispatch()
  return (
    <div className="msg msg-user">
      <div className="bubble bubble-user">
        {item.text}
        <button
          className="resend-btn"
          title="重新发送(回滚到此消息)"
          onClick={() => dispatch({ type: 'resend', id: item.id, text: item.text ?? '' })}
        >
          重新发送
        </button>
      </div>
    </div>
  )
}

export default function MessageItem({ item }: { item: UiItem }): React.JSX.Element {
  if (item.kind === 'user') {
    return <UserBubble item={item} />
  }
  if (item.kind === 'system') {
    return <div className="msg-system">{item.text}</div>
  }
  if (item.kind === 'error') {
    return (
      <div className="msg msg-assistant">
        <div className="bubble bubble-error">出错了:{item.text}</div>
      </div>
    )
  }
  return (
    <div className="msg msg-assistant">
      <img className="msg-avatar" src={iconUrl} alt="" />
      <AssistantBody item={item} />
    </div>
  )
}
