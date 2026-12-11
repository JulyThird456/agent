import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import type { McpServerEntry, ProviderConfig, ProviderSummary } from '../../../shared/types'
import { useAppDispatch, useAppState } from '../store'

const ACCENTS = [
  { id: 'violet', color: '#7c6cf0' },
  { id: 'blue', color: '#3b82f6' },
  { id: 'green', color: '#10b981' },
  { id: 'orange', color: '#f59e0b' },
  { id: 'pink', color: '#ec4899' }
]

function basename(p: string): string {
  return p.split(/[\\/]/).pop() ?? p
}

interface Draft {
  id: string
  name: string
  kind: 'anthropic' | 'openai'
  baseUrl: string
  model: string
  smallModel: string
  apiKey: string
}

function toDraft(p: ProviderSummary): Draft {
  return {
    id: p.id,
    name: p.name,
    kind: p.kind,
    baseUrl: p.baseUrl,
    model: p.model,
    smallModel: p.smallModel,
    apiKey: ''
  }
}

export default function SettingsModal(): React.JSX.Element | null {
  const state = useAppState()
  const dispatch = useAppDispatch()
  const cfg = state.config
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [saved, setSaved] = useState(false)
  const [mcpDraft, setMcpDraft] = useState<McpServerEntry | null>(null)
  const [kbStats, setKbStats] = useState<{ files: number; bytes: number }>({ files: 0, bytes: 0 })
  const [spDraft, setSpDraft] = useState<string | null>(null)
  const [idxInfo, setIdxInfo] = useState<{ chunks: number; mode: 'vector' | 'keyword'; outdated: boolean } | null>(null)
  const [rebuilding, setRebuilding] = useState(false)
  const [remoteState, setRemoteState] = useState<{ enabled: boolean; url: string | null }>({ enabled: false, url: null })
  const [qrData, setQrData] = useState<string | null>(null)

  const refreshIndexInfo = async (): Promise<void> => {
    setIdxInfo(await window.api.knowledgeIndexInfo())
  }

  useEffect(() => {
    const files = cfg?.knowledge.files ?? []
    void window.api.knowledgeStats(files).then(setKbStats)
    void refreshIndexInfo()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg?.knowledge.files])

  useEffect(() => {
    if (state.settingsOpen) void refreshIndexInfo()
    if (state.settingsOpen) {
      void window.api.remoteStatus().then((r) => {
        setRemoteState(r)
        setQrData(null)
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.settingsOpen])

  useEffect(() => {
    if (!state.settingsProviderId || !cfg) return
    const target = cfg.providers.find((p) => p.id === state.settingsProviderId)
    if (target) {
      setSelectedId(target.id)
      setDraft(toDraft(target))
      setTestResult(null)
      setSaved(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.settingsProviderId])

  if (!state.settingsOpen) return null

  const select = (p: ProviderSummary): void => {
    setSelectedId(p.id)
    setDraft(toDraft(p))
    setTestResult(null)
    setSaved(false)
  }

  const close = (): void => {
    dispatch({ type: 'settings', open: false })
    setDraft(null)
    setSelectedId(null)
    setTestResult(null)
    setSaved(false)
  }

  const addProvider = async (): Promise<void> => {
    const id = await window.api.newProviderId()
    const d: Draft = { id, name: '自定义 Provider', kind: 'anthropic', baseUrl: '', model: '', smallModel: '', apiKey: '' }
    setDraft(d)
    setSelectedId(id)
    setTestResult(null)
    setSaved(false)
  }

  const save = async (): Promise<void> => {
    if (!draft) return
    const existing = cfg?.providers.find((p) => p.id === draft.id)
    const providers: ProviderConfig[] = [
      {
        id: draft.id,
        name: draft.name,
        kind: draft.kind,
        baseUrl: draft.baseUrl,
        model: draft.model,
        smallModel: draft.smallModel || draft.model,
        apiKey: draft.apiKey || (existing?.hasKey ? '__KEEP__' : '')
      }
    ]
    const updated = await window.api.saveConfig({ providers })
    dispatch({ type: 'config', cfg: updated })
    setSaved(true)
    setTestResult(null)
  }

  const test = async (): Promise<void> => {
    if (!draft) return
    if (!draft.apiKey && !cfg?.providers.find((p) => p.id === draft.id)?.hasKey) {
      setTestResult({ ok: false, message: '请先填写 API Key' })
      return
    }
    await save()
    const r = await window.api.testProvider(draft.id)
    setTestResult(r)
  }

  const remove = async (): Promise<void> => {
    if (!draft) return
    const updated = await window.api.deleteProvider(draft.id)
    dispatch({ type: 'config', cfg: updated })
    setDraft(null)
    setSelectedId(null)
  }

  const isPreset = (id: string): boolean => !id.startsWith('custom-')

  const changeTheme = async (theme: 'dark' | 'light'): Promise<void> => {
    const updated = await window.api.saveConfig({ theme })
    dispatch({ type: 'config', cfg: updated })
  }

  const changeAccent = async (accent: string): Promise<void> => {
    const updated = await window.api.saveConfig({ accent })
    dispatch({ type: 'config', cfg: updated })
  }

  const toggleKnowledge = async (): Promise<void> => {
    if (!cfg) return
    const updated = await window.api.saveConfig({
      knowledge: { enabled: !cfg.knowledge.enabled, files: cfg.knowledge.files }
    })
    dispatch({ type: 'config', cfg: updated })
  }

  const addKnowledgeFiles = async (): Promise<void> => {
    if (!cfg) return
    const picked = await window.api.pickKnowledgeFiles()
    if (picked.length === 0) return
    const files = [...new Set([...cfg.knowledge.files, ...picked])]
    const updated = await window.api.saveConfig({ knowledge: { enabled: cfg.knowledge.enabled, files } })
    dispatch({ type: 'config', cfg: updated })
    void rebuildIndex()
  }

  const addKnowledgeDir = async (): Promise<void> => {
    if (!cfg) return
    const picked = await window.api.pickKnowledgeDir()
    if (picked.length === 0) return
    const files = [...new Set([...cfg.knowledge.files, ...picked])]
    const updated = await window.api.saveConfig({ knowledge: { enabled: cfg.knowledge.enabled, files } })
    dispatch({ type: 'config', cfg: updated })
    void rebuildIndex()
  }

  const rebuildIndex = async (): Promise<void> => {
    setRebuilding(true)
    await window.api.rebuildKnowledgeIndex()
    setRebuilding(false)
    await refreshIndexInfo()
  }

  const removeKnowledgeFile = async (path: string): Promise<void> => {
    if (!cfg) return
    const files = cfg.knowledge.files.filter((f) => f !== path)
    const updated = await window.api.saveConfig({ knowledge: { enabled: cfg.knowledge.enabled, files } })
    dispatch({ type: 'config', cfg: updated })
  }

  const saveMcp = async (): Promise<void> => {
    if (!cfg || !mcpDraft || !mcpDraft.name.trim()) return
    const existing = cfg.mcpServers.find((m) => m.id === mcpDraft.id)
    const entry: McpServerEntry = {
      ...mcpDraft,
      name: mcpDraft.name.trim(),
      headers:
        mcpDraft.headers && mcpDraft.headers !== ''
          ? mcpDraft.headers
          : existing?.hasHeaders
            ? '__KEEP__'
            : undefined
    }
    const updated = await window.api.saveConfig({
      mcpServers: [entry]
    })
    dispatch({ type: 'config', cfg: updated })
    setMcpDraft(null)
  }

  const toggleMcp = async (id: string): Promise<void> => {
    if (!cfg) return
    const target = cfg.mcpServers.find((m) => m.id === id)
    if (!target) return
    const updated = await window.api.saveConfig({
      mcpServers: [
        {
          id: target.id,
          name: target.name,
          type: target.type,
          command: target.command,
          args: target.args,
          url: target.url,
          headers: target.hasHeaders ? '__KEEP__' : undefined,
          enabled: !target.enabled
        }
      ]
    })
    dispatch({ type: 'config', cfg: updated })
  }

  const removeMcp = async (id: string): Promise<void> => {
    const updated = await window.api.removeMcpServer(id)
    dispatch({ type: 'config', cfg: updated })
    if (mcpDraft?.id === id) setMcpDraft(null)
  }

  const saveSystemPrompt = async (): Promise<void> => {
    const updated = await window.api.saveConfig({ systemPrompt: spDraft ?? '' })
    dispatch({ type: 'config', cfg: updated })
    setSpDraft(null)
  }

  const toggleRemote = async (enabled: boolean): Promise<void> => {
    const r = await window.api.toggleRemote(enabled)
    setRemoteState(r)
    setQrData(null)
  }

  const resetRemoteToken = async (): Promise<void> => {
    const r = await window.api.resetRemoteToken()
    setRemoteState(r)
    setQrData(null)
  }

  const genQr = async (): Promise<void> => {
    if (!remoteState.url) return
    setQrData(await QRCode.toDataURL(remoteState.url, { width: 220, margin: 1 }))
  }

  return (
    <div className="modal-overlay">
      <div className="modal settings-modal">
        <div className="modal-title">设置</div>
        <div className="settings-body">
          <div className="settings-list">
            {cfg?.providers.map((p) => (
              <button
                key={p.id}
                className={`settings-item ${p.id === selectedId ? 'active' : ''}`}
                onClick={() => select(p)}
              >
                <span className="settings-item-name">{p.name}</span>
                <span className="settings-item-meta">
                  {p.id === cfg.activeProviderId ? '当前使用' : ''} {p.hasKey ? '已填Key' : '未填Key'}
                </span>
              </button>
            ))}
            <button className="settings-item add" onClick={() => void addProvider()}>
              + 添加 Provider
            </button>
          </div>

          {draft && (
            <div className="settings-form">
              <label className="field">
                <span className="field-label">名称</span>
                <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </label>
              <label className="field">
                <span className="field-label">协议类型</span>
                <select
                  value={draft.kind}
                  onChange={(e) => setDraft({ ...draft, kind: e.target.value as 'anthropic' | 'openai' })}
                >
                  <option value="anthropic">Anthropic 兼容(DeepSeek/硅基流动等)</option>
                  <option value="openai">OpenAI 兼容(千问等,经内置协议转换)</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">Base URL</span>
                <input value={draft.baseUrl} onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })} />
              </label>
              <label className="field">
                <span className="field-label">主模型</span>
                <input value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} />
              </label>
              <label className="field">
                <span className="field-label">小模型(后台任务)</span>
                <input value={draft.smallModel} onChange={(e) => setDraft({ ...draft, smallModel: e.target.value })} />
              </label>
              <label className="field">
                <span className="field-label">API Key</span>
                <input
                  type="password"
                  placeholder={
                    cfg?.providers.find((p) => p.id === draft.id)?.keyHint
                      ? `已保存(${cfg.providers.find((p) => p.id === draft.id)?.keyHint}),留空不修改`
                      : 'sk-...'
                  }
                  value={draft.apiKey}
                  onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                />
              </label>
              {testResult && (
                <div className={`test-result ${testResult.ok ? 'ok' : 'fail'}`}>{testResult.message}</div>
              )}
              {saved && <div className="test-result ok">已保存</div>}
              <div className="settings-btns">
                {!isPreset(draft.id) && (
                  <button className="btn btn-danger" onClick={() => void remove()}>
                    删除
                  </button>
                )}
                <button className="btn btn-ghost" onClick={() => void test()}>
                  保存并测试连接
                </button>
                <button className="btn btn-send" onClick={() => void save()}>
                  保存
                </button>
              </div>
            </div>
          )}
        </div>
        <div className="settings-extra">
          <div className="extra-section">
            <div className="extra-head">
              <span className="extra-title">知识库</span>
              <label className="side-toggle">
                <input type="checkbox" checked={cfg?.knowledge.enabled ?? false} onChange={() => void toggleKnowledge()} />
                <span>{cfg?.knowledge.enabled ? '已启用' : '未启用'}</span>
              </label>
            </div>
            <div className="extra-hint">
              已收录 {kbStats.files} 个文件 · {(kbStats.bytes / 1024 / 1024).toFixed(2)}MB
              <br />
              切片 + 向量检索(约 500 字/块):提问时只把最相关的片段注入上下文
              {idxInfo && (
                <>
                  <br />
                  已索引 {idxInfo.chunks} 块 · 检索方式:{idxInfo.mode === 'vector' ? '向量(硅基流动 bge-m3)' : '关键词(未配硅基流动 Key)'}
                  {idxInfo.outdated && <span className="idx-outdated"> · 索引已过期</span>}
                </>
              )}
            </div>
            {cfg?.knowledge.files.map((f) => (
              <div key={f} className="kb-row" title={f}>
                <span className="kb-name">{basename(f)}</span>
                <button className="session-del" onClick={() => void removeKnowledgeFile(f)}>
                  ×
                </button>
              </div>
            ))}
            <div className="extra-add-row">
              <button className="btn btn-ghost extra-add" onClick={() => void addKnowledgeFiles()}>
                + 添加文件
              </button>
              <button className="btn btn-ghost extra-add" onClick={() => void addKnowledgeDir()}>
                + 添加文件夹
              </button>
              <button
                className="btn btn-ghost extra-add"
                disabled={rebuilding || kbStats.files === 0}
                onClick={() => void rebuildIndex()}
              >
                {rebuilding ? '重建中…' : '重建索引'}
              </button>
            </div>
          </div>

          <div className="extra-section">
            <div className="extra-head">
              <span className="extra-title">连接器(MCP)</span>
            </div>
            <div className="extra-hint">MCP 服务器提供的工具会出现在 agent 的工具列表里,可像内置工具一样调用</div>
            {cfg?.mcpServers.map((m) => (
              <div key={m.id} className="mcp-row">
                <div className="mcp-info">
                  <span className="mcp-name">{m.name}</span>
                  <span className="mcp-meta">
                    {m.type}
                    {m.type === 'stdio' ? ` · ${m.command ?? ''}` : ` · ${m.url ?? ''}`}
                  </span>
                </div>
                <label className="side-toggle mcp-toggle">
                  <input type="checkbox" checked={m.enabled} onChange={() => void toggleMcp(m.id)} />
                </label>
                <button className="btn btn-ghost mcp-edit" onClick={() => {
                  setMcpDraft({
                    id: m.id,
                    name: m.name,
                    type: m.type,
                    command: m.command,
                    args: m.args,
                    url: m.url,
                    headers: '',
                    enabled: m.enabled
                  })
                }}>
                  编辑
                </button>
                <button className="session-del" onClick={() => void removeMcp(m.id)}>
                  ×
                </button>
              </div>
            ))}
            {mcpDraft ? (
              <div className="mcp-form">
                <label className="field">
                  <span className="field-label">名称(工具前缀)</span>
                  <input value={mcpDraft.name} onChange={(e) => setMcpDraft({ ...mcpDraft, name: e.target.value })} />
                </label>
                <label className="field">
                  <span className="field-label">类型</span>
                  <select
                    value={mcpDraft.type}
                    onChange={(e) =>
                      setMcpDraft({ ...mcpDraft, type: e.target.value as McpServerEntry['type'] })
                    }
                  >
                    <option value="stdio">stdio(本地进程)</option>
                    <option value="sse">sse(远程)</option>
                    <option value="http">http(远程)</option>
                  </select>
                </label>
                {mcpDraft.type === 'stdio' ? (
                  <>
                    <label className="field">
                      <span className="field-label">命令</span>
                      <input
                        placeholder="例如:npx -y @modelcontextprotocol/server-filesystem"
                        value={mcpDraft.command ?? ''}
                        onChange={(e) => setMcpDraft({ ...mcpDraft, command: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">参数(空格分隔)</span>
                      <input value={mcpDraft.args ?? ''} onChange={(e) => setMcpDraft({ ...mcpDraft, args: e.target.value })} />
                    </label>
                  </>
                ) : (
                  <label className="field">
                    <span className="field-label">URL</span>
                    <input
                      placeholder="https://…"
                      value={mcpDraft.url ?? ''}
                      onChange={(e) => setMcpDraft({ ...mcpDraft, url: e.target.value })}
                    />
                  </label>
                )}
                <label className="field">
                  <span className="field-label">请求头(JSON,可选,如 {"{"}"Authorization":"Bearer x"{"}"})</span>
                  <textarea
                    rows={2}
                    placeholder={
                      cfg?.mcpServers.find((m) => m.id === mcpDraft.id)?.hasHeaders
                        ? '已配置请求头,留空保持不变'
                        : '{"Authorization": "Bearer …"}'
                    }
                    value={mcpDraft.headers ?? ''}
                    onChange={(e) => setMcpDraft({ ...mcpDraft, headers: e.target.value })}
                  />
                </label>
                <div className="mcp-form-btns">
                  <button className="btn btn-ghost" onClick={() => setMcpDraft(null)}>
                    取消
                  </button>
                  <button className="btn btn-send" onClick={() => void saveMcp()}>
                    保存
                  </button>
                </div>
              </div>
            ) : (
              <button
                className="btn btn-ghost extra-add"
                onClick={() =>
                  setMcpDraft({
                    id: `mcp-${Date.now()}`,
                    name: '',
                    type: 'stdio',
                    command: '',
                    args: '',
                    url: '',
                    headers: '',
                    enabled: true
                  })
                }
              >
                + 添加连接器
              </button>
            )}
          </div>
          <div className="extra-section">
            <div className="extra-head">
              <span className="extra-title">远程控制(手机)</span>
              <label className="side-toggle">
                <input type="checkbox" checked={remoteState.enabled} onChange={(e) => void toggleRemote(e.target.checked)} />
                <span>{remoteState.enabled ? '已开启' : '未开启'}</span>
              </label>
            </div>
            <div className="extra-hint">
              手机与电脑连同一 Wi-Fi,扫码即可用手机查看对话、发消息、批准工具调用。仅限局域网使用,请勿将链接暴露到公网
            </div>
            {remoteState.enabled && remoteState.url && (
              <div className="remote-box">
                <div className="remote-qr">
                  {qrData ? (
                    <img src={qrData} alt="二维码" />
                  ) : (
                    <button className="btn btn-ghost" onClick={() => void genQr()}>
                      显示二维码
                    </button>
                  )}
                </div>
                <div className="remote-info">
                  <div className="remote-url">{remoteState.url}</div>
                  <div className="remote-actions">
                    <button className="btn btn-ghost" onClick={() => void resetRemoteToken()}>
                      重置密钥
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="extra-section">
            <div className="extra-head">
              <span className="extra-title">系统提示词</span>
            </div>
            <div className="extra-hint">定义 agent 的人设、规则或输出偏好,每次对话附加在系统提示之后(留空为默认)</div>
            <textarea
              className="sysprompt-input"
              rows={3}
              placeholder="例如:你是一个严谨的资深工程师,回答简洁直接,写代码要有注释…"
              value={spDraft ?? cfg?.systemPrompt ?? ''}
              onChange={(e) => setSpDraft(e.target.value)}
            />
            {spDraft !== null && (
              <div className="mcp-form-btns">
                <button className="btn btn-ghost" onClick={() => setSpDraft(null)}>
                  取消
                </button>
                <button className="btn btn-send" onClick={() => void saveSystemPrompt()}>
                  保存
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="settings-foot">
          <div className="appearance">
            <div className="appearance-item">
              <span className="field-label">主题</span>
              <div className="segmented">
                <button
                  className={`seg ${cfg?.theme === 'dark' ? 'on' : ''}`}
                  onClick={() => void changeTheme('dark')}
                >
                  深色
                </button>
                <button
                  className={`seg ${cfg?.theme === 'light' ? 'on' : ''}`}
                  onClick={() => void changeTheme('light')}
                >
                  浅色
                </button>
              </div>
            </div>
            <div className="appearance-item">
              <span className="field-label">强调色</span>
              <div className="accents">
                {ACCENTS.map((a) => (
                  <button
                    key={a.id}
                    className={`accent-swatch ${cfg?.accent === a.id ? 'on' : ''}`}
                    style={{ background: a.color }}
                    title={a.id}
                    onClick={() => void changeAccent(a.id)}
                  />
                ))}
              </div>
            </div>
          </div>
          <button className="btn btn-ghost" onClick={close}>
            关闭
          </button>
        </div>
      </div>
    </div>
  )
}
