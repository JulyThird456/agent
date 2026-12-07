import { useState } from 'react'
import { useAppDispatch, useAppState } from '../store'

const MODEL_PRESETS: Record<string, string[]> = {
  deepseek: ['deepseek-flash', 'deepseek-v4-pro', 'deepseek-chat', 'deepseek-reasoner'],
  siliconflow: [
    'deepseek-ai/DeepSeek-V3.2',
    'deepseek-ai/DeepSeek-V4-Flash',
    'Qwen/Qwen3-235B-A22B',
    'Qwen/Qwen3-30B-A3B',
    'Qwen/Qwen3-Coder-480B-A35B-Instruct',
    'moonshotai/Kimi-K2.5'
  ],
  dashscope: ['qwen-plus', 'qwen-max', 'qwen-flash', 'qwen-turbo', 'qwen-long']
}

const MODEL_LABELS: Record<string, string> = {
  'deepseek-flash': 'V4.1 Flash · 快、便宜',
  'deepseek-v4-pro': 'V4 Pro · 强推理、复杂 Agent',
  'deepseek-chat': 'V3 通用(兼容旧名)',
  'deepseek-reasoner': 'R1 推理(兼容旧名)',
  'deepseek-ai/DeepSeek-V3.2': 'DeepSeek V3.2 · 通用主力',
  'deepseek-ai/DeepSeek-V4-Flash': 'DeepSeek V4 Flash · 快',
  'Qwen/Qwen3-235B-A22B': 'Qwen3 235B · 旗舰',
  'Qwen/Qwen3-30B-A3B': 'Qwen3 30B · 轻量',
  'Qwen/Qwen3-Coder-480B-A35B-Instruct': 'Qwen3-Coder · 编程',
  'moonshotai/Kimi-K2.5': 'Kimi K2 · 长上下文',
  'qwen-plus': 'Qwen-Plus · 均衡',
  'qwen-max': 'Qwen-Max · 最强',
  'qwen-flash': 'Qwen-Flash · 极速',
  'qwen-turbo': 'Qwen-Turbo · 快',
  'qwen-long': 'Qwen-Long · 长文档'
}

function modelList(p: { id: string; model: string; models?: string[] }): string[] {
  const presets = MODEL_PRESETS[p.id] ?? []
  return [...new Set([...presets, p.model, ...(p.models ?? [])].filter(Boolean))]
}

export default function ConfigDrawer({ open, onClose }: { open: boolean; onClose: () => void }): React.JSX.Element | null {
  const state = useAppState()
  const dispatch = useAppDispatch()
  const cfg = state.config
  const [fetching, setFetching] = useState<string | null>(null)
  const [fetchMsg, setFetchMsg] = useState<{ id: string; kind: 'ok' | 'info' | 'fail'; text: string } | null>(null)
  if (!open) return null

  const changeProvider = async (id: string): Promise<void> => {
    const updated = await window.api.saveConfig({ activeProviderId: id })
    dispatch({ type: 'config', cfg: updated })
  }

  const changeModel = async (providerId: string, model: string): Promise<void> => {
    const p = cfg?.providers.find((x) => x.id === providerId)
    if (!p || p.model === model) return
    const updated = await window.api.saveConfig({
      providers: [
        {
          id: p.id,
          name: p.name,
          kind: p.kind,
          baseUrl: p.baseUrl,
          model,
          smallModel: p.smallModel,
          apiKey: p.hasKey ? '__KEEP__' : '',
          models: p.models
        }
      ]
    })
    dispatch({ type: 'config', cfg: updated })
  }

  const toggleAutoApprove = async (): Promise<void> => {
    const updated = await window.api.saveConfig({ autoApprove: !cfg?.autoApprove })
    dispatch({ type: 'config', cfg: updated })
  }

  const changeWorkingDir = async (): Promise<void> => {
    const dir = await window.api.pickDirectory()
    if (dir) {
      const updated = await window.api.saveConfig({ workingDir: dir })
      dispatch({ type: 'config', cfg: updated })
    }
  }

  const refreshModels = async (providerId: string): Promise<void> => {
    setFetching(providerId)
    setFetchMsg(null)
    const res = await window.api.fetchProviderModels(providerId)
    setFetching(null)
    const hasPresets = providerId in MODEL_PRESETS
    setFetchMsg({
      id: providerId,
      kind: res.ok ? 'ok' : hasPresets ? 'info' : 'fail',
      text: res.ok
        ? res.message
        : hasPresets
          ? '该端点未开放模型列表接口,上方预设模型可直接选用'
          : '该端点不支持模型列表查询,请到设置里手动填写模型名'
    })
    if (res.ok) {
      const updated = await window.api.getConfig()
      dispatch({ type: 'config', cfg: updated })
    }
  }

  return (
    <>
      <div className="drawer-mask" onClick={onClose} />
      <aside className="config-drawer">
        <div className="drawer-header">
          <span className="drawer-title">会话设置</span>
          <button className="drawer-close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="drawer-body">
          <div className="drawer-section">
            <div className="drawer-label-row">
              <span className="drawer-label">模型后端</span>
            </div>
            {cfg?.providers.map((p) => (
              <div key={p.id} className={`drawer-provider ${p.id === cfg.activeProviderId ? 'active' : ''}`}>
                <button className="drawer-provider-head" onClick={() => void changeProvider(p.id)}>
                  <span className={`drawer-radio ${p.id === cfg.activeProviderId ? 'on' : ''}`} />
                  <span className="drawer-provider-name">{p.name}</span>
                  {!p.hasKey && <span className="drawer-no-key">未填Key</span>}
                </button>
                {modelList(p).map((m) => (
                  <button
                    key={m}
                    className={`drawer-model ${p.id === cfg.activeProviderId && m === p.model ? 'active' : ''}`}
                    onClick={() => void changeModel(p.id, m)}
                  >
                    <span className="drawer-model-main">
                      <span className="drawer-model-label">{MODEL_LABELS[m] ?? m}</span>
                      {MODEL_LABELS[m] && <span className="drawer-model-id">{m}</span>}
                    </span>
                    {p.id === cfg.activeProviderId && m === p.model && <span className="drawer-check">✓</span>}
                  </button>
                ))}
                <div className="drawer-model-actions">
                  <button
                    className="drawer-model custom"
                    onClick={() => {
                      onClose()
                      dispatch({ type: 'settings', open: true, providerId: p.id })
                    }}
                  >
                    自定义模型…
                  </button>
                  <button
                    className="drawer-refresh"
                    disabled={fetching === p.id || !p.hasKey}
                    onClick={() => void refreshModels(p.id)}
                  >
                    {fetching === p.id ? '识别中…' : '刷新模型列表'}
                  </button>
                </div>
                {fetchMsg?.id === p.id && (
                  <div className={`drawer-fetch-msg ${fetchMsg.kind}`}>{fetchMsg.text}</div>
                )}
              </div>
            ))}
            <button
              className="drawer-manage"
              onClick={() => {
                onClose()
                dispatch({ type: 'settings', open: true })
              }}
            >
              管理模型后端与 Key…
            </button>
          </div>

          <div className="drawer-section">
            <div className="drawer-label">权限</div>
            <label className="drawer-switch-row">
              <span>自动批准工具调用</span>
              <input type="checkbox" checked={cfg?.autoApprove ?? false} onChange={() => void toggleAutoApprove()} />
            </label>
            <div className="drawer-hint">关闭时,每次执行工具都会弹窗确认</div>
          </div>

          <div className="drawer-section">
            <div className="drawer-label">工作目录</div>
            <button className="drawer-dir" title={cfg?.workingDir ?? ''} onClick={() => void changeWorkingDir()}>
              {cfg?.workingDir ?? '未设置(点击选择)'}
            </button>
          </div>

          <div className="drawer-section">
            <div className="drawer-label">知识库与连接器</div>
            <div className="drawer-extras-row">
              <button
                className="drawer-extra-item"
                onClick={() => {
                  onClose()
                  dispatch({ type: 'settings', open: true })
                }}
              >
                <span className="drawer-extra-name">知识库</span>
                <span className={`drawer-extra-state ${cfg?.knowledge.enabled && cfg.knowledge.files.length > 0 ? 'on' : ''}`}>
                  {cfg?.knowledge.enabled && cfg.knowledge.files.length > 0
                    ? `${cfg.knowledge.files.length} 个文件`
                    : '未启用'}
                </span>
              </button>
              <button
                className="drawer-extra-item"
                onClick={() => {
                  onClose()
                  dispatch({ type: 'settings', open: true })
                }}
              >
                <span className="drawer-extra-name">连接器</span>
                <span
                  className={`drawer-extra-state ${
                    (cfg?.mcpServers.filter((m) => m.enabled).length ?? 0) > 0 ? 'on' : ''
                  }`}
                >
                  {cfg?.mcpServers.filter((m) => m.enabled).length ?? 0}/{cfg?.mcpServers.length ?? 0} 启用
                </span>
              </button>
            </div>
          </div>
        </div>
      </aside>
    </>
  )
}
