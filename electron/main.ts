import { app, BrowserWindow, shell, Menu, ipcMain, dialog, Tray, nativeImage, Notification, session } from 'electron';
import path from 'node:path';
import fs from 'node:fs';

const AUTH_PROTOCOL = 'vicpro';
const WINDOWS_AUTOSTART_ARG = '--vicpro-start-hidden';
// This app's incoming-call ringtone must work after Windows logs in and the main window is hidden.
if (process.platform === 'win32') app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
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
  showMainWindow();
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


function showMainWindow() {
  // A second-instance launch, tray click or protocol callback can reopen an already
  // running app. Recheck missing links on every foreground request, not only first boot.
  if (process.platform === 'win32' && app.isReady()) ensureWindowsShortcuts();
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  } else if (app.isReady()) {
    createWindow();
  }
}

function ensureWindowsShortcuts() {
  if (process.platform !== 'win32' || !app.isPackaged || !app.isReady()) return;
  const executable = app.getPath('exe');
  const shortcutOptions = {
    target: executable,
    cwd: path.dirname(executable),
    description: 'Open VicPro Phone',
    icon: executable,
    iconIndex: 0,
    appUserModelId: 'com.vicpro.phone'
  };
  const desktopShortcut = path.join(app.getPath('desktop'), 'VicPro Phone.lnk');
  const startMenuDirectory = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'VicPro Phone');
  const startMenuShortcut = path.join(startMenuDirectory, 'VicPro Phone.lnk');
  try {
    fs.mkdirSync(path.dirname(desktopShortcut), { recursive: true });
    fs.mkdirSync(startMenuDirectory, { recursive: true });
    for (const shortcutPath of [desktopShortcut, startMenuShortcut]) {
      // The installer creates these links. Avoid rewriting them on every launch.
      if (fs.existsSync(shortcutPath)) continue;
      const written = shell.writeShortcutLink(shortcutPath, 'create', shortcutOptions);
      if (!written) throw new Error('Windows refused to create ' + shortcutPath);
    }
    writeStartupLog('Windows shortcuts checked; missing shortcuts were created');
  } catch (error) {
    writeStartupLog('Could not repair Windows shortcuts', error);
  }
}

function getWindowsAutoStartSettings() {
  return app.getLoginItemSettings({ args: [WINDOWS_AUTOSTART_ARG] });
}

function configureDefaultWindowsAutoStart() {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  const markerPath = path.join(app.getPath('userData'), 'windows-auto-start-preference-set');
  try {
    // Set the default once. If a user later switches this off, preserve that preference across updates.
    if (!fs.existsSync(markerPath)) {
      app.setLoginItemSettings({ openAtLogin: true, args: [WINDOWS_AUTOSTART_ARG] });
      fs.mkdirSync(path.dirname(markerPath), { recursive: true });
      fs.writeFileSync(markerPath, 'enabled', 'utf8');
      writeStartupLog('Enabled automatic VicPro Phone startup for incoming calls');
    }
  } catch (error) {
    writeStartupLog('Could not configure automatic Windows startup', error);
  }
}

function setWindowsAutoStart(enabled: boolean) {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  try {
    app.setLoginItemSettings({ openAtLogin: enabled, args: [WINDOWS_AUTOSTART_ARG] });
    const markerPath = path.join(app.getPath('userData'), 'windows-auto-start-preference-set');
    fs.mkdirSync(path.dirname(markerPath), { recursive: true });
    fs.writeFileSync(markerPath, enabled ? 'enabled' : 'disabled', 'utf8');
    writeStartupLog('Automatic Windows startup ' + (enabled ? 'enabled' : 'disabled'));
  } catch (error) {
    writeStartupLog('Could not update automatic Windows startup', error);
  }
}

function createTray() {
  if (process.platform !== 'win32' || tray) return;
  const icon = nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAA5ElEQVR4nGPkEdP+zzCAgGkgLR91AAMDAwMLMYpcozaSbcHuZf545RnxJUJKLCbWITijgJqW4zMPqwOobTk+c4lKA+hgXb8yTrmgwrskmYURAoR8j89yYuTRzSc6BNANxuZTmBoYTUxokFUO4DKY1OAn2gHIvidkCbI8oegg2gG0BEQ5gJygJVbf0AiBUQeMOmBQOYDSuoBsBxBTwpFSYsIASdVxUOFdjAoHlzpiAUYIEGrDkVIXYAPo5pPVICG3aMYGsKYBQqFALsBmLs5ESG1H4DIPb7McBgasX0APMPRKQmoDAOCtTbd5tv/LAAAAAElFTkSuQmCC');
  tray = new Tray(icon.resize({ width: 16, height: 16 }));
  tray.setToolTip('VicPro Phone — running in the background');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open VicPro Phone', click: showMainWindow },
    { label: 'Start VicPro Phone when I sign in to Windows', type: 'checkbox', checked: getWindowsAutoStartSettings().openAtLogin, click: (item) => setWindowsAutoStart(item.checked) },
    { type: 'separator' },
    { label: 'Quit VicPro Phone', click: () => { isQuitting = true; app.quit(); } }
  ]));
  tray.on('double-click', showMainWindow);
}

function createWindow() {
  // Leave Chromium's built-in speech synthesis enabled. On Windows its speech
  // backend checks the newer OneCore voice registry before legacy SAPI voices,
  // so installed Narrator natural voices may appear in speechSynthesis.getVoices()
  // when Windows exposes them to desktop applications.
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
      sandbox: true,
      backgroundThrottling: false
    }
  });
  mainWindow = win;
  win.on('close', (event) => {
    if (process.platform === 'win32' && !isQuitting) {
      event.preventDefault();
      win.hide();
      writeStartupLog('Main window hidden to tray; incoming-call and message connection remains active');
    }
  });
  win.once('ready-to-show', () => {
    if (process.platform === 'win32' && app.isPackaged && process.argv.includes(WINDOWS_AUTOSTART_ARG)) {
      win.hide();
      writeStartupLog('VicPro Phone started with Windows and is running in the notification area');
    }
  });
  const windowCreatedAt = Date.now();
  win.webContents.on('dom-ready', () => writeStartupLog('Main document DOM ready after ' + (Date.now() - windowCreatedAt) + ' ms'));
  win.on('ready-to-show', () => writeStartupLog('Main window ready to display after ' + (Date.now() - windowCreatedAt) + ' ms'));
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (isMainFrame && errorCode !== -3) {
      writeStartupLog('Main document failed to load (' + errorCode + '): ' + errorDescription + ' — ' + validatedURL);
    }
  });
  win.webContents.on('did-finish-load', () => {
    writeStartupLog('Main document finished loading after ' + (Date.now() - windowCreatedAt) + ' ms');
    flushAuthCallbacks(win);
  });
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
    showMainWindow();
  });

  app.on('open-url', (event, url) => {
    event.preventDefault();
    deliverAuthCallback(url);
  });

  ipcMain.on('vicpro:show-window', () => showMainWindow());

  ipcMain.handle('vicpro:notify', (event, rawTitle: unknown, rawBody: unknown) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('Only the main VicPro Phone window can request desktop notifications.');
    }
    if (!Notification.isSupported()) return false;
    const title = typeof rawTitle === 'string' ? rawTitle.slice(0, 100) : 'VicPro Phone';
    const body = typeof rawBody === 'string' ? rawBody.slice(0, 500) : 'You have a new VicPro notification.';
    const notification = new Notification({ title, body, silent: false });
    notification.on('click', showMainWindow);
    notification.show();
    if (tray) {
      tray.setToolTip('VicPro Phone — new notification');
      setTimeout(() => {
        if (tray) tray.setToolTip('VicPro Phone — running in the background');
      }, 8000);
    }
    return true;
  });

  ipcMain.handle('vicpro:open-phone-dialer', async (event, rawPhone: unknown) => {
    if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
      throw new Error('Only the main VicPro Phone window may open the phone dialler.');
    }
    if (typeof rawPhone !== 'string' || !/^[+][1-9][0-9]{7,14}$/.test(rawPhone)) {
      throw new Error('Enter a valid international phone number before calling.');
    }
    await shell.openExternal('tel:' + rawPhone);
    return true;
  });

  ipcMain.handle('vicpro:open-external-auth', async (_event, rawUrl: unknown) => {
    if (typeof rawUrl !== 'string') throw new Error('A valid sign-in address is required.');
    const authUrl = new URL(rawUrl);
    if (authUrl.protocol !== 'https:' || authUrl.hostname !== 'xymfeqnmostkwfhdqufm.supabase.co' || !authUrl.pathname.startsWith('/auth/v1/authorize')) {
      throw new Error('Only the VicPro Phone Supabase sign-in page may be opened.');
    }
    await shell.openExternal(authUrl.toString());
    return true;
  });


  app.whenReady().then(() => {
    // Only the VicPro renderer may request microphone, camera or screen-capture access.
    // Windows still shows its own first-use microphone privacy prompt.
    const isTrustedVicProPage = (value: string) =>
      value.startsWith('file://') || value.startsWith('http://127.0.0.1:5173');
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const requestingUrl = details?.requestingUrl || webContents.getURL();
      const trusted = isTrustedVicProPage(requestingUrl);
      if (permission === 'media') {
        const requestedMedia = (details as unknown as { mediaTypes?: string[] } | undefined)?.mediaTypes || [];
        callback(trusted && requestedMedia.some((type: string) => type === 'audio' || type === 'video'));
        return;
      }
      if (permission === 'display-capture') {
        callback(trusted);
        return;
      }
      callback(false);
    });
    session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
      const requestingUrl = details?.requestingUrl || webContents?.getURL() || requestingOrigin || '';
      if (permission === 'media' || permission === 'display-capture') {
        return isTrustedVicProPage(requestingUrl);
      }
      return false;
    });

    void session.fromPartition('persist:vicpro-phone-test-account').clearStorageData().catch(error => writeStartupLog('Could not clear retired temporary test-account storage', error));
    app.setAppUserModelId('com.vicpro.phone');
    if (process.platform === 'win32' && app.isPackaged) {
      app.setAsDefaultProtocolClient(AUTH_PROTOCOL);
      configureDefaultWindowsAutoStart();
    }
    createAppMenu();
    const firstWindow = createWindow();
    // The first screen must become visible before tray and shortcut maintenance runs.
    firstWindow.once('ready-to-show', () => {
      // Repair only missing shortcuts after the window is visible; this is fast on normal launches.
      ensureWindowsShortcuts();
      // Tray creation is not needed for the first screen, so leave it until just after launch.
      setTimeout(() => createTray(), 1200);
    });
    app.on('activate', showMainWindow);
  }).catch((error) => {
    showStartupError('VicPro Phone could not start', error);
    app.quit();
  });

  app.on('before-quit', () => {
    isQuitting = true;
    writeStartupLog('VicPro Phone is shutting down');
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
