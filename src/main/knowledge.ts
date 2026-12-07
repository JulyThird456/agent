import { readdirSync, readFileSync, statSync } from 'fs'
import { basename, extname, join } from 'path'

const TEXT_EXT = new Set([
  '.md', '.txt', '.json', '.js', '.ts', '.tsx', '.jsx', '.py', '.java', '.go', '.rs',
  '.c', '.cpp', '.h', '.hpp', '.css', '.scss', '.html', '.vue', '.yml', '.yaml',
  '.toml', '.ini', '.sh', '.bat', '.ps1', '.sql', '.csv', '.xml', '.log', '.conf'
])

export const MAX_FILE = 2 * 1024 * 1024
export const MAX_CHUNK = 500 * 1024
export const MAX_TOTAL = 3 * 1024 * 1024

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

function walk(dir: string, acc: string[], depth: number): void {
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

export interface KnowledgeChunk {
  name: string
  content: string
}

export function readKnowledge(files: string[]): KnowledgeChunk[] {
  const out: KnowledgeChunk[] = []
  let total = 0
  for (const f of files) {
    try {
      if (!eligible(f)) continue
      let content = readFileSync(f, 'utf-8')
      if (content.length > MAX_CHUNK) content = content.slice(0, MAX_CHUNK) + '\n…(内容过长已截断)'
      if (total + content.length > MAX_TOTAL) break
      total += content.length
      out.push({ name: basename(f), content })
    } catch {
      /* skip unreadable file */
    }
  }
  return out
}

export function knowledgeStats(files: string[]): { files: number; bytes: number } {
  let count = 0
  let bytes = 0
  for (const f of files) {
    try {
      if (!eligible(f)) continue
      const size = statSync(f).size
      if (bytes + size > MAX_TOTAL) break
      bytes += size
      count += 1
    } catch {
      /* skip */
    }
  }
  return { files: count, bytes }
}
