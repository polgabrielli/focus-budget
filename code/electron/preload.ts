import { contextBridge, ipcRenderer } from 'electron';
import {
  type Commitment,
  type DesktopLockState,
  type DesktopPrefs,
  type DesktopServerStatus,
  type GoogleCalendarStatus,
  type PairedDeviceSummary,
  type PairingSessionInfo,
  type PendingDestructiveSync,
  type Reminder,
  type SyncPayloadDelta,
} from '../src/types';

export interface IncomingSyncBridgeRequest {
  requestId: string;
  deviceId: string;
  delta: SyncPayloadDelta;
  clientLastSyncAt: string | null;
  allowDestructive: boolean;
}

export interface IncomingSyncBridgeResponse {
  requestId: string;
  status: 'applied' | 'pending_destructive_approval';
  desktopDelta: SyncPayloadDelta;
  serverCursor: string;
  destructiveInfo?: {
    proposedDeletions: number;
    totalLocalRecords: number;
    deletionRatio: number;
  };
}

export interface FocusDesktopBridge {
  isDesktop: true;
  platform: string;
  sync: {
    getServerStatus: () => Promise<DesktopServerStatus>;
    setServerRunning: (running: boolean) => Promise<DesktopServerStatus>;
    startPairing: () => Promise<PairingSessionInfo>;
    getActivePairing: () => Promise<PairingSessionInfo | null>;
    cancelPairing: () => Promise<void>;
    confirmPairingSas: (deviceId: string) => Promise<boolean>;
    listDevices: () => Promise<PairedDeviceSummary[]>;
    revokeDevice: (deviceId: string) => Promise<void>;
    startCaWizard: () => Promise<{
      url: string;
      qrDataUrl: string;
      caFingerprint: string;
      expiresAt: number;
    }>;
    stopCaWizard: () => Promise<void>;
    listPendingDestructive: () => Promise<PendingDestructiveSync[]>;
    approveDestructiveSync: (requestId: string) => Promise<boolean>;
    rejectDestructiveSync: (requestId: string) => Promise<void>;
    onMergeRequest: (handler: (req: IncomingSyncBridgeRequest) => void) => () => void;
    sendMergeResponse: (res: IncomingSyncBridgeResponse) => void;
    onStateChanged: (handler: () => void) => () => void;
  };
  calendar: {
    getStatus: () => Promise<GoogleCalendarStatus>;
    saveClientConfig: (clientId: string, clientSecret?: string) => Promise<GoogleCalendarStatus>;
    connectGoogle: () => Promise<GoogleCalendarStatus>;
    disconnectGoogle: () => Promise<GoogleCalendarStatus>;
    setIncludeCommitments: (include: boolean) => Promise<GoogleCalendarStatus>;
    syncNow: (payload: {
      reminders: Reminder[];
      commitments: Commitment[];
      leadDays: number[];
    }) => Promise<{
      updatedReminders: Reminder[];
      updatedCommitments: Commitment[];
      pushedCount: number;
      pulledCount: number;
      deletedCount: number;
      syncedAt: string;
    }>;
    onTriggerSync: (handler: () => void) => () => void;
  };
  security: {
    getLockState: () => Promise<DesktopLockState>;
    setPin: (pin: string) => Promise<DesktopLockState>;
    clearPin: (currentPin: string) => Promise<DesktopLockState>;
    unlockWithPin: (pin: string) => Promise<{ ok: boolean; lockState: DesktopLockState }>;
    lockNow: () => Promise<DesktopLockState>;
    copyEphemeral: (text: string) => Promise<void>;
    onLockChanged: (handler: (state: DesktopLockState) => void) => () => void;
  };
  settings: {
    getPrefs: () => Promise<DesktopPrefs>;
    setPrefs: (updates: Partial<DesktopPrefs>) => Promise<DesktopPrefs>;
    openExternalSafe: (url: string) => Promise<boolean>;
    notifyDueAlerts: (
      alerts: Array<{ id: string; title: string; dueDate: string; daysDiff: number; kind: 'reminder' | 'commitment' }>
    ) => Promise<void>;
    onQuickAction: (handler: (action: 'new-expense' | 'open-radar' | 'open-sync') => void) => () => void;
  };
}

const api: FocusDesktopBridge = {
  isDesktop: true,
  platform: process.platform,
  sync: {
    getServerStatus: () => ipcRenderer.invoke('sync:get-status'),
    setServerRunning: (running) => ipcRenderer.invoke('sync:set-running', running),
    startPairing: () => ipcRenderer.invoke('sync:start-pairing'),
    getActivePairing: () => ipcRenderer.invoke('sync:get-active-pairing'),
    cancelPairing: () => ipcRenderer.invoke('sync:cancel-pairing'),
    confirmPairingSas: (deviceId) => ipcRenderer.invoke('sync:confirm-sas', deviceId),
    listDevices: () => ipcRenderer.invoke('sync:list-devices'),
    revokeDevice: (deviceId) => ipcRenderer.invoke('sync:revoke-device', deviceId),
    startCaWizard: () => ipcRenderer.invoke('sync:start-ca-wizard'),
    stopCaWizard: () => ipcRenderer.invoke('sync:stop-ca-wizard'),
    listPendingDestructive: () => ipcRenderer.invoke('sync:list-pending-destructive'),
    approveDestructiveSync: (requestId) =>
      ipcRenderer.invoke('sync:approve-destructive', requestId),
    rejectDestructiveSync: (requestId) =>
      ipcRenderer.invoke('sync:reject-destructive', requestId),
    onMergeRequest: (handler) => {
      const listener = (_event: Electron.IpcRendererEvent, req: IncomingSyncBridgeRequest) => {
        handler(req);
      };
      ipcRenderer.on('sync:merge-request', listener);
      return () => ipcRenderer.removeListener('sync:merge-request', listener);
    },
    sendMergeResponse: (res) => {
      ipcRenderer.send('sync:merge-response', res);
    },
    onStateChanged: (handler) => {
      const listener = () => handler();
      ipcRenderer.on('sync:state-changed', listener);
      return () => ipcRenderer.removeListener('sync:state-changed', listener);
    },
  },
  calendar: {
    getStatus: () => ipcRenderer.invoke('calendar:get-status'),
    saveClientConfig: (clientId, clientSecret) =>
      ipcRenderer.invoke('calendar:save-client-config', { clientId, clientSecret }),
    connectGoogle: () => ipcRenderer.invoke('calendar:connect'),
    disconnectGoogle: () => ipcRenderer.invoke('calendar:disconnect'),
    setIncludeCommitments: (include) =>
      ipcRenderer.invoke('calendar:set-include-commitments', include),
    syncNow: (payload) => ipcRenderer.invoke('calendar:sync-now', payload),
    onTriggerSync: (handler) => {
      const listener = () => handler();
      ipcRenderer.on('calendar:trigger-sync', listener);
      return () => ipcRenderer.removeListener('calendar:trigger-sync', listener);
    },
  },
  security: {
    getLockState: () => ipcRenderer.invoke('security:get-lock-state'),
    setPin: (pin) => ipcRenderer.invoke('security:set-pin', pin),
    clearPin: (currentPin) => ipcRenderer.invoke('security:clear-pin', currentPin),
    unlockWithPin: (pin) => ipcRenderer.invoke('security:unlock', pin),
    lockNow: () => ipcRenderer.invoke('security:lock-now'),
    copyEphemeral: (text) => ipcRenderer.invoke('security:copy-ephemeral', text),
    onLockChanged: (handler) => {
      const listener = (_event: Electron.IpcRendererEvent, state: DesktopLockState) => {
        handler(state);
      };
      ipcRenderer.on('security:lock-changed', listener);
      return () => ipcRenderer.removeListener('security:lock-changed', listener);
    },
  },
  settings: {
    getPrefs: () => ipcRenderer.invoke('settings:get-prefs'),
    setPrefs: (updates) => ipcRenderer.invoke('settings:set-prefs', updates),
    openExternalSafe: (url) => ipcRenderer.invoke('settings:open-external', url),
    notifyDueAlerts: (alerts) => ipcRenderer.invoke('settings:notify-due-alerts', alerts),
    onQuickAction: (handler) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        action: 'new-expense' | 'open-radar' | 'open-sync'
      ) => {
        handler(action);
      };
      ipcRenderer.on('app:quick-action', listener);
      return () => ipcRenderer.removeListener('app:quick-action', listener);
    },
  },
};

contextBridge.exposeInMainWorld('focusDesktop', api);
