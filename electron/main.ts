import { app, BrowserWindow, shell, Menu, ipcMain } from 'electron';
import path from 'node:path';

let testAccountWindow: BrowserWindow | null = null;

function configureExternalLinks(win: BrowserWindow) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:')) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1380,
    height: 900,
    minWidth: 980,
    minHeight: 680,
    backgroundColor: '#0b1020',
    title: 'VicPro Phone',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  if (app.isPackaged) win.loadFile(path.join(__dirname, '../dist/index.html'));
  else win.loadURL('http://127.0.0.1:5173');
  configureExternalLinks(win);
  return win;
}

function createAppMenu() {
  const template: Electron.MenuItemConstructorOptions[] = [
    { label: 'File', submenu: [{ role: 'quit', label: 'Exit VicPro Phone' }] },
    { label: 'View', submenu: [
      { role: 'zoomIn', label: 'Zoom in' },
      { role: 'zoomOut', label: 'Zoom out' },
      { role: 'resetZoom', label: 'Reset zoom' },
      { type: 'separator' },
      { role: 'togglefullscreen', label: 'Toggle full screen' }
    ] },
    { label: 'Help', submenu: [
      { label: 'Accessibility guide', click: () => shell.openExternal('https://github.com/victorbett225-ai/victorkiplagat937-art-Vicpro-Phone/blob/main/docs/ACCESSIBILITY.md') },
      { label: 'Project on GitHub', click: () => shell.openExternal('https://github.com/victorbett225-ai/victorkiplagat937-art-Vicpro-Phone') }
    ] }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

ipcMain.handle('vicpro:open-test-account', async (_event, targetId: unknown) => {
  if (typeof targetId !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{2,31}$/.test(targetId)) {
    throw new Error('A valid public VicPro ID is required to open the test account.');
  }
  if (testAccountWindow && !testAccountWindow.isDestroyed()) {
    testAccountWindow.focus();
    return { opened: true, reused: true };
  }
  testAccountWindow = new BrowserWindow({
    width: 1120,
    height: 820,
    minWidth: 850,
    minHeight: 650,
    title: 'VicPro Phone — Second Test Account',
    backgroundColor: '#0b1020',
    webPreferences: {
      partition: 'persist:vicpro-phone-test-account',
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  configureExternalLinks(testAccountWindow);
  testAccountWindow.on('closed', () => { testAccountWindow = null; });
  if (app.isPackaged) {
    await testAccountWindow.loadFile(path.join(__dirname, '../dist/index.html'), {
      query: { testAccount: '1', target: targetId }
    });
  } else {
    await testAccountWindow.loadURL('http://127.0.0.1:5173/?testAccount=1&target=' + encodeURIComponent(targetId));
  }
  return { opened: true, reused: false };
});

app.whenReady().then(() => {
  createAppMenu();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
