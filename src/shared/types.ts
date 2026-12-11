export type ProviderKind = 'anthropic' | 'openai'

export interface ProviderConfig {
  id: string
  name: string
  kind: ProviderKind
  baseUrl: string
  apiKey: string
  model: string
  smallModel: string
  models?: string[]
}

export type ThemeMode = 'dark' | 'light'

export type EffortLevel = 'low' | 'medium' | 'high'

export interface KnowledgeConfig {
  enabled: boolean
  files: string[]
}

export interface McpServerEntry {
  id: string
  name: string
  type: 'stdio' | 'sse' | 'http'
  command?: string
  args?: string
  url?: string
  headers?: string
  enabled: boolean
}

export interface McpServerView {
  id: string
  name: string
  type: 'stdio' | 'sse' | 'http'
  command?: string
  args?: string
  url?: string
  hasHeaders: boolean
  enabled: boolean
}

export interface RemoteConfig {
  enabled: boolean
  token: string
}

export interface AppConfig {
  activeProviderId: string
  workingDir: string
  autoApprove: boolean
  theme: ThemeMode
  accent: string
  effort: EffortLevel
  knowledge: KnowledgeConfig
  mcpServers: McpServerEntry[]
  systemPrompt: string
  remote: RemoteConfig
  providers: ProviderConfig[]
}

export interface ProviderSummary {
  id: string
  name: string
  kind: ProviderKind
  baseUrl: string
  model: string
  smallModel: string
  hasKey: boolean
  keyHint: string
  models?: string[]
}

export interface AppConfigView {
  activeProviderId: string
  workingDir: string
  autoApprove: boolean
  theme: ThemeMode
  accent: string
  effort: EffortLevel
  knowledge: KnowledgeConfig
  mcpServers: McpServerView[]
  systemPrompt: string
  remote: RemoteConfig
  providers: ProviderSummary[]
}

export interface ConfigPatch {
  activeProviderId?: string
  workingDir?: string
  autoApprove?: boolean
  theme?: ThemeMode
  accent?: string
  effort?: EffortLevel
  knowledge?: KnowledgeConfig
  mcpServers?: McpServerEntry[]
  systemPrompt?: string
  remote?: RemoteConfig
  providers?: ProviderConfig[]
}

export type AssistantBlock =
  | { kind: 'text'; text: string }
  | { kind: 'tool'; id: string; name: string; input: unknown }

export interface ToolResultBlock {
  toolUseId: string
  content: string
  isError: boolean
}

export type AgentEvent =
  | { type: 'system'; sessionId: string; text: string }
  | { type: 'assistant'; sessionId: string; blocks: AssistantBlock[] }
  | { type: 'stream-text-start'; sessionId: string }
  | { type: 'stream-text-delta'; sessionId: string; text: string }
  | { type: 'stream-tool-start'; sessionId: string; id: string; name: string }
  | { type: 'stream-tool-delta'; sessionId: string; partialJson: string }
  | { type: 'tool-result'; sessionId: string; result: ToolResultBlock }
  | { type: 'permission-request'; id: string; toolName: string; input: unknown }
  | { type: 'done'; sessionId: string; ok: boolean; text: string; costUsd?: number; durationMs: number }
  | { type: 'error'; sessionId: string; message: string }

export interface TestResult {
  ok: boolean
  message: string
}

export interface UiToolBlock {
  kind: 'tool'
  id: string
  name: string
  input: unknown
  rawInput?: string
  status: 'running' | 'done' | 'error'
  result?: string
}

export type UiBlock = { kind: 'text'; text: string } | UiToolBlock

export interface UiItem {
  id: string
  kind: 'user' | 'system' | 'assistant' | 'error'
  text?: string
  blocks?: UiBlock[]
  streaming?: boolean
}

export interface RunStatus {
  running: boolean
  ok?: boolean
  doneText?: string
  costUsd?: number
  durationMs?: number
}

export interface SessionMeta {
  id: string
  title: string
  updatedAt: number
}

export interface SessionData {
  id: string
  title: string
  titleLocked?: boolean
  items: UiItem[]
  run: RunStatus
  createdAt: number
  updatedAt: number
}

export type ReplayBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId: string; content: string; isError: boolean }

export interface ReplayMessage {
  role: 'user' | 'assistant'
  content: ReplayBlock[]
}

export interface AgentStartRequest {
  prompt: string
  history: ReplayMessage[]
  images: { mediaType: string; data: string }[]
}

export interface DesktopApi {
  getConfig(): Promise<AppConfigView>
  saveConfig(patch: ConfigPatch): Promise<AppConfigView>
  deleteProvider(id: string): Promise<AppConfigView>
  newProviderId(): Promise<string>
  removeMcpServer(id: string): Promise<AppConfigView>
  pickDirectory(): Promise<string | null>
  startAgent(req: AgentStartRequest): Promise<{ ok: boolean; error?: string }>
  abortAgent(): Promise<void>
  respondPermission(id: string, allow: boolean, always: boolean): void
  testProvider(id: string): Promise<TestResult>
  fetchProviderModels(id: string): Promise<{ ok: boolean; message: string; models: string[] }>
  onAgentEvent(cb: (e: AgentEvent) => void): () => void
  listSessions(): Promise<SessionMeta[]>
  loadSession(id: string): Promise<SessionData | null>
  saveSession(data: SessionData): Promise<void>
  deleteSession(id: string): Promise<SessionMeta[]>
  renameSession(id: string, title: string): Promise<SessionMeta[]>
  saveTextFile(defaultName: string, content: string): Promise<string | null>
  pickKnowledgeFiles(): Promise<string[]>
  pickKnowledgeDir(): Promise<string[]>
  knowledgeStats(files: string[]): Promise<{ files: number; bytes: number }>
  knowledgeIndexInfo(): Promise<{ chunks: number; mode: 'vector' | 'keyword'; outdated: boolean }>
  rebuildKnowledgeIndex(): Promise<{ ok: boolean; chunks: number; mode: 'vector' | 'keyword' }>
  remoteStatus(): Promise<{ enabled: boolean; url: string | null }>
  toggleRemote(enabled: boolean): Promise<{ enabled: boolean; url: string | null }>
  resetRemoteToken(): Promise<{ enabled: boolean; url: string | null }>
}
