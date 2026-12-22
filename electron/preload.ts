import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('vicpro', {
  platform: process.platform,
  version: '0.1.0',
  openTestAccount: (publicId: string) => ipcRenderer.invoke('vicpro:open-test-account', publicId)
});
