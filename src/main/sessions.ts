import { app } from 'electron'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { SessionData, SessionMeta } from '../shared/types'

function sessionsDir(): string {
  return join(app.getPath('userData'), 'sessions')
}

function validId(id: string): boolean {
  return /^[a-zA-Z0-9-]{1,64}$/.test(id)
}

export function listSessions(): SessionMeta[] {
  try {
    if (!existsSync(sessionsDir())) return []
    const metas: SessionMeta[] = []
    for (const f of readdirSync(sessionsDir())) {
      if (!f.endsWith('.json')) continue
      try {
        const d = JSON.parse(readFileSync(join(sessionsDir(), f), 'utf-8')) as SessionData
        if (validId(d.id)) metas.push({ id: d.id, title: d.title || '新会话', updatedAt: d.updatedAt || 0 })
      } catch {
        /* skip broken file */
      }
    }
    return metas.sort((a, b) => b.updatedAt - a.updatedAt)
  } catch {
    return []
  }
}

export function loadSession(id: string): SessionData | null {
  if (!validId(id)) return null
  try {
    const file = join(sessionsDir(), `${id}.json`)
    if (!existsSync(file)) return null
    return JSON.parse(readFileSync(file, 'utf-8')) as SessionData
  } catch {
    return null
  }
}

export function saveSession(data: SessionData): void {
  if (!validId(data.id)) return
  const dir = sessionsDir()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const existing = loadSession(data.id)
  const record: SessionData = {
    ...data,
    createdAt: existing?.createdAt ?? Date.now(),
    updatedAt: Date.now()
  }
  writeFileSync(join(dir, `${data.id}.json`), JSON.stringify(record, null, 2), 'utf-8')
}

export function deleteSession(id: string): void {
  if (!validId(id)) return
  rmSync(join(sessionsDir(), `${id}.json`), { force: true })
}

export function renameSession(id: string, title: string): void {
  const data = loadSession(id)
  if (!data) return
  data.title = title.slice(0, 80)
  data.titleLocked = true
  saveSession(data)
}
