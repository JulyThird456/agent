import { createServer } from 'http'
import type { IncomingMessage, ServerResponse, Server } from 'http'
import type { ProviderConfig } from '../shared/types'

interface ToolCallAcc {
  index: number
  id: string
  name: string
  args: string
  started: boolean
  anthropicIndex: number
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) })
  res.end(data)
}

function sse(res: ServerResponse): void {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    'x-accel-buffering': 'no'
  })
  res.flushHeaders()
}

function sseEvent(res: ServerResponse, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
}

function mapSystem(sys: unknown): string | null {
  if (typeof sys === 'string') return sys
  if (Array.isArray(sys)) {
    const parts = sys
      .map((b) => (b && typeof b === 'object' && b.type === 'text' && typeof b.text === 'string' ? b.text : ''))
      .filter(Boolean)
    return parts.length > 0 ? parts.join('\n') : null
  }
  return null
}

function contentToText(c: unknown): string {
  if (typeof c === 'string') return c
  if (Array.isArray(c)) {
    return c
      .map((p) => (p && typeof p === 'object' && p.type === 'text' && typeof p.text === 'string' ? p.text : ''))
      .filter(Boolean)
      .join('\n')
  }
  try {
    return JSON.stringify(c ?? '')
  } catch {
    return String(c ?? '')
  }
}

function mapMessages(msgs: unknown[]): unknown[] {
  const out: unknown[] = []
  for (const raw of msgs) {
    if (!raw || typeof raw !== 'object') continue
    const m = raw as Record<string, unknown>
    const role = m.role
    const content = m.content
    if (typeof content === 'string') {
      out.push({ role, content })
      continue
    }
    if (!Array.isArray(content)) continue
    const texts: string[] = []
    const toolUses: unknown[] = []
    const toolResults: unknown[] = []
    const images: string[] = []
    for (const b of content) {
      if (!b || typeof b !== 'object') continue
      if (b.type === 'text' && typeof b.text === 'string') texts.push(b.text)
      else if (b.type === 'tool_use') toolUses.push(b)
      else if (b.type === 'tool_result') toolResults.push(b)
      else if (b.type === 'image' && b.source) {
        const s = b.source as Record<string, unknown>
        if (typeof s.media_type === 'string' && typeof s.data === 'string') {
          images.push(`data:${s.media_type};base64,${s.data}`)
        }
      }
    }
    if (role === 'assistant') {
      const text = texts.join('\n')
      if (toolUses.length > 0) {
        out.push({
          role: 'assistant',
          content: text || null,
          tool_calls: toolUses.map((raw) => {
            const t = raw as Record<string, unknown>
            return {
              id: t.id,
              type: 'function',
              function: {
                name: t.name,
                arguments: typeof t.input === 'string' ? t.input : JSON.stringify(t.input ?? {})
              }
            }
          })
        })
      } else if (text) {
        out.push({ role: 'assistant', content: text })
      }
    } else if (role === 'user') {
      if (images.length > 0) {
        out.push({
          role: 'user',
          content: [
            ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
            ...(texts.length > 0 ? [{ type: 'text', text: texts.join('\n') }] : [])
          ]
        })
      } else if (texts.length > 0) {
        out.push({ role: 'user', content: texts.join('\n') })
      }
      for (const raw of toolResults) {
        const t = raw as Record<string, unknown>
        out.push({ role: 'tool', tool_call_id: t.tool_use_id ?? '', content: contentToText(t.content) })
      }
    }
  }
  return out
}

function mapTools(tools: unknown): unknown[] | undefined {
  if (!Array.isArray(tools)) return undefined
  const out: unknown[] = []
  for (const t of tools) {
    if (!t || typeof t !== 'object') continue
    const tool = t as Record<string, unknown>
    if (tool.type && tool.type !== 'custom') continue
    out.push({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description ?? '',
        parameters: tool.input_schema ?? { type: 'object', properties: {} }
      }
    })
  }
  return out.length > 0 ? out : undefined
}

function mapToolChoice(tc: unknown): unknown {
  if (tc && typeof tc === 'object') {
    const choice = tc as Record<string, unknown>
    if (choice.type === 'auto') return 'auto'
    if (choice.type === 'any') return 'required'
    if (choice.type === 'tool' && typeof choice.name === 'string') {
      return { type: 'function', function: { name: choice.name } }
    }
  }
  return 'auto'
}

function mapStopReason(finish: string): string {
  switch (finish) {
    case 'tool_calls':
      return 'tool_use'
    case 'length':
      return 'max_tokens'
    case 'stop':
    default:
      return 'end_turn'
  }
}

function parseArgs(args: string): unknown {
  if (!args) return {}
  try {
    return JSON.parse(args)
  } catch {
    return { raw: args }
  }
}

export class ProtocolBridge {
  private provider: ProviderConfig | null = null
  private server: Server | null = null
  private port = 8787

  get url(): string | null {
    return this.server ? `http://127.0.0.1:${this.port}` : null
  }

  start(provider: ProviderConfig): string {
    if (this.server) {
      this.provider = provider
      return this.url as string
    }
    const server = createServer((req, res) => {
      void this.handle(req, res)
    })
    server.on('error', () => {
      if (this.server === server) {
        this.port += 1
        if (this.port > 8790) this.server = null
        else server.listen(this.port, '127.0.0.1')
      }
    })
    this.server = server
    this.provider = provider
    server.listen(this.port, '127.0.0.1')
    return this.url as string
  }

  stop(): void {
    this.server?.close()
    this.server = null
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = req.url ?? ''
    if (req.method === 'GET' && url.startsWith('/v1/models')) {
      json(res, 200, { data: [], has_more: false, first_id: null, last_id: null })
      return
    }
    if (req.method === 'POST' && url.includes('count_tokens')) {
      await this.handleCountTokens(req, res)
      return
    }
    if (req.method === 'POST' && url.startsWith('/v1/messages')) {
      await this.handleMessages(req, res)
      return
    }
    json(res, 404, { type: 'error', error: { type: 'not_found_error', message: `bridge: unknown route ${req.method} ${url}` } })
  }

  private readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      let data = ''
      req.on('data', (chunk) => {
        data += chunk
        if (data.length > 50 * 1024 * 1024) {
          reject(new Error('bridge: request body too large'))
          req.destroy()
        }
      })
      req.on('end', () => {
        try {
          resolve(JSON.parse(data || '{}') as Record<string, unknown>)
        } catch (e) {
          reject(e)
        }
      })
      req.on('error', reject)
    })
  }

  private upstreamBase(): string {
    return (this.provider?.baseUrl ?? '').replace(/\/+$/, '')
  }

  private async handleCountTokens(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const body = await this.readBody(req)
      const raw = JSON.stringify(body)
      const tokens = Math.max(1, Math.ceil(raw.length / 4))
      json(res, 200, { input_tokens: tokens })
    } catch (e) {
      json(res, 400, { type: 'error', error: { type: 'invalid_request_error', message: String(e) } })
    }
  }

  private async handleMessages(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let body: Record<string, unknown>
    try {
      body = await this.readBody(req)
    } catch (e) {
      json(res, 400, { type: 'error', error: { type: 'invalid_request_error', message: String(e) } })
      return
    }
    const stream = body.stream === true
    const model = this.provider?.model || (body.model as string) || ''
    const system = mapSystem(body.system)
    const messages = mapMessages((body.messages as unknown[]) ?? [])
    const upstreamBody: Record<string, unknown> = {
      model,
      messages: system ? [{ role: 'system', content: system }, ...messages] : messages,
      stream
    }
    if (typeof body.max_tokens === 'number') upstreamBody.max_tokens = body.max_tokens
    if (typeof body.temperature === 'number') upstreamBody.temperature = body.temperature
    if (typeof body.top_p === 'number') upstreamBody.top_p = body.top_p
    if (Array.isArray(body.stop_sequences) && body.stop_sequences.length > 0) upstreamBody.stop = body.stop_sequences
    const tools = mapTools(body.tools)
    if (tools) {
      upstreamBody.tools = tools
      upstreamBody.tool_choice = mapToolChoice(body.tool_choice)
    }

    let upstream: Response
    try {
      upstream = await fetch(`${this.upstreamBase()}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.provider?.apiKey ?? ''}`
        },
        body: JSON.stringify(upstreamBody),
        signal: AbortSignal.timeout(600000)
      })
    } catch (e) {
      json(res, 502, {
        type: 'error',
        error: { type: 'api_error', message: `bridge: 上游请求失败: ${e instanceof Error ? e.message : String(e)}` }
      })
      return
    }

    if (!upstream.ok || !upstream.body) {
      const text = await upstream.text().catch(() => '')
      json(res, upstream.status, {
        type: 'error',
        error: { type: 'api_error', message: `bridge: 上游返回 HTTP ${upstream.status}: ${text.slice(0, 500)}` }
      })
      return
    }

    if (stream) {
      await this.streamResponse(res, model, upstream.body)
    } else {
      await this.plainResponse(res, model, upstream.body)
    }
  }

  private async plainResponse(res: ServerResponse, model: string, body: ReadableStream<Uint8Array>): Promise<void> {
    try {
      const text = await new Response(body).text()
      const data = JSON.parse(text)
      const choice = data?.choices?.[0]
      const msg = choice?.message ?? {}
      const content: unknown[] = []
      if (typeof msg.content === 'string' && msg.content.length > 0) {
        content.push({ type: 'text', text: msg.content })
      }
      for (const tc of msg.tool_calls ?? []) {
        content.push({
          type: 'tool_use',
          id: tc.id ?? `call_${content.length}`,
          name: tc.function?.name ?? 'unknown',
          input: parseArgs(tc.function?.arguments ?? '')
        })
      }
      const finish = typeof choice?.finish_reason === 'string' ? choice.finish_reason : 'stop'
      const hasToolUse = content.some((c) => !!c && typeof c === 'object' && (c as Record<string, unknown>).type === 'tool_use')
      json(res, 200, {
        id: data.id ?? `msg_${Date.now()}`,
        type: 'message',
        role: 'assistant',
        model: data.model ?? model,
        content,
        stop_reason: hasToolUse ? 'tool_use' : mapStopReason(finish),
        stop_sequence: null,
        usage: {
          input_tokens: data.usage?.prompt_tokens ?? 0,
          output_tokens: data.usage?.completion_tokens ?? 0
        }
      })
    } catch (e) {
      json(res, 502, {
        type: 'error',
        error: { type: 'api_error', message: `bridge: 解析上游响应失败: ${e instanceof Error ? e.message : String(e)}` }
      })
    }
  }

  private async streamResponse(res: ServerResponse, model: string, body: ReadableStream<Uint8Array>): Promise<void> {
    sse(res)
    const msgId = `msg_${Date.now()}`
    sseEvent(res, 'message_start', {
      type: 'message_start',
      message: {
        id: msgId,
        type: 'message',
        role: 'assistant',
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 0, output_tokens: 0 }
      }
    })

    const reader = body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let finishReason = ''
    let textOpen = false
    let textIndex = -1
    let nextBlockIdx = 0
    const toolBlocks = new Map<number, ToolCallAcc>()
    let usageOut = 0

    const closeAll = (): void => {
      if (textOpen) {
        sseEvent(res, 'content_block_stop', { type: 'content_block_stop', index: textIndex })
        textOpen = false
      }
      for (const [, blk] of toolBlocks) {
        if (blk.started) sseEvent(res, 'content_block_stop', { type: 'content_block_stop', index: blk.anthropicIndex })
      }
    }

    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed.startsWith('data:')) continue
          const payload = trimmed.slice(5).trim()
          if (payload === '[DONE]') continue
          let chunk: Record<string, unknown>
          try {
            chunk = JSON.parse(payload) as Record<string, unknown>
          } catch {
            continue
          }
          if (chunk.error) {
            const err = chunk.error as Record<string, unknown>
            sseEvent(res, 'error', {
              type: 'error',
              error: { type: 'api_error', message: `bridge: 上游流式错误: ${String(err.message ?? JSON.stringify(chunk.error))}` }
            })
            continue
          }
          if (chunk.usage) {
            const u = chunk.usage as Record<string, unknown>
            if (typeof u.completion_tokens === 'number') usageOut = u.completion_tokens
          }
          const choice = (chunk.choices as unknown[])?.[0] as Record<string, unknown> | undefined
          if (!choice) continue
          const delta = (choice.delta ?? {}) as Record<string, unknown>
          if (typeof delta.content === 'string' && delta.content.length > 0) {
            if (!textOpen) {
              textIndex = nextBlockIdx++
              sseEvent(res, 'content_block_start', { type: 'content_block_start', index: textIndex, content_block: { type: 'text', text: '' } })
              textOpen = true
            }
            sseEvent(res, 'content_block_delta', {
              type: 'content_block_delta',
              index: textIndex,
              delta: { type: 'text_delta', text: delta.content }
            })
          }
          const toolCalls = (delta.tool_calls as unknown[] | undefined) ?? []
          for (const rawTc of toolCalls) {
            const tc = rawTc as Record<string, unknown>
            const idx = typeof tc.index === 'number' ? tc.index : 0
            let blk = toolBlocks.get(idx)
            if (!blk) {
              blk = { index: idx, id: '', name: '', args: '', started: false, anthropicIndex: nextBlockIdx++ }
              toolBlocks.set(idx, blk)
            }
            const fn = (tc.function ?? {}) as Record<string, unknown>
            if (typeof tc.id === 'string' && tc.id) blk.id = tc.id
            if (typeof fn.name === 'string' && fn.name) blk.name = fn.name
            if (typeof fn.arguments === 'string') blk.args += fn.arguments
            if (!blk.started) {
              const name = blk.name || `tool_${idx}`
              blk.name = name
              sseEvent(res, 'content_block_start', {
                type: 'content_block_start',
                index: blk.anthropicIndex,
                content_block: { type: 'tool_use', id: blk.id || `call_${idx}_${msgId}`, name, input: {} }
              })
              blk.started = true
            }
            if (typeof fn.arguments === 'string' && fn.arguments) {
              sseEvent(res, 'content_block_delta', {
                type: 'content_block_delta',
                index: blk.anthropicIndex,
                delta: { type: 'input_json_delta', partial_json: fn.arguments }
              })
            }
          }
          if (typeof choice.finish_reason === 'string' && choice.finish_reason) finishReason = choice.finish_reason
        }
      }
    } catch (e) {
      sseEvent(res, 'error', {
        type: 'error',
        error: { type: 'api_error', message: `bridge: 流式读取中断: ${e instanceof Error ? e.message : String(e)}` }
      })
    }

    closeAll()
    sseEvent(res, 'message_delta', {
      type: 'message_delta',
      delta: {
        stop_reason: mapStopReason(finishReason || 'stop'),
        stop_sequence: null
      },
      usage: usageOut > 0 ? { output_tokens: usageOut } : undefined
    })
    sseEvent(res, 'message_stop', { type: 'message_stop' })
    res.end()
  }
}

export const bridge = new ProtocolBridge()
