import { app, BrowserWindow, shell, Menu, ipcMain, dialog } from 'electron';
import path from 'node:path';
import fs from 'node:fs';

const AUTH_PROTOCOL = 'vicpro';
let mainWindow: BrowserWindow | null = null;
let testAccountWindow: BrowserWindow | null = null;
const pendingAuthCallbacks: string[] = [];
let authRendererReady = false;

function writeStartupLog(label: string, error?: unknown) {
  const details = error === undefined ? '' : error instanceof Error ? error.stack || error.message : String(error);
  const line = `[${new Date().toISOString()}] ${label}: ${details}\n`;
  try {
    const logDirectory = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(logDirectory, { recursive: true });
    fs.appendFileSync(path.join(logDirectory, 'startup.log'), line, 'utf8');
  } catch (logError) {
    console.error(line, logError);
  }
}

function showStartupError(title: string, error: unknown) {
  writeStartupLog(title, error);
  const logPath = path.join(app.getPath('userData'), 'logs', 'startup.log');
  const details = error instanceof Error ? error.message : String(error);
  dialog.showErrorBox(title, `${details}\n\nA diagnostic log was saved to:\n${logPath}`);
}

process.on('uncaughtException', (error) => {
  showStartupError('VicPro Phone encountered a startup error', error);
  app.quit();
});
process.on('unhandledRejection', (reason) => {
  writeStartupLog('Unhandled promise rejection', reason);
});

function isVicProAuthUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'vicpro:' && parsed.hostname === 'auth' && parsed.pathname === '/callback';
  } catch {
    return false;
  }
}

function deliverAuthCallback(value: string) {
  if (!isVicProAuthUrl(value)) return;
  pendingAuthCallbacks.push(value);
  if (authRendererReady && mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) {
    flushAuthCallbacks(mainWindow);
  }
  mainWindow?.focus();
}

function flushAuthCallbacks(win: BrowserWindow) {
  if (win.isDestroyed() || win.webContents.isLoading() || !authRendererReady) return;
  while (pendingAuthCallbacks.length) {
    win.webContents.send('vicpro:auth-callback', pendingAuthCallbacks.shift());
  }
}

function configureExternalLinks(win: BrowserWindow) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:')) void shell.openExternal(url);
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
  mainWindow = win;
  win.webContents.on('did-finish-load', () => flushAuthCallbacks(win));
  win.webContents.on('render-process-gone', (_event, details) => {
    writeStartupLog('Renderer process exited', details);
    if (!win.isDestroyed()) {
      dialog.showErrorBox(
        'VicPro Phone display stopped',
        'The app window stopped responding. Close and reopen VicPro Phone. A diagnostic log was saved in the app data folder.'
      );
    }
  });
  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
      authRendererReady = false;
    }
  });
  const loadTask = app.isPackaged
    ? win.loadFile(path.join(__dirname, '../dist/index.html'))
    : win.loadURL('http://127.0.0.1:5173');
  void loadTask.catch((error) => {
    showStartupError('VicPro Phone could not open its main window', error);
  });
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
      { label: 'Accessibility guide', click: () => void shell.openExternal('https://github.com/victorbett225-ai/victorkiplagat937-art-Vicpro-Phone/blob/main/docs/ACCESSIBILITY.md') },
      { label: 'One-computer test guide', click: () => void shell.openExternal('https://github.com/victorbett225-ai/victorkiplagat937-art-Vicpro-Phone/blob/main/docs/ONE_COMPUTER_TEST.md') },
      { label: 'Project on GitHub', click: () => void shell.openExternal('https://github.com/victorbett225-ai/victorkiplagat937-art-Vicpro-Phone') }
    ] }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  ipcMain.on('vicpro:auth-ready', (event) => {
    if (mainWindow && event.sender.id === mainWindow.webContents.id) {
      authRendererReady = true;
      flushAuthCallbacks(mainWindow);
    }
  });

  const startupAuthUrl = process.argv.find((arg) => isVicProAuthUrl(arg));
  if (startupAuthUrl) pendingAuthCallbacks.push(startupAuthUrl);

  app.on('second-instance', (_event, commandLine) => {
    const authUrl = commandLine.find((arg) => isVicProAuthUrl(arg));
    if (authUrl) deliverAuthCallback(authUrl);
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    } else if (app.isReady()) {
      createWindow();
    }
  });

  app.on('open-url', (event, url) => {
    event.preventDefault();
    deliverAuthCallback(url);
  });

  ipcMain.handle('vicpro:open-test-account', async (_event, targetId: unknown) => {
    if (typeof targetId !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{2,31}$/.test(targetId)) {
      throw new Error('A valid public VicPro ID is required to open the test account.');
    }
    if (testAccountWindow && !testAccountWindow.isDestroyed()) {
      testAccountWindow.show();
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
    app.setAppUserModelId('com.vicpro.phone');
    if (process.platform === 'win32' && app.isPackaged) {
      app.setAsDefaultProtocolClient(AUTH_PROTOCOL);
    }
    createAppMenu();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  }).catch((error) => {
    showStartupError('VicPro Phone could not start', error);
    app.quit();
  });

  app.on('before-quit', () => {
    writeStartupLog('VicPro Phone is shutting down');
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
