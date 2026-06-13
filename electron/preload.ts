import { contextBridge, ipcRenderer } from 'electron';
import type { DanmuMessage } from './types';

const api = {
  getAppState: () => ipcRenderer.invoke('app:get-state'),
  setTheme: (theme: 'system' | 'light' | 'dark') => ipcRenderer.invoke('app:set-theme', theme),
  setNotifyDanmu: (enabled: boolean) => ipcRenderer.invoke('app:set-notify-danmu', enabled),
  openWindow: () => ipcRenderer.invoke('app:open-window'),
  quit: () => ipcRenderer.invoke('app:quit'),

  getLoginQr: () => ipcRenderer.invoke('auth:get-login-qr'),
  pollLoginQr: (key: string) => ipcRenderer.invoke('auth:poll-login-qr', key),
  logout: () => ipcRenderer.invoke('auth:logout'),
  refreshUser: () => ipcRenderer.invoke('user:refresh'),

  getPartitions: () => ipcRenderer.invoke('live:get-partitions'),
  updateTitle: (title: string) => ipcRenderer.invoke('live:update-title', title),
  updateArea: (areaId: string) => ipcRenderer.invoke('live:update-area', areaId),
  startLive: (payload: { title: string; areaId: string }) => ipcRenderer.invoke('live:start', payload),
  stopLive: () => ipcRenderer.invoke('live:stop'),

  startDanmu: () => ipcRenderer.invoke('danmu:start'),
  stopDanmu: () => ipcRenderer.invoke('danmu:stop'),
  sendDanmu: (message: string) => ipcRenderer.invoke('danmu:send', message),

  onDanmuMessage: (callback: (message: DanmuMessage) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, message: DanmuMessage) => callback(message);
    ipcRenderer.on('danmu:message', handler);
    return () => ipcRenderer.removeListener('danmu:message', handler);
  },
  onStateChanged: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('app:state-changed', handler);
    return () => ipcRenderer.removeListener('app:state-changed', handler);
  }
};

contextBridge.exposeInMainWorld('biliLive', api);

export type BiliLiveApi = typeof api;
