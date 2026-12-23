import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('vicpro', {
  platform: process.platform,
  version: '0.4.0',
  openTestAccount: (publicId: string) => ipcRenderer.invoke('vicpro:open-test-account', publicId),
  openExternalAuth: (url: string) => ipcRenderer.invoke('vicpro:open-external-auth', url),
  showMainWindow: () => ipcRenderer.send('vicpro:show-window'),
  onAuthCallback: (callback: (url: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, url: string) => callback(url);
    ipcRenderer.on('vicpro:auth-callback', listener);
    ipcRenderer.send('vicpro:auth-ready');
    return () => ipcRenderer.removeListener('vicpro:auth-callback', listener);
  }
});
