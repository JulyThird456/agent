import { app, shell, BrowserWindow, ipcMain, dialog } from 'electron'
import { join } from 'path'
import { writeFileSync } from 'fs'
import { randomUUID } from 'crypto'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { AgentManager } from './agent'
import { bridge } from './bridge'
import { deleteProvider, fetchProviderModels, loadConfig, maskConfig, mergeConfig, newProviderId, saveConfig, testProvider } from './providers'
import { deleteSession, listSessions, loadSession, renameSession, saveSession } from './sessions'
import { collectDirFiles, indexInfo, knowledgeStats, rebuildIndex } from './knowledge'
import { remote } from './remote'
import type { AgentEvent, ProviderConfig, ReplayMessage, SessionData } from '../shared/types'

let agentManager: AgentManager

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#17191b',
    title: 'Agent 桌面版',
    icon,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function registerIpc(): void {
  const broadcast = (e: AgentEvent): void => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send('agent:event', e)
    }
    remote.push(e)
  }
  agentManager = new AgentManager(broadcast)

  const startAgentFlow = async (
    prompt: string,
    history: ReplayMessage[],
    images: { mediaType: string; data: string }[]
  ): Promise<{ ok: boolean; error?: string }> => {
    if (agentManager.running) return { ok: false, error: '已有会话在运行' }
    const cfg = loadConfig()
    const provider: ProviderConfig | undefined = cfg.providers.find((p) => p.id === cfg.activeProviderId)
    if (!provider) return { ok: false, error: '未选择有效的模型 provider,请先到设置里配置' }
    if (!provider.apiKey) return { ok: false, error: `${provider.name} 还没填 API Key,请先到设置里配置` }
    const knowledgeFiles = cfg.knowledge.enabled ? cfg.knowledge.files : []
    const embedKey = cfg.providers.find((p) => p.id === 'siliconflow')?.apiKey ?? ''
    const mirror: ReplayMessage[] = [
      ...history,
      {
        role: 'user',
        content: [
          ...images.map((img) => ({
            type: 'text' as const,
            text: `[图片:${img.mediaType}]`
          })),
          { type: 'text' as const, text: prompt }
        ].filter((b) => !(b.type === 'text' && b.text === ''))
      }
    ]
    remote.setHistory(mirror)
    void agentManager.start(
      prompt,
      history,
      images,
      provider,
      cfg.workingDir,
      cfg.autoApprove,
      cfg.effort,
      knowledgeFiles,
      cfg.mcpServers,
      cfg.systemPrompt,
      embedKey
    )
    return { ok: true }
  }

  remote.setHandlers({
    getState: () => {
      const cfg = loadConfig()
      const provider = cfg.providers.find((p) => p.id === cfg.activeProviderId)
      return {
        running: agentManager.running,
        provider: provider?.name ?? '',
        model: provider?.model ?? '',
        history: remote.getHistory()
      }
    },
    send: (prompt) => startAgentFlow(prompt, remote.getHistory(), []),
    abort: () => agentManager.abort(),
    permission: (id, allow, always) => agentManager.respondPermission(id, allow, always)
  })

  const startRemoteIfEnabled = (): { enabled: boolean; url: string | null } => {
    const cfg = loadConfig()
    if (cfg.remote.enabled && cfg.remote.token) {
      remote.start(cfg.remote.token)
    } else {
      remote.stop()
    }
    return { enabled: cfg.remote.enabled, url: remote.url }
  }

  ipcMain.handle('remote:status', () => startRemoteIfEnabled())

  ipcMain.handle('remote:toggle', (_e, enabled: boolean) => {
    const cfg = loadConfig()
    cfg.remote.enabled = enabled === true
    saveConfig(cfg)
    return startRemoteIfEnabled()
  })

  ipcMain.handle('remote:resetToken', () => {
    const cfg = loadConfig()
    cfg.remote.token = randomUUID().slice(0, 16)
    saveConfig(cfg)
    return startRemoteIfEnabled()
  })

  ipcMain.handle('config:get', () => maskConfig(loadConfig()))

  ipcMain.handle('config:save', (_e, patch) => {
    const cfg = mergeConfig(patch ?? {})
    return maskConfig(cfg)
  })

  ipcMain.handle('config:deleteProvider', (_e, id: string) => {
    const cfg = deleteProvider(id)
    return maskConfig(cfg)
  })

  ipcMain.handle('config:newProviderId', () => newProviderId())

  ipcMain.handle('config:removeMcp', (_e, id: string) => {
    const cfg = loadConfig()
    cfg.mcpServers = cfg.mcpServers.filter((m) => m.id !== id)
    saveConfig(cfg)
    return maskConfig(cfg)
  })

  ipcMain.handle('dir:pick', async () => {
    const res = await dialog.showOpenDialog({
      title: '选择工作目录',
      properties: ['openDirectory']
    })
    return res.canceled ? null : res.filePaths[0]
  })

  ipcMain.handle('provider:test', async (_e, id: string) => {
    const cfg = loadConfig()
    const p = cfg.providers.find((x) => x.id === id)
    if (!p) return { ok: false, message: '未找到该 provider' }
    return testProvider(p)
  })

  ipcMain.handle('provider:fetchModels', async (_e, id: string) => {
    const cfg = loadConfig()
    const p = cfg.providers.find((x) => x.id === id)
    if (!p) return { ok: false, message: '未找到该 provider', models: [] }
    if (!p.apiKey) return { ok: false, message: '该 provider 未填 API Key', models: [] }
    const models = await fetchProviderModels(p)
    if (models.length === 0) {
      return { ok: false, message: '该端点不支持模型列表查询,请在设置里手动填写模型名', models: [] }
    }
    p.models = models
    saveConfig(cfg)
    return { ok: true, message: `识别到 ${models.length} 个模型`, models }
  })

  ipcMain.handle('agent:start', (_e, req: { prompt: string; history: unknown[]; images?: unknown[] }) => {
    const prompt = typeof req?.prompt === 'string' ? req.prompt : ''
    if (!prompt.trim()) return { ok: false, error: '内容为空' }
    const history = Array.isArray(req?.history) ? (req.history as ReplayMessage[]) : []
    const images = (Array.isArray(req?.images) ? req.images : []).filter(
      (i): i is { mediaType: string; data: string } =>
        !!i &&
        typeof (i as { mediaType?: unknown }).mediaType === 'string' &&
        typeof (i as { data?: unknown }).data === 'string' &&
        (i as { data: string }).data.length < 15 * 1024 * 1024
    )
    return startAgentFlow(prompt, history, images)
  })

  ipcMain.handle('agent:abort', () => {
    agentManager.abort()
  })

  ipcMain.on('agent:permission', (_e, id: string, allow: boolean, always: boolean) => {
    agentManager.respondPermission(id, allow, always)
  })

  ipcMain.handle('sessions:list', () => listSessions())
  ipcMain.handle('sessions:load', (_e, id: string) => loadSession(id))
  ipcMain.handle('sessions:save', (_e, data: SessionData) => {
    saveSession(data)
  })
  ipcMain.handle('sessions:delete', (_e, id: string) => {
    deleteSession(id)
    return listSessions()
  })

  ipcMain.handle('sessions:rename', (_e, id: string, title: string) => {
    if (typeof title === 'string' && title.trim()) renameSession(id, title.trim())
    return listSessions()
  })

  startRemoteIfEnabled()

  ipcMain.handle('file:saveText', async (_e, defaultName: string, content: string) => {
    const res = await dialog.showSaveDialog({
      title: '导出',
      defaultPath: defaultName,
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    })
    if (res.canceled || !res.filePath) return null
    writeFileSync(res.filePath, content, 'utf-8')
    return res.filePath
  })

  ipcMain.handle('knowledge:pick', async () => {
    const res = await dialog.showOpenDialog({
      title: '选择知识库文件',
      properties: ['openFile', 'multiSelections']
    })
    return res.canceled ? [] : res.filePaths
  })

  ipcMain.handle('knowledge:pickDir', async () => {
    const res = await dialog.showOpenDialog({
      title: '选择知识库文件夹',
      properties: ['openDirectory']
    })
    if (res.canceled || !res.filePaths[0]) return []
    return collectDirFiles(res.filePaths[0])
  })

  ipcMain.handle('knowledge:stats', (_e, files: string[]) => {
    return knowledgeStats(Array.isArray(files) ? files : [])
  })

  ipcMain.handle('knowledge:indexInfo', () => {
    const cfg = loadConfig()
    return indexInfo(cfg.knowledge.files)
  })

  ipcMain.handle('knowledge:rebuild', async () => {
    const cfg = loadConfig()
    const embedKey = cfg.providers.find((p) => p.id === 'siliconflow')?.apiKey ?? ''
    return rebuildIndex(cfg.knowledge.files, embedKey)
  })
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.agent-desktop')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  registerIpc()
  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  agentManager?.abort()
  bridge.stop()
})
