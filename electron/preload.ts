import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('vicpro', {
  platform: process.platform,
  version: '0.6.11',
  openExternalAuth: (url: string) => ipcRenderer.invoke('vicpro:open-external-auth', url),
  openPhoneDialer: (phone: string) => ipcRenderer.invoke('vicpro:open-phone-dialer', phone),
  showMainWindow: () => ipcRenderer.send('vicpro:show-window'),
  showSystemNotification: (title: string, body: string) => ipcRenderer.invoke('vicpro:notify', title, body),
  onAuthCallback: (callback: (url: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, url: string) => callback(url);
    ipcRenderer.on('vicpro:auth-callback', listener);
    ipcRenderer.send('vicpro:auth-ready');
    return () => ipcRenderer.removeListener('vicpro:auth-callback', listener);
  }
});
