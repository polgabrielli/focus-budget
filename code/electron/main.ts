import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  app,
  clipboard,
  ipcMain,
  nativeImage,
  powerMonitor,
  protocol,
  safeStorage,
  shell,
} from 'electron';
import {
  type Commitment,
  type DesktopLockState,
  type DesktopPrefs,
  type Reminder,
} from '../src/types';
import { GoogleCalendarSyncService } from './calendar/googleCalendarSync';
import { GoogleOAuthManager } from './calendar/googleOAuth';
import {
  type IncomingSyncBridgeRequest,
  type IncomingSyncBridgeResponse,
} from './preload';
import { ensureLocalTlsBundle } from './security/localCa';
import { DesktopVault } from './security/vault';
import { type DesktopMergeHookResult, LanSyncServer } from './sync/lanSyncServer';

const APP_ORIGIN = 'app://focus-budget';
const IS_DEV = !app.isPackaged && Boolean(process.env.VITE_DEV_SERVER_URL);

const ALLOWED_EXTERNAL_HOSTS = new Set([
  'accounts.google.com',
  'calendar.google.com',
  'console.cloud.google.com',
  'myaccount.google.com',
]);

const DEFAULT_PREFS: DesktopPrefs = {
  lanServerMode: 'always',
  minimizeToTray: true,
  startWithWindows: false,
  includeCommitmentsInCalendar: true,
  autoLockMinutes: 0,
};

// Register secure custom protocol BEFORE app is ready (avoids file:// origin weaknesses)
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let isLocked = false;
let prefs: DesktopPrefs = { ...DEFAULT_PREFS };

let vault!: DesktopVault;
let syncServer!: LanSyncServer;
let oauthManager!: GoogleOAuthManager;
let calendarService!: GoogleCalendarSyncService;

const pendingMergeCallbacks = new Map<
  string,
  {
    resolve: (res: DesktopMergeHookResult) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }
>();
const sentNotificationsToday = new Set<string>();
let clipboardClearTimer: ReturnType<typeof setTimeout> | null = null;
let lastClipboardValue = '';

function isTrustedSender(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent): boolean {
  const url = event.senderFrame?.url || '';
  if (url.startsWith(`${APP_ORIGIN}/`)) return true;
  if (IS_DEV && process.env.VITE_DEV_SERVER_URL && url.startsWith(process.env.VITE_DEV_SERVER_URL)) {
    return true;
  }
  return false;
}

function assertTrustedSender(event: Electron.IpcMainInvokeEvent): void {
  if (!isTrustedSender(event)) {
    throw new Error('Acceso IPC denegado: origen no autorizado.');
  }
}

function getPrefsPath(): string {
  return path.join(app.getPath('userData'), 'desktop-prefs.json');
}

function loadPrefs(): DesktopPrefs {
  try {
    const raw = fs.readFileSync(getPrefsPath(), 'utf8');
    return { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<DesktopPrefs>) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function savePrefs(next: DesktopPrefs): void {
  prefs = next;
  fs.writeFileSync(getPrefsPath(), JSON.stringify(next, null, 2), 'utf8');
  if (process.platform === 'win32') {
    app.setLoginItemSettings({ openAtLogin: Boolean(next.startWithWindows) });
  }
  refreshTrayMenu();
}

function getLockState(): DesktopLockState {
  return {
    hasPin: vault.hasPin(),
    locked: isLocked,
    autoLockMinutes: prefs.autoLockMinutes,
  };
}

function setLocked(locked: boolean): void {
  if (locked && !vault.hasPin()) return;
  isLocked = locked;
  mainWindow?.webContents.send('security:lock-changed', getLockState());
  refreshTrayMenu();
}

function isAllowedExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.html':
      return 'text/html; charset=utf-8';
    case '.js':
    case '.mjs':
      return 'application/javascript; charset=utf-8';
    case '.css':
      return 'text/css; charset=utf-8';
    case '.svg':
      return 'image/svg+xml';
    case '.json':
      return 'application/json; charset=utf-8';
    case '.png':
      return 'image/png';
    case '.ico':
      return 'image/x-icon';
    case '.woff2':
      return 'font/woff2';
    default:
      return 'application/octet-stream';
  }
}

function registerAppProtocol(): void {
  const distRoot = path.resolve(__dirname, '..', 'dist');

  protocol.handle('app', (request) => {
    const reqUrl = new URL(request.url);
    let relPath = decodeURIComponent(reqUrl.pathname || '/');
    if (relPath === '/' || relPath === '') {
      relPath = '/index.html';
    }
    const candidate = path.resolve(distRoot, `.${relPath}`);
    // Strict path traversal prevention
    if (candidate !== distRoot && !candidate.startsWith(`${distRoot}${path.sep}`)) {
      return new Response('Forbidden', { status: 403 });
    }

    const target = fs.existsSync(candidate) && fs.statSync(candidate).isFile()
      ? candidate
      : path.join(distRoot, 'index.html');

    const data = fs.readFileSync(target);
    return new Response(data, {
      status: 200,
      headers: {
        'Content-Type': getMimeType(target),
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });
}

function showDesktopNotification(title: string, body: string, action?: 'open-radar' | 'open-sync'): void {
  if (!Notification.isSupported()) return;
  const n = new Notification({
    title,
    body,
    silent: false,
  });
  n.on('click', () => {
    showMainWindow();
    if (action) {
      mainWindow?.webContents.send('app:quick-action', action);
    }
  });
  n.show();
}

function showMainWindow(): void {
  if (!mainWindow) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function buildTrayIcon(): Electron.NativeImage {
  // Inline crisp emerald/indigo badge SVG so the tray icon always renders cleanly on Windows
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect width="32" height="32" rx="8" fill="#10B981"/>
    <circle cx="16" cy="16" r="8" fill="none" stroke="#052E16" stroke-width="3.5"/>
    <circle cx="16" cy="16" r="2.5" fill="#052E16"/>
  </svg>`;
  return nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`);
}

function refreshTrayMenu(): void {
  if (!tray) return;
  const status = syncServer?.getStatus();
  const menu = Menu.buildFromTemplate([
    { label: 'Abrir Focus Budget', click: () => showMainWindow() },
    {
      label: 'Registrar gasto rápido',
      click: () => {
        showMainWindow();
        mainWindow?.webContents.send('app:quick-action', 'new-expense');
      },
    },
    { type: 'separator' },
    {
      label: status?.running
        ? `Servidor Wi-Fi LAN: Activo (:${status.port})`
        : 'Servidor Wi-Fi LAN: Pausado',
      click: async () => {
        if (syncServer.getStatus().running) {
          await syncServer.stop();
        } else {
          await syncServer.start();
        }
        refreshTrayMenu();
      },
    },
    {
      label: 'Sincronizar Google Calendar ahora',
      enabled: oauthManager?.isConnected() ?? false,
      click: () => {
        mainWindow?.webContents.send('calendar:trigger-sync');
      },
    },
    ...(vault?.hasPin()
      ? [
          { type: 'separator' as const },
          {
            label: isLocked ? 'Desbloquear app' : 'Bloquear app ahora',
            click: () => {
              if (isLocked) showMainWindow();
              else setLocked(true);
            },
          },
        ]
      : []),
    { type: 'separator' },
    {
      label: 'Salir de Focus Budget',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setToolTip(
    status?.running
      ? `Focus Budget Desktop · Sync Wi-Fi activo (${status.urls[0]})`
      : 'Focus Budget Desktop'
  );
  tray.setContextMenu(menu);
}

function createTray(): void {
  if (tray) return;
  tray = new Tray(buildTrayIcon());
  tray.on('double-click', () => showMainWindow());
  refreshTrayMenu();
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 620,
    backgroundColor: '#0A0D12',
    title: 'Focus Budget Desktop',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: !app.isPackaged,
    },
  });

  // Strict navigation & popup lockdown
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const allowedPrefix = IS_DEV && process.env.VITE_DEV_SERVER_URL
      ? process.env.VITE_DEV_SERVER_URL
      : `${APP_ORIGIN}/`;
    if (!targetUrl.startsWith(allowedPrefix)) {
      event.preventDefault();
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting && prefs.minimizeToTray) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (IS_DEV && process.env.VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadURL(`${APP_ORIGIN}/index.html`);
  }
}

function setupIpcHandlers(): void {
  // Renderer reply to incoming LAN sync merge request
  ipcMain.on('sync:merge-response', (event, res: IncomingSyncBridgeResponse) => {
    if (!isTrustedSender(event)) return;
    const pending = pendingMergeCallbacks.get(res.requestId);
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingMergeCallbacks.delete(res.requestId);
    pending.resolve({
      status: res.status,
      desktopDelta: res.desktopDelta,
      serverCursor: res.serverCursor,
      destructiveInfo: res.destructiveInfo,
    });
  });

  ipcMain.handle('sync:get-status', (e) => {
    assertTrustedSender(e);
    return syncServer.getStatus();
  });

  ipcMain.handle('sync:set-running', async (e, running: boolean) => {
    assertTrustedSender(e);
    if (running) await syncServer.start();
    else await syncServer.stop();
    refreshTrayMenu();
    return syncServer.getStatus();
  });

  ipcMain.handle('sync:start-pairing', async (e) => {
    assertTrustedSender(e);
    if (!syncServer.getStatus().running) {
      await syncServer.start();
    }
    return syncServer.startPairingSession();
  });

  ipcMain.handle('sync:get-active-pairing', (e) => {
    assertTrustedSender(e);
    return syncServer.getActivePairingInfo();
  });

  ipcMain.handle('sync:cancel-pairing', (e) => {
    assertTrustedSender(e);
    syncServer.cancelPairingSession();
  });

  ipcMain.handle('sync:confirm-sas', (e, deviceId: string) => {
    assertTrustedSender(e);
    return syncServer.confirmPendingDevice(deviceId);
  });

  ipcMain.handle('sync:list-devices', (e) => {
    assertTrustedSender(e);
    return syncServer.listDevices();
  });

  ipcMain.handle('sync:revoke-device', (e, deviceId: string) => {
    assertTrustedSender(e);
    syncServer.revokeDevice(deviceId);
  });

  ipcMain.handle('sync:start-ca-wizard', async (e) => {
    assertTrustedSender(e);
    return syncServer.startCaWizard();
  });

  ipcMain.handle('sync:stop-ca-wizard', (e) => {
    assertTrustedSender(e);
    syncServer.stopCaWizard();
  });

  ipcMain.handle('sync:list-pending-destructive', (e) => {
    assertTrustedSender(e);
    return syncServer.listPendingDestructiveSyncs();
  });

  ipcMain.handle('sync:approve-destructive', async (e, requestId: string) => {
    assertTrustedSender(e);
    return syncServer.approveDestructiveSync(requestId);
  });

  ipcMain.handle('sync:reject-destructive', (e, requestId: string) => {
    assertTrustedSender(e);
    syncServer.rejectDestructiveSync(requestId);
  });

  // --- Google Calendar IPC ---
  ipcMain.handle('calendar:get-status', (e) => {
    assertTrustedSender(e);
    return calendarService.getStatus();
  });

  ipcMain.handle(
    'calendar:save-client-config',
    (e, payload: { clientId: string; clientSecret?: string }) => {
      assertTrustedSender(e);
      oauthManager.saveClientConfig(payload);
      return calendarService.getStatus();
    }
  );

  ipcMain.handle('calendar:connect', async (e) => {
    assertTrustedSender(e);
    await oauthManager.authorizeInteractive(async (url) => {
      if (!isAllowedExternalUrl(url)) {
        throw new Error('URL de autorización OAuth rechazada por política de seguridad.');
      }
      await shell.openExternal(url);
    });
    refreshTrayMenu();
    return calendarService.getStatus();
  });

  ipcMain.handle('calendar:disconnect', (e) => {
    assertTrustedSender(e);
    oauthManager.disconnect();
    calendarService.resetSyncState();
    refreshTrayMenu();
    return calendarService.getStatus();
  });

  ipcMain.handle('calendar:set-include-commitments', (e, include: boolean) => {
    assertTrustedSender(e);
    calendarService.setIncludeCommitments(Boolean(include));
    savePrefs({ ...prefs, includeCommitmentsInCalendar: Boolean(include) });
    return calendarService.getStatus();
  });

  ipcMain.handle(
    'calendar:sync-now',
    async (
      e,
      payload: { reminders: Reminder[]; commitments: Commitment[]; leadDays: number[] }
    ) => {
      assertTrustedSender(e);
      return calendarService.syncAll(payload);
    }
  );

  // --- Security / Lock IPC ---
  ipcMain.handle('security:get-lock-state', (e) => {
    assertTrustedSender(e);
    return getLockState();
  });

  ipcMain.handle('security:set-pin', (e, pin: string) => {
    assertTrustedSender(e);
    vault.setPin(pin);
    isLocked = false;
    refreshTrayMenu();
    return getLockState();
  });

  ipcMain.handle('security:clear-pin', (e, currentPin: string) => {
    assertTrustedSender(e);
    if (!vault.verifyPin(currentPin)) {
      throw new Error('PIN actual incorrecto.');
    }
    vault.clearPin();
    isLocked = false;
    refreshTrayMenu();
    return getLockState();
  });

  ipcMain.handle('security:unlock', (e, pin: string) => {
    assertTrustedSender(e);
    const ok = vault.verifyPin(pin);
    if (ok) setLocked(false);
    return { ok, lockState: getLockState() };
  });

  ipcMain.handle('security:lock-now', (e) => {
    assertTrustedSender(e);
    setLocked(true);
    return getLockState();
  });

  ipcMain.handle('security:copy-ephemeral', (e, text: string) => {
    assertTrustedSender(e);
    clipboard.writeText(text);
    lastClipboardValue = text;
    if (clipboardClearTimer) clearTimeout(clipboardClearTimer);
    // Auto-clear sensitive pairing code from Windows clipboard after 60 seconds
    clipboardClearTimer = setTimeout(() => {
      if (clipboard.readText() === lastClipboardValue) {
        clipboard.clear();
      }
      lastClipboardValue = '';
    }, 60_000);
  });

  // --- Settings & Privacy-Strict Windows Notifications ---
  ipcMain.handle('settings:get-prefs', (e) => {
    assertTrustedSender(e);
    return prefs;
  });

  ipcMain.handle('settings:set-prefs', async (e, updates: Partial<DesktopPrefs>) => {
    assertTrustedSender(e);
    const next: DesktopPrefs = { ...prefs, ...updates };
    savePrefs(next);
    if (next.lanServerMode === 'always' && !syncServer.getStatus().running) {
      await syncServer.start();
    }
    return next;
  });

  ipcMain.handle('settings:open-external', async (e, url: string) => {
    assertTrustedSender(e);
    if (!isAllowedExternalUrl(url)) return false;
    await shell.openExternal(url);
    return true;
  });

  ipcMain.handle(
    'settings:notify-due-alerts',
    (
      e,
      alerts: Array<{
        id: string;
        title: string;
        dueDate: string;
        daysDiff: number;
        kind: 'reminder' | 'commitment';
      }>
    ) => {
      assertTrustedSender(e);
      const todayKey = new Date().toISOString().slice(0, 10);
      for (const alert of alerts) {
        const dedupeKey = `${alert.id}|${alert.dueDate}|${todayKey}`;
        if (sentNotificationsToday.has(dedupeKey)) continue;
        sentNotificationsToday.add(dedupeKey);

        // Strict privacy: NEVER include monetary amounts or private notes in Windows toasts
        const prefix = alert.kind === 'commitment' ? 'Compromiso' : 'Vencimiento';
        const title =
          alert.daysDiff < 0
            ? `${prefix} pendiente: ${alert.title}`
            : alert.daysDiff === 0
            ? `Hoy vence: ${alert.title}`
            : alert.daysDiff === 1
            ? `Mañana vence: ${alert.title}`
            : `En ${alert.daysDiff} días: ${alert.title}`;
        const body = `Fecha límite ${alert.dueDate}. Abrí Focus Budget para ver el detalle y registrar el pago.`;

        showDesktopNotification(title, body, 'open-radar');
      }
    }
  );
}

// Single-instance lock so Windows never spawns two competing LAN servers
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });

  void app.whenReady().then(async () => {
    registerAppProtocol();

    const userDataDir = app.getPath('userData');
    prefs = loadPrefs();
    vault = new DesktopVault(userDataDir, safeStorage);
    isLocked = vault.hasPin();

    const tlsBundle = ensureLocalTlsBundle(userDataDir, vault);
    oauthManager = new GoogleOAuthManager(vault);
    calendarService = new GoogleCalendarSyncService(vault, oauthManager);

    syncServer = new LanSyncServer({
      dataDir: userDataDir,
      vault,
      tlsBundle,
      onSecurityAlert: (msg) => {
        showDesktopNotification('Focus Budget · Alerta de Seguridad', msg, 'open-sync');
      },
      onStateChanged: () => {
        mainWindow?.webContents.send('sync:state-changed');
        refreshTrayMenu();
      },
      mergeHandler: async ({ deviceId, delta, clientLastSyncAt, allowDestructive }) => {
        if (!mainWindow || mainWindow.isDestroyed()) {
          throw new Error('La ventana de Focus Budget Desktop debe estar iniciada para completar la sincronización.');
        }
        const requestId = crypto.randomUUID();
        const reqPayload: IncomingSyncBridgeRequest = {
          requestId,
          deviceId,
          delta,
          clientLastSyncAt,
          allowDestructive: Boolean(allowDestructive),
        };
        return new Promise<DesktopMergeHookResult>((resolve, reject) => {
          const timer = setTimeout(() => {
            pendingMergeCallbacks.delete(requestId);
            reject(new Error('Tiempo agotado sincronizando la base local en Windows.'));
          }, 20_000);
          pendingMergeCallbacks.set(requestId, { resolve, reject, timer });
          mainWindow!.webContents.send('sync:merge-request', reqPayload);
        });
      },
    });

    setupIpcHandlers();
    createMainWindow();
    createTray();

    if (prefs.lanServerMode === 'always') {
      try {
        await syncServer.start();
        refreshTrayMenu();
      } catch (err) {
        console.error('Error iniciando servidor HTTPS LAN:', err);
      }
    }

    // Auto-lock on system idle & periodic background Google Calendar sync (15 min)
    setInterval(() => {
      if (prefs.autoLockMinutes > 0 && vault.hasPin() && !isLocked) {
        const idleSec = powerMonitor.getSystemIdleTime();
        if (idleSec >= prefs.autoLockMinutes * 60) {
          setLocked(true);
        }
      }
    }, 30_000);

    setInterval(() => {
      if (oauthManager.isConnected() && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('calendar:trigger-sync');
      }
    }, 15 * 60 * 1000);

    powerMonitor.on('resume', () => {
      if (oauthManager.isConnected()) {
        mainWindow?.webContents.send('calendar:trigger-sync');
      }
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    void syncServer?.stop();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && !prefs.minimizeToTray) {
      app.quit();
    }
  });
}
