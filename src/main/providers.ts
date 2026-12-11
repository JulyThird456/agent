import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { randomUUID } from 'crypto'
import type {
  AppConfig,
  AppConfigView,
  KnowledgeConfig,
  McpServerEntry,
  McpServerView,
  ProviderConfig,
  ProviderSummary,
  RemoteConfig
} from '../shared/types'

const DEFAULT_PROVIDERS: ProviderConfig[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    kind: 'anthropic',
    baseUrl: 'https://api.deepseek.com/anthropic',
    apiKey: '',
    model: 'deepseek-flash',
    smallModel: 'deepseek-flash'
  },
  {
    id: 'siliconflow',
    name: '硅基流动 SiliconFlow',
    kind: 'anthropic',
    baseUrl: 'https://api.siliconflow.cn/v1',
    apiKey: '',
    model: 'deepseek-ai/DeepSeek-V3.2',
    smallModel: 'deepseek-ai/DeepSeek-V3.2'
  },
  {
    id: 'dashscope',
    name: '通义千问 DashScope',
    kind: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiKey: '',
    model: 'qwen-plus',
    smallModel: 'qwen-plus'
  }
]

function configPath(): string {
  return join(app.getPath('userData'), 'providers.json')
}

export function loadConfig(): AppConfig {
  const defaults: AppConfig = {
    activeProviderId: 'deepseek',
    workingDir: app.getPath('home'),
    autoApprove: false,
    theme: 'dark',
    accent: 'violet',
    effort: 'medium',
    knowledge: { enabled: false, files: [] },
    mcpServers: [],
    systemPrompt: '',
    remote: { enabled: false, token: '' },
    providers: DEFAULT_PROVIDERS
  }
  try {
    if (!existsSync(configPath())) return defaults
    const saved = JSON.parse(readFileSync(configPath(), 'utf-8')) as Partial<AppConfig>
    const providers = Array.isArray(saved.providers)
      ? DEFAULT_PROVIDERS.map((d) => {
          const s = saved.providers?.find((p) => p.id === d.id)
          if (!s) return d
          const merged: ProviderConfig = { ...d, ...s }
          merged.apiKey = typeof s.apiKey === 'string' ? s.apiKey : ''
          if (merged.id === 'deepseek' && merged.model === 'deepseek-chat') {
            merged.model = 'deepseek-flash'
          }
          if (merged.id === 'deepseek' && merged.smallModel === 'deepseek-chat') {
            merged.smallModel = 'deepseek-flash'
          }
          return merged
        }).concat(
          (saved.providers ?? [])
            .filter((p) => !DEFAULT_PROVIDERS.some((d) => d.id === p.id))
            .map((p) => ({ ...p, apiKey: typeof p.apiKey === 'string' ? p.apiKey : '', smallModel: p.smallModel || p.model }))
        )
      : DEFAULT_PROVIDERS
    return {
      activeProviderId:
        typeof saved.activeProviderId === 'string' &&
        providers.some((p) => p.id === saved.activeProviderId)
          ? saved.activeProviderId
          : providers[0].id,
      workingDir:
        typeof saved.workingDir === 'string' && existsSync(saved.workingDir)
          ? saved.workingDir
          : defaults.workingDir,
      autoApprove: saved.autoApprove === true,
      theme: saved.theme === 'light' ? 'light' : 'dark',
      accent: typeof saved.accent === 'string' && saved.accent ? saved.accent : 'violet',
      effort: saved.effort === 'low' || saved.effort === 'high' ? saved.effort : 'medium',
      knowledge: normalizeKnowledge(saved.knowledge),
      mcpServers: Array.isArray(saved.mcpServers) ? (saved.mcpServers as McpServerEntry[]) : [],
      systemPrompt: typeof saved.systemPrompt === 'string' ? saved.systemPrompt.slice(0, 4000) : '',
      remote: normalizeRemote(saved.remote),
      providers
    }
  } catch {
    return defaults
  }
}

export function saveConfig(cfg: AppConfig): void {
  const dir = app.getPath('userData')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  writeFileSync(configPath(), JSON.stringify(cfg, null, 2), 'utf-8')
}

function normalizeKnowledge(k: unknown): KnowledgeConfig {
  if (k && typeof k === 'object') {
    const kk = k as { enabled?: unknown; files?: unknown }
    return {
      enabled: kk.enabled === true,
      files: Array.isArray(kk.files) ? (kk.files.filter((f): f is string => typeof f === 'string') as string[]) : []
    }
  }
  return { enabled: false, files: [] }
}

function normalizeRemote(r: unknown): RemoteConfig {
  if (r && typeof r === 'object') {
    const rr = r as { enabled?: unknown; token?: unknown }
    const token = typeof rr.token === 'string' && rr.token ? rr.token : randomUUID().slice(0, 16)
    return { enabled: rr.enabled === true, token }
  }
  return { enabled: false, token: randomUUID().slice(0, 16) }
}

export function mergeConfig(patch: {
  activeProviderId?: string
  workingDir?: string
  autoApprove?: boolean
  theme?: 'dark' | 'light'
  accent?: string
  effort?: 'low' | 'medium' | 'high'
  knowledge?: KnowledgeConfig
  mcpServers?: McpServerEntry[]
  systemPrompt?: string
  remote?: RemoteConfig
  providers?: ProviderConfig[]
}): AppConfig {
  const cfg = loadConfig()
  if (patch.activeProviderId && cfg.providers.some((p) => p.id === patch.activeProviderId)) {
    cfg.activeProviderId = patch.activeProviderId
  }
  if (patch.workingDir && existsSync(patch.workingDir)) cfg.workingDir = patch.workingDir
  if (typeof patch.autoApprove === 'boolean') cfg.autoApprove = patch.autoApprove
  if (patch.theme === 'dark' || patch.theme === 'light') cfg.theme = patch.theme
  if (typeof patch.accent === 'string' && patch.accent) cfg.accent = patch.accent
  if (patch.effort === 'low' || patch.effort === 'medium' || patch.effort === 'high') {
    cfg.effort = patch.effort
  }
  if (typeof patch.systemPrompt === 'string') cfg.systemPrompt = patch.systemPrompt.slice(0, 4000)
  if (patch.remote) cfg.remote = normalizeRemote(patch.remote)
  if (patch.knowledge) cfg.knowledge = normalizeKnowledge(patch.knowledge)
  if (Array.isArray(patch.mcpServers)) {
    for (const m of patch.mcpServers) {
      const idx = cfg.mcpServers.findIndex((x) => x.id === m.id)
      if (m.headers === '__KEEP__') {
        m.headers = idx >= 0 ? cfg.mcpServers[idx].headers : undefined
      }
      if (idx >= 0) cfg.mcpServers[idx] = m
      else cfg.mcpServers.push(m)
    }
  }
  if (Array.isArray(patch.providers)) {
    for (const p of patch.providers) {
      const idx = cfg.providers.findIndex((x) => x.id === p.id)
      if (p.apiKey === '__KEEP__') {
        p.apiKey = idx >= 0 ? cfg.providers[idx].apiKey : ''
      }
      if (!p.models && idx >= 0) {
        p.models = cfg.providers[idx].models
      }
      if (idx >= 0) cfg.providers[idx] = p
      else cfg.providers.push(p)
    }
  }
  saveConfig(cfg)
  return cfg
}

export function deleteProvider(id: string): AppConfig {
  const cfg = loadConfig()
  if (cfg.providers.length <= 1) return cfg
  cfg.providers = cfg.providers.filter((p) => p.id !== id)
  if (cfg.activeProviderId === id) cfg.activeProviderId = cfg.providers[0].id
  saveConfig(cfg)
  return cfg
}

export function maskConfig(cfg: AppConfig): AppConfigView {
  const mask = (p: ProviderConfig): ProviderSummary => ({
    id: p.id,
    name: p.name,
    kind: p.kind,
    baseUrl: p.baseUrl,
    model: p.model,
    smallModel: p.smallModel,
    hasKey: p.apiKey.length > 0,
    keyHint: p.apiKey.length > 6 ? `${p.apiKey.slice(0, 3)}…${p.apiKey.slice(-4)}` : '',
    models: p.models
  })
  return {
    activeProviderId: cfg.activeProviderId,
    workingDir: cfg.workingDir,
    autoApprove: cfg.autoApprove,
    theme: cfg.theme,
    accent: cfg.accent,
    effort: cfg.effort,
    knowledge: cfg.knowledge,
    systemPrompt: cfg.systemPrompt,
    remote: cfg.remote,
    mcpServers: cfg.mcpServers.map((m): McpServerView => ({
      id: m.id,
      name: m.name,
      type: m.type,
      command: m.command,
      args: m.args,
      url: m.url,
      hasHeaders: !!m.headers,
      enabled: m.enabled
    })),
    providers: cfg.providers.map(mask)
  }
}

export function newProviderId(): string {
  return `custom-${randomUUID().slice(0, 8)}`
}

export async function fetchProviderModels(p: ProviderConfig): Promise<string[]> {
  const base = p.baseUrl.replace(/\/+$/, '')
  try {
    if (p.kind === 'anthropic') {
      const res = await fetch(`${base}/v1/models`, {
        headers: { authorization: `Bearer ${p.apiKey}`, 'anthropic-version': '2023-06-01' },
        signal: AbortSignal.timeout(15000)
      })
      if (!res.ok) return []
      const data = (await res.json()) as { data?: unknown[] }
      return [
        ...new Set(
          (data.data ?? [])
            .map((m) => (typeof m === 'string' ? m : (m as { id?: unknown })?.id))
            .filter((x): x is string => typeof x === 'string' && x.length > 0)
        )
      ]
    }
    const res = await fetch(`${base}/models`, {
      headers: { authorization: `Bearer ${p.apiKey}` },
      signal: AbortSignal.timeout(15000)
    })
    if (!res.ok) return []
    const data = (await res.json()) as { data?: unknown[] }
    return [
      ...new Set(
        (data.data ?? [])
          .map((m) => (typeof m === 'string' ? m : (m as { id?: unknown })?.id))
          .filter((x): x is string => typeof x === 'string' && x.length > 0)
      )
    ]
  } catch {
    return []
  }
}

export async function testProvider(p: ProviderConfig): Promise<{ ok: boolean; message: string }> {
  const base = p.baseUrl.replace(/\/+$/, '')
  try {
    if (p.kind === 'anthropic') {
      const res = await fetch(`${base}/v1/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${p.apiKey}`,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: p.model,
          max_tokens: 16,
          messages: [{ role: 'user', content: 'ping' }]
        }),
        signal: AbortSignal.timeout(20000)
      })
      if (!res.ok) return { ok: false, message: `HTTP ${res.status}: ${(await res.text()).slice(0, 300)}` }
      return { ok: true, message: '连接成功,Anthropic 兼容端点可用' }
    }
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${p.apiKey}` },
      body: JSON.stringify({
        model: p.model,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'ping' }]
      }),
      signal: AbortSignal.timeout(20000)
    })
    if (!res.ok) return { ok: false, message: `HTTP ${res.status}: ${(await res.text()).slice(0, 300)}` }
    return { ok: true, message: '连接成功,OpenAI 兼容端点可用' }
  } catch (err) {
    return { ok: false, message: `请求失败: ${err instanceof Error ? err.message : String(err)}` }
  }
}
