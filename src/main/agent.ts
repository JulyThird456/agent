import { query } from '@anthropic-ai/claude-agent-sdk'
import type { McpServerConfig, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { randomUUID } from 'crypto'
import { bridge } from './bridge'
import { retrieve } from './knowledge'
import type {
  AgentEvent,
  EffortLevel,
  McpServerEntry,
  ProviderConfig,
  ReplayMessage
} from '../shared/types'

interface PendingPermission {
  id: string
  resolve: (allow: boolean) => void
}

function stringifyContent(content: unknown): { text: string; isError: boolean } {
  if (typeof content === 'string') return { text: content, isError: false }
  if (Array.isArray(content)) {
    const texts: string[] = []
    let isError = false
    for (const c of content) {
      if (c && typeof c === 'object') {
        if (c.type === 'text' && typeof c.text === 'string') texts.push(c.text)
        if (c.type === 'image') texts.push('[图片输出]')
        if (c.is_error) isError = true
      } else if (c != null) {
        texts.push(String(c))
      }
    }
    return { text: texts.join('\n'), isError }
  }
  return { text: JSON.stringify(content), isError: false }
}

function buildPrompt(
  history: ReplayMessage[],
  prompt: string,
  images: { mediaType: string; data: string }[]
): AsyncIterable<SDKUserMessage> {
  async function* gen(): AsyncGenerator<SDKUserMessage> {
    for (const m of history) {
      const content = m.content.map((b) => {
        if (b.type === 'text') return { type: 'text' as const, text: b.text }
        if (b.type === 'tool_use') {
          return {
            type: 'tool_use' as const,
            id: b.id,
            name: b.name,
            input: (b.input ?? {}) as Record<string, unknown>
          }
        }
        return { type: 'tool_result' as const, tool_use_id: b.toolUseId, content: b.content, is_error: b.isError }
      })
      yield { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null }
    }
    const imageBlocks = images.map((img) => ({
      type: 'image' as const,
      source: {
        type: 'base64' as const,
        media_type: img.mediaType as 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp',
        data: img.data
      }
    }))
    const content = [...imageBlocks, { type: 'text' as const, text: prompt }] as SDKUserMessage['message']['content']
    yield {
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null
    }
  }
  return gen()
}

function buildMcpServers(entries: McpServerEntry[]): Record<string, McpServerConfig> {
  const out: Record<string, McpServerConfig> = {}
  for (const s of entries) {
    if (!s.enabled || !s.name) continue
    if (s.type === 'stdio') {
      if (!s.command) continue
      out[s.name] = {
        type: 'stdio',
        command: s.command,
        args: s.args ? s.args.split(/\s+/).filter(Boolean) : undefined
      }
    } else {
      if (!s.url) continue
      let headers: Record<string, string> | undefined
      if (s.headers) {
        try {
          const parsed = JSON.parse(s.headers) as unknown
          if (parsed && typeof parsed === 'object') headers = parsed as Record<string, string>
        } catch {
          headers = undefined
        }
      }
      out[s.name] = { type: s.type, url: s.url, headers } as McpServerConfig
    }
  }
  return out
}

function buildKnowledgePrompt(chunks: { name: string; text: string }[]): string {
  if (chunks.length === 0) return ''
  return [
    '以下是知识库中与当前问题最相关的内容片段,回答时优先参考并注明来源文件名:',
    ...chunks.map((c) => `【${c.name}】\n${c.text}`)
  ].join('\n\n---\n\n')
}

export class AgentManager {
  private abortCtrl: AbortController | null = null
  private active = false
  private pending: Map<string, PendingPermission> = new Map()
  private sessionAutoApprove = false
  private sessionId = ''

  constructor(private send: (e: AgentEvent) => void) {}

  get running(): boolean {
    return this.active
  }

  async start(
    prompt: string,
    history: ReplayMessage[],
    images: { mediaType: string; data: string }[],
    provider: ProviderConfig,
    workingDir: string,
    autoApprove: boolean,
    effort: EffortLevel,
    knowledgeFiles: string[],
    mcpServers: McpServerEntry[],
    systemPrompt: string,
    embedApiKey: string
  ): Promise<void> {
    if (this.active) return
    this.active = true
    this.abortCtrl = new AbortController()
    this.sessionAutoApprove = autoApprove
    this.sessionId = randomUUID()

    const baseUrl = provider.kind === 'openai' ? bridge.start(provider) : provider.baseUrl
    const mcp = buildMcpServers(mcpServers)

    let knowledgePrompt = systemPrompt.trim()
    if (knowledgeFiles.length > 0) {
      try {
        const { chunks } = await retrieve(prompt, knowledgeFiles, embedApiKey)
        const kbText = buildKnowledgePrompt(chunks)
        knowledgePrompt = [knowledgePrompt, kbText].filter(Boolean).join('\n\n')
      } catch {
        /* 知识库检索失败不影响对话 */
      }
    }

    const sendEvent = (e: AgentEvent): void => {
      try {
        this.send(e)
      } catch {
        /* renderer gone */
      }
    }

    try {
      const q = query({
        prompt: buildPrompt(history, prompt, images),
        options: {
          cwd: workingDir,
          abortController: this.abortCtrl,
          includePartialMessages: true,
          permissionMode: 'default',
          maxTurns: 100,
          settingSources: [],
          ...(knowledgePrompt ? { appendSystemPrompt: knowledgePrompt } : {}),
          ...(Object.keys(mcp).length > 0 ? { mcpServers: mcp } : {}),
          env: {
            ...process.env,
            ANTHROPIC_BASE_URL: baseUrl,
            ANTHROPIC_AUTH_TOKEN: provider.apiKey,
            ANTHROPIC_API_KEY: provider.apiKey,
            ANTHROPIC_MODEL: provider.model,
            ANTHROPIC_SMALL_FAST_MODEL: provider.smallModel,
            ANTHROPIC_DEFAULT_OPUS_MODEL: provider.model,
            ANTHROPIC_DEFAULT_SONNET_MODEL: provider.model,
            ANTHROPIC_DEFAULT_HAIKU_MODEL: provider.smallModel,
            CLAUDE_CODE_EFFORT_LEVEL: effort,
            CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1'
          },
          canUseTool: async (toolName, input) => {
            if (this.sessionAutoApprove) {
              return { behavior: 'allow', updatedInput: input }
            }
            return await new Promise<
              { behavior: 'allow'; updatedInput?: Record<string, unknown> } | { behavior: 'deny'; message: string }
            >(
              (resolve) => {
                const id = randomUUID()
                this.pending.set(id, {
                  id,
                  resolve: (allow) =>
                    resolve(
                      allow
                        ? { behavior: 'allow', updatedInput: input }
                        : { behavior: 'deny', message: '用户在桌面端拒绝了该操作' }
                    )
                })
                sendEvent({ type: 'permission-request', id, toolName, input })
              }
            )
          }
        }
      })

      for await (const msg of q) {
        switch (msg.type) {
          case 'system': {
            if (msg.subtype === 'init') {
              sendEvent({ type: 'system', sessionId: this.sessionId, text: `会话已启动 · 模型 ${provider.model}` })
            }
            break
          }
          case 'assistant': {
            const blocks: (
              | { kind: 'text'; text: string }
              | { kind: 'tool'; id: string; name: string; input: unknown }
            )[] = []
            for (const b of msg.message?.content ?? []) {
              if (typeof b !== 'object' || b === null) continue
              if (b.type === 'text' && typeof b.text === 'string') {
                blocks.push({ kind: 'text', text: b.text })
              } else if (b.type === 'tool_use' && 'id' in b && 'name' in b && 'input' in b) {
                blocks.push({ kind: 'tool', id: b.id, name: b.name, input: b.input })
              }
            }
            if (blocks.length > 0) sendEvent({ type: 'assistant', sessionId: this.sessionId, blocks })
            break
          }
          case 'stream_event': {
            const ev = msg.event as {
              type?: string
              content_block?: { type?: string; id?: string; name?: string }
              delta?: { type?: string; text?: string; partial_json?: string }
            } | null
            if (!ev || typeof ev !== 'object') break
            if (ev.type === 'content_block_start') {
              const cb = ev.content_block
              if (cb?.type === 'text') {
                sendEvent({ type: 'stream-text-start', sessionId: this.sessionId })
              } else if (cb?.type === 'tool_use' && typeof cb.id === 'string') {
                sendEvent({ type: 'stream-tool-start', sessionId: this.sessionId, id: cb.id, name: cb.name ?? '' })
              }
            } else if (ev.type === 'content_block_delta') {
              if (ev.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') {
                sendEvent({ type: 'stream-text-delta', sessionId: this.sessionId, text: ev.delta.text })
              } else if (ev.delta?.type === 'input_json_delta' && typeof ev.delta.partial_json === 'string') {
                sendEvent({ type: 'stream-tool-delta', sessionId: this.sessionId, partialJson: ev.delta.partial_json })
              }
            }
            break
          }
          case 'user': {
            const content = msg.message?.content ?? []
            const list = Array.isArray(content) ? content : [content]
            for (const b of list) {
              if (typeof b !== 'object' || b === null || b.type !== 'tool_result') continue
              const { text, isError } = stringifyContent(b.content)
              sendEvent({
                type: 'tool-result',
                sessionId: this.sessionId,
                result: {
                  toolUseId: typeof b.tool_use_id === 'string' ? b.tool_use_id : '',
                  content: text,
                  isError: isError || b.is_error === true
                }
              })
            }
            break
          }
          case 'result': {
            sendEvent({
              type: 'done',
              sessionId: this.sessionId,
              ok: msg.subtype === 'success',
              text: 'result' in msg && typeof msg.result === 'string' ? msg.result : '',
              costUsd: 'total_cost_usd' in msg && typeof msg.total_cost_usd === 'number' ? msg.total_cost_usd : undefined,
              durationMs: 'duration_ms' in msg && typeof msg.duration_ms === 'number' ? msg.duration_ms : 0
            })
            break
          }
          default:
            break
        }
      }
    } catch (err) {
      const aborted = err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message))
      if (aborted) {
        sendEvent({ type: 'system', sessionId: this.sessionId, text: '已停止' })
      } else {
        sendEvent({
          type: 'error',
          sessionId: this.sessionId,
          message: err instanceof Error ? err.message : String(err)
        })
        sendEvent({ type: 'done', sessionId: this.sessionId, ok: false, text: '', durationMs: 0 })
      }
    } finally {
      for (const p of this.pending.values()) p.resolve(false)
      this.pending.clear()
      this.abortCtrl = null
      this.active = false
    }
  }

  respondPermission(id: string, allow: boolean, always: boolean): void {
    if (always) this.sessionAutoApprove = true
    const p = this.pending.get(id)
    if (p) {
      this.pending.delete(id)
      p.resolve(allow)
    }
  }

  abort(): void {
    this.abortCtrl?.abort()
  }
}
