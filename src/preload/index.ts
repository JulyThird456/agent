import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type { AgentEvent, DesktopApi } from '../shared/types'

const api: DesktopApi = {
  getConfig: () => ipcRenderer.invoke('config:get'),
  saveConfig: (patch) => ipcRenderer.invoke('config:save', patch),
  deleteProvider: (id: string) => ipcRenderer.invoke('config:deleteProvider', id),
  newProviderId: () => ipcRenderer.invoke('config:newProviderId'),
  removeMcpServer: (id) => ipcRenderer.invoke('config:removeMcp', id),
  pickDirectory: () => ipcRenderer.invoke('dir:pick'),
  startAgent: (req) => ipcRenderer.invoke('agent:start', req),
  abortAgent: () => ipcRenderer.invoke('agent:abort'),
  respondPermission: (id, allow, always) => ipcRenderer.send('agent:permission', id, allow, always),
  testProvider: (id) => ipcRenderer.invoke('provider:test', id),
  fetchProviderModels: (id) => ipcRenderer.invoke('provider:fetchModels', id),
  onAgentEvent: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, event: AgentEvent): void => cb(event)
    ipcRenderer.on('agent:event', listener)
    return () => ipcRenderer.removeListener('agent:event', listener)
  },
  listSessions: () => ipcRenderer.invoke('sessions:list'),
  loadSession: (id) => ipcRenderer.invoke('sessions:load', id),
  saveSession: (data) => ipcRenderer.invoke('sessions:save', data),
  deleteSession: (id) => ipcRenderer.invoke('sessions:delete', id),
  renameSession: (id, title) => ipcRenderer.invoke('sessions:rename', id, title),
  saveTextFile: (defaultName, content) => ipcRenderer.invoke('file:saveText', defaultName, content),
  pickKnowledgeFiles: () => ipcRenderer.invoke('knowledge:pick'),
  pickKnowledgeDir: () => ipcRenderer.invoke('knowledge:pickDir'),
  knowledgeStats: (files) => ipcRenderer.invoke('knowledge:stats', files),
  knowledgeIndexInfo: () => ipcRenderer.invoke('knowledge:indexInfo'),
  rebuildKnowledgeIndex: () => ipcRenderer.invoke('knowledge:rebuild'),
  remoteStatus: () => ipcRenderer.invoke('remote:status'),
  toggleRemote: (enabled) => ipcRenderer.invoke('remote:toggle', enabled),
  resetRemoteToken: () => ipcRenderer.invoke('remote:resetToken')
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
