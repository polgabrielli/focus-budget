export type TransactionType = 'expense' | 'income';
export type CurrencyCode = 'ARS' | 'USD';

export interface Transaction {
  id: string; // UUID
  amount: number;
  type: TransactionType;
  categoryId: string;
  subTag?: string | null; // e.g. for Hija: 'Cuota', 'Niñera', 'Pañales', 'Colegio', 'Ropa'
  currency: CurrencyCode;
  exchangeRate: number; // Stored rate at transaction time
  date: string; // YYYY-MM-DD
  note?: string;
  commitmentId?: string | null; // Linked to a debt/loan installment payment
  reminderId?: string | null; // Linked to a due bill payment
  createdAt: string; // ISO
  updatedAt: string; // ISO
  deletedAt?: string | null; // Soft-delete for local sync
}

export interface Category {
  id: string;
  name: string;
  type: TransactionType;
  icon: string; // Emoji or Lucide icon key
  color: string; // Hex color code
  description: string;
  subTags?: string[];
  isSystem: boolean;
  sortOrder: number;
  updatedAt?: string; // ISO
  deletedAt?: string | null; // Soft-delete tombstone for sync
}

export type CommitmentType = 'debt' | 'credit'; // 'debt' = Debo (pasivo), 'credit' = Me deben (activo)

export interface Commitment {
  id: string; // UUID
  title: string;
  counterpart: string; // Persona o entidad
  type: CommitmentType;
  totalAmount: number;
  paidAmount: number;
  installmentsTotal?: number;
  installmentsPaid?: number;
  currency: CurrencyCode;
  dueDate?: string | null; // YYYY-MM-DD
  notes?: string;
  isCompleted: boolean;
  calendarEventId?: string | null;
  calendarEtag?: string | null;
  calendarSyncedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export type ReminderStatus = 'pending' | 'paid';
export type RecurrenceInterval = 'weekly' | 'biweekly' | 'monthly' | 'bimonthly' | 'yearly';

export interface Reminder {
  id: string; // UUID
  title: string;
  amount: number; // 0 when isVariableAmount and amount is not yet known
  isVariableAmount?: boolean; // True for utilities/services whose amount varies each cycle
  currency: CurrencyCode;
  dueDate: string; // YYYY-MM-DD
  categoryId: string;
  isRecurring: boolean;
  recurrenceInterval?: RecurrenceInterval; // Defaults to 'monthly' when isRecurring is true
  recurrenceDay?: number | null; // e.g. day 10 of each month
  notes?: string; // Optional reference (client number, payment link, alias)
  status: ReminderStatus;
  paidDate?: string | null;
  calendarEventId?: string | null;
  calendarEtag?: string | null;
  calendarSyncedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface NotificationSettings {
  enabled: boolean;
  leadDays: number[]; // Days before dueDate to alert (e.g. [7, 3, 1, 0])
  includeCommitments: boolean; // Also notify for debts with dueDate
}

export type MonthBalanceMode = 'manual' | 'calibrated';

export interface MonthBalanceAnchor {
  month: string; // Primary key 'YYYY-MM'
  openingBalance: number; // Signed opening balance (negative = descubierto / overdraft)
  currency: CurrencyCode;
  mode: MonthBalanceMode;
  note?: string;
  updatedAt: string; // ISO
  deletedAt?: string | null; // Soft-delete tombstone for sync
}

export type UsdRateType = 'oficial' | 'mep' | 'blue';

export interface ExchangeRateDetail {
  compra: number;
  venta: number;
  nombre?: string;
  fechaActualizacion?: string;
}

export interface ExchangeRateCache {
  id: string; // 'USD'
  currency: string;
  compra: number;
  venta: number;
  source: string;
  fetchedAt: string; // ISO
  oficial?: ExchangeRateDetail;
  mep?: ExchangeRateDetail;
  blue?: ExchangeRateDetail;
  activeRateType?: UsdRateType;
}

export interface DateFilter {
  type: 'today' | 'yesterday' | 'custom' | 'month';
  selectedDate: string; // YYYY-MM-DD
  monthString?: string; // YYYY-MM
}

export interface CategorySummary {
  category: Category;
  totalAmount: number;
  count: number;
  percentage: number;
}

// --- E2EE LAN Sync & Desktop Types ---

export interface SyncPayloadDelta {
  schemaVersion: 4;
  deviceId: string;
  generatedAt: string; // ISO
  since: string | null; // ISO cursor or null for full sync
  transactions: Transaction[];
  categories: Category[];
  commitments: Commitment[];
  reminders: Reminder[];
  monthBalances: MonthBalanceAnchor[];
}

export interface SyncMergeStats {
  added: number;
  updated: number;
  deleted: number;
  conflictsResolved: number;
}

export interface SyncEncryptedEnvelope {
  v: 1;
  deviceId: string;
  sessionId?: string;
  timestamp: number; // Epoch ms
  nonce: string; // base64url(16 bytes)
  iv: string; // base64url(12 bytes)
  aad: string; // base64url(utf8)
  ciphertext: string; // base64url(AES-256-GCM output)
}

export interface PairingQrPayload {
  v: 1;
  pairingId: string;
  desktopId: string;
  desktopName: string;
  urls: string[]; // e.g. ['https://192.168.1.50:47821', 'https://my-pc.local:47821']
  pairingSecret: string; // base64url(32 bytes)
  desktopPubKey: string; // base64url(raw P-256 pubkey)
  caFingerprint: string; // SHA-256 hex of personal local Root CA
  expiresAt: number; // Epoch ms
}

export interface SyncPeerRecord {
  deviceId: string; // Desktop's deviceId (on mobile) or Mobile's deviceId (on desktop)
  deviceName: string;
  urls: string[];
  caFingerprint: string;
  sasCode: string;
  pairedAt: string; // ISO
  lastSyncAt: string | null; // ISO
  /** Non-extractable WebCrypto keys stored directly via IndexedDB structured clone */
  authKey?: CryptoKey;
  masterBitsKey?: CryptoKey; // HKDF base key (extractable: false)
}

export interface SyncMetaEntry {
  key: string;
  value: string;
  updatedAt: string;
}

export interface GoogleCalendarStatus {
  configured: boolean;
  connected: boolean;
  calendarId: string | null;
  calendarName: string;
  includeCommitments: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface DesktopPrefs {
  lanServerMode: 'always' | 'on_demand';
  minimizeToTray: boolean;
  startWithWindows: boolean;
  includeCommitmentsInCalendar: boolean;
  autoLockMinutes: number; // 0 = disabled
}

export interface PairedDeviceSummary {
  deviceId: string;
  deviceName: string;
  sasCode: string;
  status: 'pending_confirmation' | 'active';
  pairedAt: string;
  lastSyncAt: string | null;
}

export interface DesktopServerStatus {
  running: boolean;
  port: number;
  urls: string[];
  caFingerprint: string;
  desktopId: string;
  desktopName: string;
  caWizardActive: boolean;
  caWizardUrl: string | null;
  caWizardExpiresAt: number | null;
}

export interface PairingSessionInfo {
  pairingId: string;
  qrPayload: PairingQrPayload;
  qrDataUrl: string;
  expiresAt: number;
  pendingDevice: {
    deviceId: string;
    deviceName: string;
    sasCode: string;
  } | null;
}

export interface PendingDestructiveSync {
  requestId: string;
  deviceId: string;
  deviceName: string;
  proposedDeletions: number;
  totalLocalRecords: number;
  deletionRatio: number;
  receivedAt: string;
}

export interface DesktopLockState {
  hasPin: boolean;
  locked: boolean;
  autoLockMinutes: number;
}
