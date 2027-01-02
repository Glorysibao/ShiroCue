import { contextBridge, ipcRenderer } from 'electron'
import type { FlowAPI } from '../common/types'
const api: FlowAPI = {
  sharedSessions: (owner, archived, cursor) => ipcRenderer.invoke('flow:sharedSessions', owner, archived, cursor),
  sharedTurns: (owner, thread, cursor) => ipcRenderer.invoke('flow:sharedTurns', owner, thread, cursor),
  snapshot: () => ipcRenderer.invoke('flow:snapshot'),
  action: (action) => ipcRenderer.invoke('flow:action', action),
  detail: (id) => ipcRenderer.invoke('flow:detail', id),
  history: (offset, archived) => ipcRenderer.invoke('flow:history', offset, archived),
  pickAttachments: (remaining) => ipcRenderer.invoke('flow:pickAttachments', remaining),
  onTray: (cb) => {
    const listen = (_event: Electron.IpcRendererEvent, target: Parameters<typeof cb>[0]) => cb(target)
    ipcRenderer.on('flow:tray', listen)
    ipcRenderer.send('flow:trayReady')
    return () => {
      ipcRenderer.removeListener('flow:tray', listen)
    }
  },
  onChange: (cb) => {
    const listen = () => cb()
    ipcRenderer.on('flow:change', listen)
    return () => {
      ipcRenderer.removeListener('flow:change', listen)
    }
  },
}
contextBridge.exposeInMainWorld('flow', api)
