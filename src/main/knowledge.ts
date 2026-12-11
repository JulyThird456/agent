import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'fs'
import { basename, extname, join } from 'path'

const TEXT_EXT = new Set([
  '.md', '.txt', '.json', '.js', '.ts', '.tsx', '.jsx', '.py', '.java', '.go', '.rs',
  '.c', '.cpp', '.h', '.hpp', '.css', '.scss', '.html', '.vue', '.yml', '.yaml',
  '.toml', '.ini', '.sh', '.bat', '.ps1', '.sql', '.csv', '.xml', '.log', '.conf'
])

export const MAX_FILE = 2 * 1024 * 1024
const MAX_CHUNKS_TOTAL = 4000
const CHUNK_SIZE = 500
const CHUNK_OVERLAP = 60
const EMBED_MODEL = 'BAAI/bge-m3'
const EMBED_BASE = 'https://api.siliconflow.cn/v1'
const EMBED_BATCH = 16
const TOP_K = 8

interface IndexEntry {
  path: string
  mtimeMs: number
  size: number
  chunks: { text: string; vector?: number[] }[]
}

interface KnowledgeIndex {
  version: number
  entries: IndexEntry[]
}

export interface IndexInfo {
  chunks: number
  mode: 'vector' | 'keyword'
  outdated: boolean
}

function indexPath(): string {
  return join(app.getPath('userData'), 'knowledge-index.json')
}

function loadIndex(): KnowledgeIndex {
  try {
    if (!existsSync(indexPath())) return { version: 1, entries: [] }
    const data = JSON.parse(readFileSync(indexPath(), 'utf-8')) as KnowledgeIndex
    if (data.version !== 1) return { version: 1, entries: [] }
    return data
  } catch {
    return { version: 1, entries: [] }
  }
}

function saveIndex(index: KnowledgeIndex): void {
  const dir = app.getPath('userData')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  writeFileSync(indexPath(), JSON.stringify(index), 'utf-8')
}

function eligible(path: string): boolean {
  try {
    const st = statSync(path)
    if (!st.isFile() || st.size === 0 || st.size > MAX_FILE) return false
    const ext = extname(path).toLowerCase()
    return !ext || TEXT_EXT.has(ext)
  } catch {
    return false
  }
}

export function walk(dir: string, acc: string[], depth: number): void {
  if (depth > 6) return
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const e of entries) {
    const p = join(dir, e)
    try {
      const st = statSync(p)
      if (st.isDirectory()) walk(p, acc, depth + 1)
      else if (eligible(p)) acc.push(p)
    } catch {
      /* skip */
    }
  }
}

export function collectDirFiles(dir: string): string[] {
  const acc: string[] = []
  walk(dir, acc, 0)
  return acc.slice(0, 100)
}

export function knowledgeStats(files: string[]): { files: number; bytes: number } {
  let count = 0
  let bytes = 0
  for (const f of files) {
    try {
      if (!eligible(f)) continue
      const size = statSync(f).size
      bytes += size
      count += 1
    } catch {
      /* skip */
    }
  }
  return { files: count, bytes }
}

export function chunkText(text: string, size = CHUNK_SIZE, overlap = CHUNK_OVERLAP): string[] {
  const clean = text.replace(/\r\n/g, '\n')
  const chunks: string[] = []
  let start = 0
  while (start < clean.length) {
    let end = Math.min(start + size, clean.length)
    if (end < clean.length) {
      const winStart = Math.max(start, end - 150)
      const window = clean.slice(winStart, end)
      const breaks = [...window.matchAll(/[。！？!?]\n|\n\n|\n/g)]
      if (breaks.length > 0) {
        const last = breaks[breaks.length - 1]
        const abs = winStart + last.index + last[0].length
        if (abs > start + size * 0.4) end = abs
      }
    }
    const piece = clean.slice(start, end).trim()
    if (piece) chunks.push(piece)
    if (end >= clean.length) break
    start = Math.max(end - overlap, start + 1)
  }
  return chunks
}

async function embed(texts: string[], apiKey: string): Promise<number[][] | null> {
  const all: number[][] = []
  for (let i = 0; i < texts.length; i += EMBED_BATCH) {
    const batch = texts.slice(i, i + EMBED_BATCH)
    try {
      const res = await fetch(`${EMBED_BASE}/embeddings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model: EMBED_MODEL, input: batch }),
        signal: AbortSignal.timeout(60000)
      })
      if (!res.ok) return null
      const data = (await res.json()) as { data?: { embedding?: number[] }[] }
      const vecs = (data.data ?? []).map((d) => d.embedding).filter((v): v is number[] => Array.isArray(v))
      if (vecs.length !== batch.length) return null
      all.push(...vecs)
    } catch {
      return null
    }
  }
  return all
}

function cosine(a: number[], b: number[]): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  if (na === 0 || nb === 0) return 0
  return dot / (Math.sqrt(na) * Math.sqrt(nb))
}

function tokenize(text: string): Set<string> {
  const tokens = new Set<string>()
  for (const m of text.toLowerCase().matchAll(/[\u4e00-\u9fa5]{1,2}|[a-z0-9_]{2,}/g)) {
    tokens.add(m[0])
  }
  return tokens
}

function keywordScore(query: string, text: string): number {
  const qt = tokenize(query)
  if (qt.size === 0) return 0
  const tt = tokenize(text)
  let hit = 0
  for (const t of qt) if (tt.has(t)) hit += 1
  return hit / qt.size
}

export function keywordSearch(query: string, files: string[], topK = TOP_K): { name: string; text: string }[] {
  const scored: { name: string; text: string; score: number }[] = []
  for (const f of files) {
    try {
      if (!eligible(f)) continue
      const text = readFileSync(f, 'utf-8')
      for (const c of chunkText(text)) {
        scored.push({ name: basename(f), text: c, score: keywordScore(query, c) })
      }
    } catch {
      /* skip */
    }
  }
  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map(({ name, text }) => ({ name, text }))
}

export async function rebuildIndex(files: string[], apiKey: string): Promise<{ ok: boolean; chunks: number; mode: 'vector' | 'keyword' }> {
  const index: KnowledgeIndex = { version: 1, entries: [] }
  let total = 0
  for (const f of files) {
    if (total >= MAX_CHUNKS_TOTAL) break
    try {
      if (!eligible(f)) continue
      const st = statSync(f)
      const text = readFileSync(f, 'utf-8')
      const chunks = chunkText(text)
      const entry: IndexEntry = { path: f, mtimeMs: st.mtimeMs, size: st.size, chunks: chunks.map((c) => ({ text: c })) }
      index.entries.push(entry)
      total += chunks.length
    } catch {
      /* skip */
    }
  }
  if (total === 0) {
    saveIndex(index)
    return { ok: true, chunks: 0, mode: 'keyword' }
  }
  if (apiKey) {
    const allTexts = index.entries.flatMap((e) => e.chunks.map((c) => c.text))
    const vectors = await embed(allTexts, apiKey)
    if (vectors && vectors.length === allTexts.length) {
      let i = 0
      for (const e of index.entries) {
        for (const c of e.chunks) {
          c.vector = vectors[i++]
        }
      }
      saveIndex(index)
      return { ok: true, chunks: total, mode: 'vector' }
    }
  }
  saveIndex(index)
  return { ok: true, chunks: total, mode: 'keyword' }
}

export function indexInfo(files: string[]): IndexInfo {
  const index = loadIndex()
  const indexed = new Map(index.entries.map((e) => [e.path, e]))
  let chunks = 0
  let hasVector = false
  let outdated = false
  for (const f of files) {
    const e = indexed.get(f)
    if (!e) {
      outdated = true
      continue
    }
    try {
      const st = statSync(f)
      if (st.mtimeMs !== e.mtimeMs || st.size !== e.size) outdated = true
    } catch {
      outdated = true
    }
    chunks += e.chunks.length
    if (e.chunks.some((c) => c.vector)) hasVector = true
  }
  return { chunks, mode: hasVector ? 'vector' : 'keyword', outdated }
}

export async function retrieve(
  query: string,
  files: string[],
  apiKey: string
): Promise<{ chunks: { name: string; text: string }[]; mode: 'vector' | 'keyword' }> {
  const info = indexInfo(files)
  if (info.outdated || info.chunks === 0 || info.mode !== 'vector' || !apiKey) {
    return { chunks: keywordSearch(query, files), mode: 'keyword' }
  }
  try {
    const qv = await embed([query], apiKey)
    if (!qv) return { chunks: keywordSearch(query, files), mode: 'keyword' }
    const index = loadIndex()
    const scored: { name: string; text: string; score: number }[] = []
    for (const e of index.entries) {
      if (!files.includes(e.path)) continue
      for (const c of e.chunks) {
        if (!c.vector) continue
        scored.push({ name: basename(e.path), text: c.text, score: cosine(qv[0], c.vector) })
      }
    }
    const top = scored
      .sort((a, b) => b.score - a.score)
      .slice(0, TOP_K)
      .map(({ name, text }) => ({ name, text }))
    return { chunks: top, mode: 'vector' }
  } catch {
    return { chunks: keywordSearch(query, files), mode: 'keyword' }
  }
}
