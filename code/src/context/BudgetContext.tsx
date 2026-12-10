import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { db, seedCategories, INITIAL_CATEGORIES } from '../db/db';
import { 
  type Transaction, 
  type Category, 
  type TransactionType, 
  type CurrencyCode, 
  type ExchangeRateCache,
  type Commitment,
  type CommitmentType,
  type Reminder,
  type RecurrenceInterval,
  type NotificationSettings,
  type MonthBalanceAnchor,
  type MonthBalanceMode,
} from '../types';
import { fetchExchangeRate, convertAmount } from '../services/currencyService';
import {
  type CarryoverResolution,
  resolveMonthOpeningBalance,
} from '../services/carryoverService';
import {
  type DueAlert,
  buildUpcomingAlerts,
  dispatchDueNotifications,
  loadNotificationSettings,
  saveNotificationSettings,
} from '../services/notificationService';
import {
  getNextRecurringDueDate,
  getNextUpcomingRecurringDueDate,
} from '../services/calendarService';

export type AppView = 'dial' | 'commitments' | 'reminders';

export interface CommitmentsSummary {
  totalDebtRemaining: number;
  totalDebtPaid: number;
  totalDebtOriginal: number;
  freedomPercentage: number;
  totalCreditRemaining: number;
  totalCreditCollected: number;
}

export interface KeypadDraft {
  isOpen: boolean;
  categoryId?: string | null;
  subTag?: string | null;
  initialAmount?: string;
  initialNote?: string;
  initialCurrency?: CurrencyCode;
  editingTransaction?: Transaction | null;
  reminderToPay?: Reminder | null;
}

interface UndoSnapshot {
  action: 'add' | 'delete';
  transaction: Transaction;
  previousCommitment?: Commitment | null;
  previousReminder?: Reminder | null;
}

interface BudgetContextType {
  activeView: AppView;
  setActiveView: (view: AppView) => void;
  selectedDate: string; // YYYY-MM-DD
  datePreset: 'today' | 'yesterday' | 'custom';
  setDatePreset: (preset: 'today' | 'yesterday' | 'custom', customDate?: string) => void;
  shiftMonth: (delta: -1 | 1) => void;
  activeCurrency: CurrencyCode;
  setActiveCurrency: (currency: CurrencyCode) => void;
  transactionType: TransactionType;
  setTransactionType: (type: TransactionType) => void;
  exchangeRate: ExchangeRateCache | null;
  refreshExchangeRate: () => Promise<void>;
  transactions: Transaction[];
  allTransactionsForMonth: Transaction[];
  categories: Category[];
  activeCategories: Category[];
  commitments: Commitment[];
  commitmentsSummary: CommitmentsSummary;
  reminders: Reminder[];
  activeReminders: Reminder[];
  notificationSettings: NotificationSettings;
  updateNotificationSettings: (updates: Partial<NotificationSettings>) => void;
  upcomingAlerts: DueAlert[];
  isAlertBannerDismissed: boolean;
  dismissAlertBannerToday: () => void;
  lastAddedTransaction: Transaction | null;
  lastUndoAction: 'add' | 'delete';
  isUndoVisible: boolean;
  keypadDraft: KeypadDraft;
  openKeypad: (draft?: Partial<Omit<KeypadDraft, 'isOpen'>>) => void;
  closeKeypad: () => void;
  isCategoryManagerOpen: boolean;
  editingCategoryId: string | null;
  openCategoryManager: (categoryId?: string | null) => void;
  closeCategoryManager: () => void;
  updateCategory: (
    id: string,
    updates: Partial<Pick<Category, 'name' | 'icon' | 'color' | 'subTags' | 'description'>>
  ) => Promise<void>;
  addSubTagToCategory: (categoryId: string, newTag: string) => Promise<void>;
  removeSubTagFromCategory: (categoryId: string, tagToRemove: string) => Promise<void>;
  resetCategoriesToDefault: () => Promise<void>;
  addTransaction: (params: {
    amount: number;
    categoryId: string;
    subTag?: string | null;
    note?: string;
    type?: TransactionType;
    currency?: CurrencyCode;
    exchangeRate?: number;
    commitmentId?: string | null;
    reminderId?: string | null;
    date?: string;
  }) => Promise<Transaction>;
  importTransactions: (
    items: Array<{
      amount: number;
      categoryId: string;
      subTag?: string | null;
      note?: string;
      type: TransactionType;
      currency: CurrencyCode;
      date: string;
    }>
  ) => Promise<number>;
  updateTransaction: (
    id: string,
    updates: Partial<Pick<Transaction, 'amount' | 'categoryId' | 'subTag' | 'note' | 'date' | 'currency' | 'type' | 'exchangeRate'>>
  ) => Promise<void>;
  undoLastTransaction: () => Promise<void>;
  dismissUndo: () => void;
  deleteTransaction: (id: string) => Promise<void>;
  addCommitment: (params: {
    title: string;
    counterpart: string;
    type: CommitmentType;
    totalAmount: number;
    currency: CurrencyCode;
    installmentsTotal?: number;
    dueDate?: string | null;
    notes?: string;
  }) => Promise<Commitment>;
  updateCommitment: (
    id: string,
    updates: Partial<
      Pick<
        Commitment,
        'title' | 'counterpart' | 'type' | 'totalAmount' | 'currency' | 'installmentsTotal' | 'dueDate' | 'notes'
      >
    >
  ) => Promise<void>;
  addAmountToCommitment: (id: string, extraAmount: number, note?: string) => Promise<void>;
  getCommitmentPayments: (commitmentId: string) => Promise<Transaction[]>;
  payCommitment: (params: {
    commitmentId: string;
    amount: number;
    categoryId?: string;
    note?: string;
    date?: string;
  }) => Promise<void>;
  deleteCommitment: (id: string) => Promise<void>;
  addReminder: (params: {
    title: string;
    amount: number;
    isVariableAmount?: boolean;
    currency: CurrencyCode;
    dueDate: string;
    categoryId: string;
    isRecurring: boolean;
    recurrenceInterval?: RecurrenceInterval;
    recurrenceDay?: number | null;
    notes?: string;
    alreadyPaid?: boolean;
    recordExpense?: boolean;
  }) => Promise<Reminder>;
  updateReminder: (
    id: string,
    updates: Partial<
      Pick<
        Reminder,
        | 'title'
        | 'amount'
        | 'isVariableAmount'
        | 'currency'
        | 'dueDate'
        | 'categoryId'
        | 'isRecurring'
        | 'recurrenceInterval'
        | 'recurrenceDay'
        | 'notes'
      >
    >
  ) => Promise<void>;
  getReminderPayments: (reminderId: string) => Promise<Transaction[]>;
  payReminder: (reminderId: string, customAmount?: number, paymentDate?: string) => Promise<void>;
  markReminderAlreadyPaid: (reminderId: string) => Promise<void>;
  deleteReminder: (id: string) => Promise<void>;
  restoreBackup: (payload: {
    transactions?: Transaction[];
    categories?: Category[];
    commitments?: Commitment[];
    reminders?: Reminder[];
    monthBalances?: MonthBalanceAnchor[];
  }) => Promise<void>;
  monthBalances: MonthBalanceAnchor[];
  currentCarryover: CarryoverResolution;
  setMonthOpeningBalance: (params: {
    month?: string;
    openingBalance: number;
    currency?: CurrencyCode;
    mode?: MonthBalanceMode;
    note?: string;
  }) => Promise<void>;
  clearMonthOpeningBalance: (month?: string) => Promise<void>;
  currentTotals: {
    income: number;
    expense: number;
    balance: number;
    openingBalance: number;
    availableBalance: number;
  };
  categoryTotals: Record<string, number>;
  refreshData: () => Promise<void>;
}

const BudgetContext = createContext<BudgetContextType | undefined>(undefined);

/**
 * Generates a RFC4122 v4 UUID even on non-HTTPS LAN origins where crypto.randomUUID is undefined.
 */
export function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function getTodayString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getYesterdayString(): string {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const year = yesterday.getFullYear();
  const month = String(yesterday.getMonth() + 1).padStart(2, '0');
  const day = String(yesterday.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const VALID_RECURRENCE_INTERVALS: RecurrenceInterval[] = [
  'weekly',
  'biweekly',
  'monthly',
  'bimonthly',
  'yearly',
];

const BANNER_DISMISSED_KEY = 'focus_budget_alert_banner_dismissed_day';

export const BudgetProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeView, setActiveView] = useState<AppView>('dial');
  const [selectedDate, setSelectedDate] = useState<string>(getTodayString());
  const [datePreset, setDatePresetState] = useState<'today' | 'yesterday' | 'custom'>('today');
  const [activeCurrency, setActiveCurrency] = useState<CurrencyCode>('ARS');
  const [transactionType, setTransactionType] = useState<TransactionType>('expense');
  const [exchangeRate, setExchangeRate] = useState<ExchangeRateCache | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [allTransactionsForMonth, setAllTransactionsForMonth] = useState<Transaction[]>([]);
  const [commitments, setCommitments] = useState<Commitment[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [monthBalances, setMonthBalances] = useState<MonthBalanceAnchor[]>([]);
  const [carryoverTransactions, setCarryoverTransactions] = useState<Transaction[]>([]);
  const [notificationSettings, setNotificationSettings] = useState<NotificationSettings>(() =>
    loadNotificationSettings()
  );
  const [dismissedBannerDay, setDismissedBannerDay] = useState<string | null>(() => {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    try {
      return window.localStorage.getItem(BANNER_DISMISSED_KEY);
    } catch {
      return null;
    }
  });

  const updateNotificationSettings = useCallback((updates: Partial<NotificationSettings>) => {
    setNotificationSettings((prev) => {
      const next: NotificationSettings = {
        ...prev,
        ...updates,
      };
      saveNotificationSettings(next);
      return next;
    });
  }, []);

  const dismissAlertBannerToday = useCallback(() => {
    const today = getTodayString();
    setDismissedBannerDay(today);
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(BANNER_DISMISSED_KEY, today);
      } catch {
        // Ignore storage errors
      }
    }
  }, []);

  const isAlertBannerDismissed = dismissedBannerDay === getTodayString();

  // Global Keypad Sheet Draft (Category -> keypad flow)
  const [keypadDraft, setKeypadDraft] = useState<KeypadDraft>({
    isOpen: false,
    categoryId: null,
    subTag: null,
    initialAmount: '0',
    initialNote: '',
    editingTransaction: null,
    reminderToPay: null,
  });

  // Category Manager Modal state
  const [isCategoryManagerOpen, setIsCategoryManagerOpen] = useState<boolean>(false);
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);

  const openCategoryManager = useCallback((categoryId?: string | null) => {
    setEditingCategoryId(categoryId ?? null);
    setIsCategoryManagerOpen(true);
  }, []);

  const closeCategoryManager = useCallback(() => {
    setIsCategoryManagerOpen(false);
    setEditingCategoryId(null);
  }, []);

  const reloadCategoriesFromDb = useCallback(async () => {
    const allCats = await db.categories
      .orderBy('sortOrder')
      .filter((c) => !c.deletedAt)
      .toArray();
    setCategories(allCats);
  }, []);

  const updateCategory = useCallback(
    async (
      id: string,
      updates: Partial<Pick<Category, 'name' | 'icon' | 'color' | 'subTags' | 'description'>>
    ) => {
      await db.categories.update(id, {
        ...updates,
        updatedAt: new Date().toISOString(),
        deletedAt: null,
      });
      await reloadCategoriesFromDb();
    },
    [reloadCategoriesFromDb]
  );

  const addSubTagToCategory = useCallback(
    async (categoryId: string, newTag: string) => {
      const trimmed = newTag.trim();
      if (!trimmed) return;
      const existing = await db.categories.get(categoryId);
      if (!existing) return;
      const currentTags = existing.subTags || [];
      if (currentTags.some((t) => t.toLowerCase() === trimmed.toLowerCase())) return;
      await db.categories.update(categoryId, {
        subTags: [...currentTags, trimmed],
        updatedAt: new Date().toISOString(),
        deletedAt: null,
      });
      await reloadCategoriesFromDb();
    },
    [reloadCategoriesFromDb]
  );

  const removeSubTagFromCategory = useCallback(
    async (categoryId: string, tagToRemove: string) => {
      const existing = await db.categories.get(categoryId);
      if (!existing || !existing.subTags) return;
      await db.categories.update(categoryId, {
        subTags: existing.subTags.filter((t) => t !== tagToRemove),
        updatedAt: new Date().toISOString(),
        deletedAt: null,
      });
      await reloadCategoriesFromDb();
    },
    [reloadCategoriesFromDb]
  );

  const resetCategoriesToDefault = useCallback(async () => {
    const nowIso = new Date().toISOString();
    await db.categories.clear();
    await db.categories.bulkAdd(
      INITIAL_CATEGORIES.map((c) => ({ ...c, updatedAt: nowIso, deletedAt: null }))
    );
    await reloadCategoriesFromDb();
  }, [reloadCategoriesFromDb]);

  // Undo mechanism (5-second window) with full side-effect reversal
  const [lastAddedTransaction, setLastAddedTransaction] = useState<Transaction | null>(null);
  const [lastUndoAction, setLastUndoAction] = useState<'add' | 'delete'>('add');
  const [isUndoVisible, setIsUndoVisible] = useState<boolean>(false);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoSnapshotRef = useRef<UndoSnapshot | null>(null);

  const triggerUndoBanner = useCallback((snapshot: UndoSnapshot) => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    undoSnapshotRef.current = snapshot;
    setLastAddedTransaction(snapshot.transaction);
    setLastUndoAction(snapshot.action);
    setIsUndoVisible(true);

    undoTimerRef.current = setTimeout(() => {
      setIsUndoVisible(false);
      setLastAddedTransaction(null);
      undoSnapshotRef.current = null;
    }, 5000);
  }, []);

  const openKeypad = useCallback((draft?: Partial<Omit<KeypadDraft, 'isOpen'>>) => {
    setKeypadDraft({
      isOpen: true,
      categoryId: draft?.categoryId ?? null,
      subTag: draft?.subTag ?? null,
      initialAmount: draft?.initialAmount ?? '0',
      initialNote: draft?.initialNote ?? '',
      initialCurrency: draft?.initialCurrency,
      editingTransaction: draft?.editingTransaction ?? null,
      reminderToPay: draft?.reminderToPay ?? null,
    });
  }, []);

  const closeKeypad = useCallback(() => {
    setKeypadDraft((prev) => ({
      ...prev,
      isOpen: false,
      editingTransaction: null,
      reminderToPay: null,
    }));
  }, []);

  const refreshExchangeRate = useCallback(async () => {
    const rate = await fetchExchangeRate();
    setExchangeRate(rate);
  }, []);

  // Initialize DB and fetch exchange rate
  const initApp = useCallback(async () => {
    try {
      await seedCategories();
      await reloadCategoriesFromDb();

      const rate = await fetchExchangeRate();
      setExchangeRate(rate);
    } catch (err) {
      console.error('Error initializing FocusBudget:', err);
    }
  }, [reloadCategoriesFromDb]);

  // Keep "Today" fresh & handle deep links from OS notifications (#radar / #compromisos)
  useEffect(() => {
    const applyHashRoute = () => {
      if (typeof window === 'undefined') return;
      const hash = window.location.hash.toLowerCase();
      if (hash === '#radar') {
        setActiveView('reminders');
      } else if (hash === '#compromisos') {
        setActiveView('commitments');
      }
    };

    applyHashRoute();
    window.addEventListener('hashchange', applyHashRoute);

    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; view?: AppView } | undefined;
      if (data?.type === 'NAVIGATE_VIEW' && data.view) {
        setActiveView(data.view);
      }
    };
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && datePreset === 'today') {
        const currentToday = getTodayString();
        setSelectedDate((prev) => (prev !== currentToday ? currentToday : prev));
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('hashchange', applyHashRoute);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, [datePreset]);

  // Fetch transactions, commitments, and reminders using indexed queries where possible
  const refreshData = useCallback(async () => {
    try {
      const currentMonth = selectedDate.substring(0, 7); // 'YYYY-MM'

      const monthItems = await db.transactions
        .where('date')
        .startsWith(currentMonth)
        .filter((t) => !t.deletedAt)
        .toArray();

      // Sort newest first (by date desc, then createdAt desc)
      monthItems.sort((a, b) => {
        const dateCmp = b.date.localeCompare(a.date);
        if (dateCmp !== 0) return dateCmp;
        return b.createdAt.localeCompare(a.createdAt);
      });

      setAllTransactionsForMonth(monthItems);

      const dateItems = monthItems.filter((t) => t.date === selectedDate);
      setTransactions(dateItems);

      const commItems = await db.commitments
        .filter((c) => !c.deletedAt)
        .toArray();
      setCommitments(commItems);

      const remItems = await db.reminders
        .filter((r) => !r.deletedAt)
        .toArray();
      setReminders(remItems);

      const balanceAnchors = await db.monthBalances
        .filter((b) => !b.deletedAt)
        .toArray();
      setMonthBalances(balanceAnchors);

      // Only query earlier transactions when an anchor strictly precedes currentMonth (for automatic carryover)
      const hasDirectAnchor = balanceAnchors.some((a) => a.month === currentMonth);
      const latestEarlierAnchor = !hasDirectAnchor
        ? balanceAnchors
            .filter((a) => /^\d{4}-\d{2}$/.test(a.month) && a.month < currentMonth)
            .sort((a, b) => b.month.localeCompare(a.month))[0]
        : null;

      if (latestEarlierAnchor) {
        const startBound = `${latestEarlierAnchor.month}-01`;
        const endBound = `${currentMonth}-01`;
        const priorItems = await db.transactions
          .where('date')
          .between(startBound, endBound, true, false)
          .filter((t) => !t.deletedAt)
          .toArray();
        setCarryoverTransactions(priorItems);
      } else {
        setCarryoverTransactions([]);
      }
    } catch (err) {
      console.error('Error refreshing data:', err);
    }
  }, [selectedDate]);

  useEffect(() => {
    initApp();
  }, [initApp]);

  useEffect(() => {
    refreshData();
  }, [refreshData]);

  // Set date preset handler
  const setDatePreset = (preset: 'today' | 'yesterday' | 'custom', customDate?: string) => {
    setDatePresetState(preset);
    if (preset === 'today') {
      setSelectedDate(getTodayString());
    } else if (preset === 'yesterday') {
      setSelectedDate(getYesterdayString());
    } else if (preset === 'custom' && customDate) {
      setSelectedDate(customDate);
    }
  };

  // Shift active month backward or forward
  const shiftMonth = (delta: -1 | 1) => {
    const [yearStr, monthStr] = selectedDate.split('-');
    let year = parseInt(yearStr, 10);
    let month = parseInt(monthStr, 10) + delta;
    if (month < 1) {
      month = 12;
      year -= 1;
    } else if (month > 12) {
      month = 1;
      year += 1;
    }
    const today = getTodayString();
    const targetPrefix = `${year}-${String(month).padStart(2, '0')}`;
    if (today.startsWith(targetPrefix)) {
      setDatePresetState('today');
      setSelectedDate(today);
    } else {
      setDatePresetState('custom');
      setSelectedDate(`${targetPrefix}-01`);
    }
  };

  // Internal helper to add transaction with optional side-effect undo snapshot
  const addTransactionInternal = async (
    {
      amount,
      categoryId,
      subTag,
      note,
      type,
      currency,
      exchangeRate: customRate,
      commitmentId,
      reminderId,
      date,
    }: {
      amount: number;
      categoryId: string;
      subTag?: string | null;
      note?: string;
      type?: TransactionType;
      currency?: CurrencyCode;
      exchangeRate?: number;
      commitmentId?: string | null;
      reminderId?: string | null;
      date?: string;
    },
    sideEffects?: {
      previousCommitment?: Commitment | null;
      previousReminder?: Reminder | null;
    }
  ): Promise<Transaction> => {
    const nowIso = new Date().toISOString();
    const rate = customRate || exchangeRate?.venta || 1400;

    const matchedCat = categories.find((c) => c.id === categoryId);
    const finalType = type || matchedCat?.type || transactionType;
    const finalCurrency = currency || activeCurrency;

    const newTx: Transaction = {
      id: generateUUID(),
      amount,
      type: finalType,
      categoryId,
      subTag: subTag || null,
      currency: finalCurrency,
      exchangeRate: rate,
      date: date || selectedDate,
      note: note || '',
      commitmentId: commitmentId || null,
      reminderId: reminderId || null,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    await db.transactions.add(newTx);

    triggerUndoBanner({
      action: 'add',
      transaction: newTx,
      previousCommitment: sideEffects?.previousCommitment || null,
      previousReminder: sideEffects?.previousReminder || null,
    });

    await refreshData();
    return newTx;
  };

  const addTransaction = async (params: {
    amount: number;
    categoryId: string;
    subTag?: string | null;
    note?: string;
    type?: TransactionType;
    currency?: CurrencyCode;
    exchangeRate?: number;
    commitmentId?: string | null;
    reminderId?: string | null;
    date?: string;
  }): Promise<Transaction> => {
    return addTransactionInternal(params);
  };

  // Bulk import transactions (e.g. from CSV)
  const importTransactions = async (
    items: Array<{
      amount: number;
      categoryId: string;
      subTag?: string | null;
      note?: string;
      type: TransactionType;
      currency: CurrencyCode;
      date: string;
    }>
  ): Promise<number> => {
    if (!Array.isArray(items) || items.length === 0) return 0;

    const nowIso = new Date().toISOString();
    const activeRate = exchangeRate?.venta || 1400;

    const newTxs: Transaction[] = items
      .filter(
        (item) =>
          typeof item.amount === 'number' &&
          Number.isFinite(item.amount) &&
          item.amount > 0 &&
          typeof item.date === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/.test(item.date) &&
          typeof item.categoryId === 'string' &&
          item.categoryId.trim().length > 0
      )
      .map((item) => ({
        id: generateUUID(),
        amount: Math.round(item.amount * 100) / 100,
        type: item.type === 'income' ? 'income' : 'expense',
        categoryId: item.categoryId.trim().slice(0, 64),
        subTag: item.subTag ? item.subTag.trim().slice(0, 40) : null,
        currency: item.currency === 'USD' ? 'USD' : 'ARS',
        exchangeRate: activeRate,
        date: item.date,
        note: item.note ? item.note.trim().slice(0, 300) : '',
        commitmentId: null,
        reminderId: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
      }));

    if (newTxs.length === 0) return 0;

    await db.transactions.bulkAdd(newTxs);
    await refreshData();
    return newTxs.length;
  };

  // Update existing transaction (edit amount, category, subTag, note, date, currency, exchangeRate)
  const updateTransaction = async (
    id: string,
    updates: Partial<Pick<Transaction, 'amount' | 'categoryId' | 'subTag' | 'note' | 'date' | 'currency' | 'type' | 'exchangeRate'>>
  ) => {
    const existing = await db.transactions.get(id);
    if (!existing) return;

    const matchedCat = updates.categoryId
      ? categories.find((c) => c.id === updates.categoryId)
      : undefined;

    await db.transactions.update(id, {
      ...updates,
      type: updates.type || matchedCat?.type || existing.type,
      updatedAt: new Date().toISOString(),
    });

    await refreshData();
  };

  // Undo Last Transaction (or Restore Last Deleted Transaction) + revert Commitment/Reminder state
  const undoLastTransaction = async () => {
    if (!lastAddedTransaction) return;
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);

    const snapshot = undoSnapshotRef.current;

    if (snapshot?.action === 'delete') {
      // Restore soft-deleted transaction
      await db.transactions.update(lastAddedTransaction.id, {
        deletedAt: null,
        updatedAt: new Date().toISOString(),
      });
      if (snapshot.previousCommitment) {
        await db.commitments.put(snapshot.previousCommitment);
      }
      if (snapshot.previousReminder) {
        await db.reminders.put(snapshot.previousReminder);
      }
    } else {
      // Revert added transaction
      await db.transactions.delete(lastAddedTransaction.id);
      if (snapshot?.previousCommitment) {
        await db.commitments.put(snapshot.previousCommitment);
      }
      if (snapshot?.previousReminder) {
        await db.reminders.put(snapshot.previousReminder);
      }
    }

    setIsUndoVisible(false);
    setLastAddedTransaction(null);
    undoSnapshotRef.current = null;
    await refreshData();
  };

  const dismissUndo = () => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setIsUndoVisible(false);
    setLastAddedTransaction(null);
    undoSnapshotRef.current = null;
  };

  // Delete Transaction (Soft-delete + revert linked commitment if applicable)
  const deleteTransaction = async (id: string) => {
    const tx = await db.transactions.get(id);
    if (!tx) return;

    const nowIso = new Date().toISOString();
    let prevCommitment: Commitment | null = null;

    if (tx.commitmentId) {
      const comm = await db.commitments.get(tx.commitmentId);
      if (comm) {
        prevCommitment = { ...comm };
        const revertedPaid = Math.max(0, comm.paidAmount - tx.amount);
        const revertedInstallments =
          comm.installmentsTotal && comm.installmentsPaid
            ? Math.max(0, comm.installmentsPaid - 1)
            : comm.installmentsPaid;
        await db.commitments.update(comm.id, {
          paidAmount: revertedPaid,
          installmentsPaid: revertedInstallments,
          isCompleted: revertedPaid >= comm.totalAmount,
          updatedAt: nowIso,
        });
      }
    }

    await db.transactions.update(id, {
      deletedAt: nowIso,
      updatedAt: nowIso,
    });

    triggerUndoBanner({
      action: 'delete',
      transaction: tx,
      previousCommitment: prevCommitment,
    });

    await refreshData();
  };

  // Add Commitment
  const addCommitment = async (params: {
    title: string;
    counterpart: string;
    type: CommitmentType;
    totalAmount: number;
    currency: CurrencyCode;
    installmentsTotal?: number;
    dueDate?: string | null;
    notes?: string;
  }): Promise<Commitment> => {
    const nowIso = new Date().toISOString();
    const newCommitment: Commitment = {
      id: generateUUID(),
      title: params.title.trim(),
      counterpart: params.counterpart.trim(),
      type: params.type,
      totalAmount: params.totalAmount,
      paidAmount: 0,
      installmentsTotal: params.installmentsTotal || undefined,
      installmentsPaid: params.installmentsTotal ? 0 : undefined,
      currency: params.currency,
      dueDate: params.dueDate || null,
      notes: params.notes || '',
      isCompleted: false,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    await db.commitments.add(newCommitment);
    await refreshData();
    return newCommitment;
  };

  // Pay Commitment (Amortization linked with Daily Transactions + reversible via Undo)
  const payCommitment = async ({
    commitmentId,
    amount,
    categoryId,
    note,
    date,
  }: {
    commitmentId: string;
    amount: number;
    categoryId?: string;
    note?: string;
    date?: string;
  }) => {
    const commitment = await db.commitments.get(commitmentId);
    if (!commitment) return;

    const previousCommitmentSnapshot: Commitment = { ...commitment };

    const newPaidAmount = Math.min(commitment.totalAmount, commitment.paidAmount + amount);
    const isCompleted = newPaidAmount >= commitment.totalAmount;

    let newInstallmentsPaid = commitment.installmentsPaid;
    if (commitment.installmentsTotal) {
      if (isCompleted) {
        newInstallmentsPaid = commitment.installmentsTotal;
      } else {
        newInstallmentsPaid = Math.min(
          commitment.installmentsTotal,
          (commitment.installmentsPaid || 0) + 1
        );
      }
    }

    const nowIso = new Date().toISOString();
    await db.commitments.update(commitmentId, {
      paidAmount: newPaidAmount,
      installmentsPaid: newInstallmentsPaid,
      isCompleted,
      updatedAt: nowIso,
    });

    const txType: TransactionType = commitment.type === 'debt' ? 'expense' : 'income';
    const fallbackCategory = txType === 'expense' ? 'cat-hogar' : 'cat-otros-ingresos';
    const txCategory = categoryId || fallbackCategory;

    const installmentText = commitment.installmentsTotal
      ? `(Cuota ${newInstallmentsPaid}/${commitment.installmentsTotal})`
      : '';
    const defaultNote =
      commitment.type === 'debt'
        ? `Pago cuota a ${commitment.counterpart} ${installmentText}`.trim()
        : `Cobro cuota de ${commitment.counterpart} ${installmentText}`.trim();

    await addTransactionInternal(
      {
        amount,
        categoryId: txCategory,
        subTag: commitment.title,
        note: note || defaultNote,
        type: txType,
        currency: commitment.currency,
        commitmentId: commitment.id,
        date: date || selectedDate,
      },
      { previousCommitment: previousCommitmentSnapshot }
    );
  };

  // Update Commitment (edit person, title, amount, installments, due date, notes)
  const updateCommitment = async (
    id: string,
    updates: Partial<
      Pick<
        Commitment,
        'title' | 'counterpart' | 'type' | 'totalAmount' | 'currency' | 'installmentsTotal' | 'dueDate' | 'notes'
      >
    >
  ) => {
    const existing = await db.commitments.get(id);
    if (!existing) return;

    const nextTotal =
      updates.totalAmount !== undefined ? updates.totalAmount : existing.totalAmount;
    const nextPaid = Math.min(nextTotal, existing.paidAmount);
    const nextIsCompleted = nextTotal > 0 && nextPaid >= nextTotal;

    const nextInstallmentsTotal =
      updates.installmentsTotal !== undefined
        ? updates.installmentsTotal
        : existing.installmentsTotal;

    await db.commitments.update(id, {
      ...updates,
      title: updates.title !== undefined ? updates.title.trim() : existing.title,
      counterpart:
        updates.counterpart !== undefined ? updates.counterpart.trim() : existing.counterpart,
      totalAmount: nextTotal,
      paidAmount: nextPaid,
      installmentsTotal: nextInstallmentsTotal,
      installmentsPaid: nextInstallmentsTotal
        ? Math.min(nextInstallmentsTotal, existing.installmentsPaid || 0)
        : undefined,
      isCompleted: nextIsCompleted,
      updatedAt: new Date().toISOString(),
    });
    await refreshData();
  };

  // Add extra amount to an existing commitment (e.g., someone lends you more money later)
  const addAmountToCommitment = async (id: string, extraAmount: number, note?: string) => {
    if (!Number.isFinite(extraAmount) || extraAmount <= 0) return;
    const existing = await db.commitments.get(id);
    if (!existing) return;

    const nextTotal = existing.totalAmount + extraAmount;
    const noteSuffix = note?.trim() ? ` | +${extraAmount.toLocaleString('es-AR')}: ${note.trim()}` : '';
    const nextNotes = `${existing.notes || ''}${noteSuffix}`.trim().slice(0, 300);

    await db.commitments.update(id, {
      totalAmount: nextTotal,
      isCompleted: existing.paidAmount >= nextTotal,
      notes: nextNotes,
      updatedAt: new Date().toISOString(),
    });
    await refreshData();
  };

  // Retrieve full payment history for a commitment across all months
  const getCommitmentPayments = useCallback(async (commitmentId: string): Promise<Transaction[]> => {
    const list = await db.transactions
      .where('commitmentId')
      .equals(commitmentId)
      .filter((t) => !t.deletedAt)
      .toArray();

    return list.sort((a, b) => {
      const dateCmp = b.date.localeCompare(a.date);
      if (dateCmp !== 0) return dateCmp;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, []);

  // Delete Commitment (Soft-delete)
  const deleteCommitment = async (id: string) => {
    const nowIso = new Date().toISOString();
    await db.commitments.update(id, {
      deletedAt: nowIso,
      updatedAt: nowIso,
    });
    await refreshData();
  };

  // Add Reminder (Radar de Vencimientos)
  const addReminder = async (params: {
    title: string;
    amount: number;
    isVariableAmount?: boolean;
    currency: CurrencyCode;
    dueDate: string;
    categoryId: string;
    isRecurring: boolean;
    recurrenceInterval?: RecurrenceInterval;
    recurrenceDay?: number | null;
    notes?: string;
    alreadyPaid?: boolean;
    recordExpense?: boolean;
  }): Promise<Reminder> => {
    const nowIso = new Date().toISOString();
    const isVariable = Boolean(params.isVariableAmount || params.amount <= 0);
    const interval: RecurrenceInterval | undefined = params.isRecurring
      ? params.recurrenceInterval || 'monthly'
      : undefined;
    const recurrenceDay = params.isRecurring
      ? params.recurrenceDay || parseInt(params.dueDate.split('-')[2], 10)
      : null;

    const alreadyPaid = Boolean(params.alreadyPaid);
    const effectiveDueDate =
      alreadyPaid && params.isRecurring
        ? getNextUpcomingRecurringDueDate(params.dueDate, interval || 'monthly', recurrenceDay, getTodayString())
        : params.dueDate;
    const initialStatus: Reminder['status'] =
      alreadyPaid && !params.isRecurring ? 'paid' : 'pending';

    const newReminder: Reminder = {
      id: generateUUID(),
      title: params.title.trim(),
      amount: Math.max(0, params.amount),
      isVariableAmount: isVariable,
      currency: params.currency,
      dueDate: effectiveDueDate,
      categoryId: params.categoryId,
      isRecurring: params.isRecurring,
      recurrenceInterval: interval,
      recurrenceDay,
      notes: params.notes?.trim() || '',
      status: initialStatus,
      paidDate: alreadyPaid ? nowIso : null,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };

    await db.reminders.add(newReminder);

    if (alreadyPaid && params.recordExpense && newReminder.amount > 0) {
      await addTransactionInternal({
        amount: newReminder.amount,
        categoryId: newReminder.categoryId,
        subTag: newReminder.title,
        note: `Pago de servicio: ${newReminder.title}`,
        type: 'expense',
        currency: newReminder.currency,
        reminderId: newReminder.id,
        date: params.dueDate,
      });
    } else {
      await refreshData();
    }

    return newReminder;
  };

  // Update Reminder (edit title, due date, variable flag, amount, recurrence, notes)
  const updateReminder = async (
    id: string,
    updates: Partial<
      Pick<
        Reminder,
        | 'title'
        | 'amount'
        | 'isVariableAmount'
        | 'currency'
        | 'dueDate'
        | 'categoryId'
        | 'isRecurring'
        | 'recurrenceInterval'
        | 'recurrenceDay'
        | 'notes'
      >
    >
  ) => {
    const existing = await db.reminders.get(id);
    if (!existing) return;

    const nextIsRecurring =
      updates.isRecurring !== undefined ? updates.isRecurring : existing.isRecurring;
    const nextDueDate = updates.dueDate !== undefined ? updates.dueDate : existing.dueDate;
    const nextAmount =
      updates.amount !== undefined ? Math.max(0, updates.amount) : existing.amount;
    const nextIsVariable =
      updates.isVariableAmount !== undefined
        ? updates.isVariableAmount
        : existing.isVariableAmount;

    await db.reminders.update(id, {
      ...updates,
      title: updates.title !== undefined ? updates.title.trim() : existing.title,
      amount: nextAmount,
      isVariableAmount: Boolean(nextIsVariable),
      isRecurring: nextIsRecurring,
      recurrenceInterval: nextIsRecurring
        ? updates.recurrenceInterval || existing.recurrenceInterval || 'monthly'
        : undefined,
      recurrenceDay: nextIsRecurring
        ? updates.recurrenceDay || parseInt(nextDueDate.split('-')[2], 10)
        : null,
      notes: updates.notes !== undefined ? updates.notes.trim() : existing.notes,
      updatedAt: new Date().toISOString(),
    });
    await refreshData();
  };

  // Retrieve full payment history for a recurring reminder across all months
  const getReminderPayments = useCallback(async (reminderId: string): Promise<Transaction[]> => {
    const list = await db.transactions
      .where('reminderId')
      .equals(reminderId)
      .filter((t) => !t.deletedAt)
      .toArray();

    return list.sort((a, b) => {
      const dateCmp = b.date.localeCompare(a.date);
      if (dateCmp !== 0) return dateCmp;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, []);

  // Pay Reminder (1-Touch Service Payment + reversible via Undo)
  const payReminder = async (
    reminderId: string,
    customAmount?: number,
    paymentDate?: string
  ) => {
    const reminder = await db.reminders.get(reminderId);
    if (!reminder) return;

    const previousReminderSnapshot: Reminder = { ...reminder };
    const nowIso = new Date().toISOString();
    const amountToPay = customAmount !== undefined ? customAmount : reminder.amount;

    if (reminder.isRecurring) {
      const nextDueDate = getNextRecurringDueDate(
        reminder.dueDate,
        reminder.recurrenceInterval || 'monthly',
        reminder.recurrenceDay
      );
      await db.reminders.update(reminderId, {
        dueDate: nextDueDate,
        amount: amountToPay,
        paidDate: nowIso,
        updatedAt: nowIso,
        status: 'pending',
      });
    } else {
      await db.reminders.update(reminderId, {
        status: 'paid',
        amount: amountToPay,
        paidDate: nowIso,
        updatedAt: nowIso,
      });
    }

    await addTransactionInternal(
      {
        amount: amountToPay,
        categoryId: reminder.categoryId,
        subTag: reminder.title,
        note: `Pago de servicio: ${reminder.title}`,
        type: 'expense',
        currency: reminder.currency,
        reminderId: reminder.id,
        date: paymentDate || selectedDate,
      },
      { previousReminder: previousReminderSnapshot }
    );
  };

  // Mark an existing reminder period as already paid WITHOUT creating a duplicate expense transaction
  const markReminderAlreadyPaid = async (reminderId: string) => {
    const reminder = await db.reminders.get(reminderId);
    if (!reminder) return;

    const nowIso = new Date().toISOString();
    if (reminder.isRecurring) {
      const nextDueDate = getNextUpcomingRecurringDueDate(
        reminder.dueDate,
        reminder.recurrenceInterval || 'monthly',
        reminder.recurrenceDay,
        getTodayString()
      );
      await db.reminders.update(reminderId, {
        dueDate: nextDueDate,
        paidDate: nowIso,
        status: 'pending',
        updatedAt: nowIso,
      });
    } else {
      await db.reminders.update(reminderId, {
        status: 'paid',
        paidDate: nowIso,
        updatedAt: nowIso,
      });
    }
    await refreshData();
  };

  // Delete Reminder (Soft-delete)
  const deleteReminder = async (id: string) => {
    const nowIso = new Date().toISOString();
    await db.reminders.update(id, {
      deletedAt: nowIso,
      updatedAt: nowIso,
    });
    await refreshData();
  };

  // Set or calibrate opening balance anchor for a specific month (defaults to active month)
  const setMonthOpeningBalance = async (params: {
    month?: string;
    openingBalance: number;
    currency?: CurrencyCode;
    mode?: MonthBalanceMode;
    note?: string;
  }) => {
    const targetMonth = params.month || selectedDate.substring(0, 7);
    if (!/^\d{4}-\d{2}$/.test(targetMonth) || !Number.isFinite(params.openingBalance)) {
      return;
    }

    const anchor: MonthBalanceAnchor = {
      month: targetMonth,
      openingBalance: Math.round(params.openingBalance * 100) / 100,
      currency: params.currency || activeCurrency,
      mode: params.mode || 'manual',
      note: params.note ? params.note.trim().slice(0, 200) : '',
      updatedAt: new Date().toISOString(),
      deletedAt: null,
    };

    await db.monthBalances.put(anchor);
    await refreshData();
  };

  // Remove manual/calibrated anchor for a month via soft-delete tombstone so sync propagates removal
  const clearMonthOpeningBalance = async (month?: string) => {
    const targetMonth = month || selectedDate.substring(0, 7);
    const existing = await db.monthBalances.get(targetMonth);
    if (existing) {
      const nowIso = new Date().toISOString();
      await db.monthBalances.put({
        ...existing,
        updatedAt: nowIso,
        deletedAt: nowIso,
      });
    }
    await refreshData();
  };

  // Restore Backup JSON with strict schema validation and sanitization
  const restoreBackup = async (payload: {
    transactions?: Transaction[];
    categories?: Category[];
    commitments?: Commitment[];
    reminders?: Reminder[];
    monthBalances?: MonthBalanceAnchor[];
  }) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('El archivo de respaldo no tiene una estructura JSON válida.');
    }

    const hasRecognizedCollection =
      Array.isArray(payload.transactions) ||
      Array.isArray(payload.categories) ||
      Array.isArray(payload.commitments) ||
      Array.isArray(payload.reminders) ||
      Array.isArray(payload.monthBalances);

    if (!hasRecognizedCollection) {
      throw new Error('El respaldo no contiene colecciones válidas de Focus Budget.');
    }

    const nowIso = new Date().toISOString();

    if (Array.isArray(payload.categories) && payload.categories.length > 0) {
      const safeCategories: Category[] = payload.categories
        .filter(
          (c): c is Category =>
            Boolean(c) &&
            typeof c === 'object' &&
            typeof c.id === 'string' &&
            c.id.trim().length > 0 &&
            typeof c.name === 'string' &&
            c.name.trim().length > 0 &&
            (c.type === 'expense' || c.type === 'income')
        )
        .map((c, idx) => ({
          id: c.id.trim().slice(0, 64),
          name: c.name.trim().slice(0, 60),
          type: c.type,
          icon: typeof c.icon === 'string' && c.icon.trim() ? c.icon.trim().slice(0, 40) : 'Tag',
          color:
            typeof c.color === 'string' && /^#[0-9A-Fa-f]{3,8}$/.test(c.color.trim())
              ? c.color.trim()
              : '#6366F1',
          description: typeof c.description === 'string' ? c.description.slice(0, 200) : '',
          subTags: Array.isArray(c.subTags)
            ? c.subTags
                .filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0)
                .map((tag) => tag.trim().slice(0, 40))
                .slice(0, 30)
            : undefined,
          isSystem: Boolean(c.isSystem),
          sortOrder:
            typeof c.sortOrder === 'number' && Number.isFinite(c.sortOrder)
              ? c.sortOrder
              : idx + 1,
        }));

      if (safeCategories.length > 0) {
        await db.categories.bulkPut(safeCategories);
        const allCats = await db.categories.orderBy('sortOrder').toArray();
        setCategories(allCats);
      }
    }

    if (Array.isArray(payload.transactions)) {
      const safeTransactions: Transaction[] = payload.transactions
        .filter(
          (t): t is Transaction =>
            Boolean(t) &&
            typeof t === 'object' &&
            typeof t.id === 'string' &&
            t.id.trim().length > 0 &&
            typeof t.amount === 'number' &&
            Number.isFinite(t.amount) &&
            t.amount >= 0 &&
            typeof t.categoryId === 'string' &&
            t.categoryId.trim().length > 0 &&
            typeof t.date === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test(t.date)
        )
        .map((t) => ({
          id: t.id.trim().slice(0, 64),
          amount: t.amount,
          type: t.type === 'income' ? 'income' : 'expense',
          categoryId: t.categoryId.trim().slice(0, 64),
          subTag: typeof t.subTag === 'string' ? t.subTag.trim().slice(0, 60) : null,
          note: typeof t.note === 'string' ? t.note.slice(0, 300) : '',
          currency: t.currency === 'USD' ? 'USD' : 'ARS',
          exchangeRate:
            typeof t.exchangeRate === 'number' &&
            Number.isFinite(t.exchangeRate) &&
            t.exchangeRate > 0
              ? t.exchangeRate
              : 1400,
          date: t.date,
          commitmentId:
            typeof t.commitmentId === 'string' ? t.commitmentId.trim().slice(0, 64) : null,
          reminderId: typeof t.reminderId === 'string' ? t.reminderId.trim().slice(0, 64) : null,
          createdAt: typeof t.createdAt === 'string' ? t.createdAt : nowIso,
          updatedAt: typeof t.updatedAt === 'string' ? t.updatedAt : nowIso,
          deletedAt: typeof t.deletedAt === 'string' ? t.deletedAt : null,
        }));

      if (safeTransactions.length > 0) {
        await db.transactions.bulkPut(safeTransactions);
      }
    }

    if (Array.isArray(payload.commitments)) {
      const safeCommitments: Commitment[] = payload.commitments
        .filter(
          (c): c is Commitment =>
            Boolean(c) &&
            typeof c === 'object' &&
            typeof c.id === 'string' &&
            c.id.trim().length > 0 &&
            typeof c.title === 'string' &&
            c.title.trim().length > 0 &&
            typeof c.totalAmount === 'number' &&
            Number.isFinite(c.totalAmount) &&
            c.totalAmount >= 0 &&
            typeof c.paidAmount === 'number' &&
            Number.isFinite(c.paidAmount) &&
            c.paidAmount >= 0
        )
        .map((c) => ({
          id: c.id.trim().slice(0, 64),
          title: c.title.trim().slice(0, 100),
          counterpart:
            typeof c.counterpart === 'string' ? c.counterpart.trim().slice(0, 80) : '',
          type: c.type === 'credit' ? 'credit' : 'debt',
          totalAmount: c.totalAmount,
          paidAmount: Math.min(c.totalAmount, c.paidAmount),
          installmentsTotal:
            typeof c.installmentsTotal === 'number' &&
            Number.isFinite(c.installmentsTotal) &&
            c.installmentsTotal > 0
              ? Math.floor(c.installmentsTotal)
              : undefined,
          installmentsPaid:
            typeof c.installmentsPaid === 'number' &&
            Number.isFinite(c.installmentsPaid) &&
            c.installmentsPaid >= 0
              ? Math.floor(c.installmentsPaid)
              : undefined,
          currency: c.currency === 'USD' ? 'USD' : 'ARS',
          dueDate:
            typeof c.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.dueDate)
              ? c.dueDate
              : null,
          notes: typeof c.notes === 'string' ? c.notes.slice(0, 300) : '',
          isCompleted: Boolean(c.isCompleted) || c.paidAmount >= c.totalAmount,
          createdAt: typeof c.createdAt === 'string' ? c.createdAt : nowIso,
          updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : nowIso,
          deletedAt: typeof c.deletedAt === 'string' ? c.deletedAt : null,
        }));

      if (safeCommitments.length > 0) {
        await db.commitments.bulkPut(safeCommitments);
      }
    }

    if (Array.isArray(payload.reminders)) {
      const safeReminders: Reminder[] = payload.reminders
        .filter(
          (r): r is Reminder =>
            Boolean(r) &&
            typeof r === 'object' &&
            typeof r.id === 'string' &&
            r.id.trim().length > 0 &&
            typeof r.title === 'string' &&
            r.title.trim().length > 0 &&
            typeof r.amount === 'number' &&
            Number.isFinite(r.amount) &&
            r.amount >= 0 &&
            typeof r.dueDate === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test(r.dueDate)
        )
        .map((r) => ({
          id: r.id.trim().slice(0, 64),
          title: r.title.trim().slice(0, 100),
          amount: r.amount,
          isVariableAmount: Boolean(r.isVariableAmount || r.amount === 0),
          currency: r.currency === 'USD' ? 'USD' : 'ARS',
          dueDate: r.dueDate,
          categoryId:
            typeof r.categoryId === 'string' && r.categoryId.trim()
              ? r.categoryId.trim().slice(0, 64)
              : 'cat-hogar',
          isRecurring: Boolean(r.isRecurring),
          recurrenceInterval:
            typeof r.recurrenceInterval === 'string' &&
            VALID_RECURRENCE_INTERVALS.includes(r.recurrenceInterval as RecurrenceInterval)
              ? (r.recurrenceInterval as RecurrenceInterval)
              : r.isRecurring
              ? 'monthly'
              : undefined,
          recurrenceDay:
            typeof r.recurrenceDay === 'number' &&
            Number.isFinite(r.recurrenceDay) &&
            r.recurrenceDay >= 1 &&
            r.recurrenceDay <= 31
              ? Math.floor(r.recurrenceDay)
              : null,
          notes: typeof r.notes === 'string' ? r.notes.slice(0, 300) : '',
          status: r.status === 'paid' ? 'paid' : 'pending',
          paidDate: typeof r.paidDate === 'string' ? r.paidDate : null,
          createdAt: typeof r.createdAt === 'string' ? r.createdAt : nowIso,
          updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : nowIso,
          deletedAt: typeof r.deletedAt === 'string' ? r.deletedAt : null,
        }));

      if (safeReminders.length > 0) {
        await db.reminders.bulkPut(safeReminders);
      }
    }

    if (Array.isArray(payload.monthBalances)) {
      const safeMonthBalances: MonthBalanceAnchor[] = payload.monthBalances
        .filter(
          (b): b is MonthBalanceAnchor =>
            Boolean(b) &&
            typeof b === 'object' &&
            typeof b.month === 'string' &&
            /^\d{4}-\d{2}$/.test(b.month) &&
            typeof b.openingBalance === 'number' &&
            Number.isFinite(b.openingBalance)
        )
        .map((b) => ({
          month: b.month,
          openingBalance: Math.round(b.openingBalance * 100) / 100,
          currency: b.currency === 'USD' ? 'USD' : 'ARS',
          mode: b.mode === 'calibrated' ? 'calibrated' : 'manual',
          note: typeof b.note === 'string' ? b.note.slice(0, 200) : '',
          updatedAt: typeof b.updatedAt === 'string' ? b.updatedAt : nowIso,
        }));

      if (safeMonthBalances.length > 0) {
        await db.monthBalances.bulkPut(safeMonthBalances);
      }
    }

    await refreshData();
  };

  // Active sorted reminders for the Radar
  const activeReminders = useMemo(() => {
    return reminders
      .filter((r) => r.status === 'pending' && !r.deletedAt)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [reminders]);

  // Proactive upcoming alerts across reminders and optional debt due dates
  const upcomingAlerts = useMemo(() => {
    return buildUpcomingAlerts(reminders, commitments, notificationSettings);
  }, [reminders, commitments, notificationSettings]);

  // Dispatch deduplicated native notifications & update PWA app badge when alerts change or app returns to foreground
  useEffect(() => {
    void dispatchDueNotifications(upcomingAlerts, notificationSettings);

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void dispatchDueNotifications(upcomingAlerts, notificationSettings);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [upcomingAlerts, notificationSettings]);

  // Filter categories by current transaction type (expense vs income)
  const activeCategories = useMemo(() => {
    return categories.filter((c) => c.type === transactionType);
  }, [categories, transactionType]);

  // Resolve opening balance / carryover for the active month
  const currentCarryover = useMemo<CarryoverResolution>(() => {
    const currentMonth = selectedDate.substring(0, 7);
    const fallbackRate = exchangeRate?.venta || 1400;
    return resolveMonthOpeningBalance(
      currentMonth,
      monthBalances,
      carryoverTransactions,
      activeCurrency,
      fallbackRate
    );
  }, [selectedDate, monthBalances, carryoverTransactions, activeCurrency, exchangeRate]);

  // Calculate Totals for the current month using convertAmount
  const currentTotals = useMemo(() => {
    let income = 0;
    let expense = 0;
    const fallbackRate = exchangeRate?.venta || 1400;

    allTransactionsForMonth.forEach((tx) => {
      const rateToUse = tx.exchangeRate || fallbackRate;
      const val = convertAmount(tx.amount, tx.currency, activeCurrency, rateToUse);

      if (tx.type === 'income') {
        income += val;
      } else {
        expense += val;
      }
    });

    const balance = income - expense;
    const openingBalance = currentCarryover.amount;
    const availableBalance = openingBalance + balance;

    return {
      income,
      expense,
      balance,
      openingBalance,
      availableBalance,
    };
  }, [allTransactionsForMonth, activeCurrency, exchangeRate, currentCarryover]);

  // Calculate category totals for the donut dial
  const categoryTotals = useMemo(() => {
    const totals: Record<string, number> = {};
    const fallbackRate = exchangeRate?.venta || 1400;

    allTransactionsForMonth
      .filter((tx) => tx.type === transactionType)
      .forEach((tx) => {
        const rateToUse = tx.exchangeRate || fallbackRate;
        const val = convertAmount(tx.amount, tx.currency, activeCurrency, rateToUse);
        totals[tx.categoryId] = (totals[tx.categoryId] || 0) + val;
      });

    return totals;
  }, [allTransactionsForMonth, transactionType, activeCurrency, exchangeRate]);

  // Calculate Commitments & Freedom Metrics
  const commitmentsSummary = useMemo<CommitmentsSummary>(() => {
    let totalDebtRemaining = 0;
    let totalDebtPaid = 0;
    let totalDebtOriginal = 0;
    let totalCreditRemaining = 0;
    let totalCreditCollected = 0;

    const rate = exchangeRate?.venta || 1400;

    commitments.forEach((c) => {
      const total = convertAmount(c.totalAmount, c.currency, activeCurrency, rate);
      const paid = convertAmount(c.paidAmount, c.currency, activeCurrency, rate);
      const remaining = Math.max(0, total - paid);

      if (c.type === 'debt') {
        totalDebtOriginal += total;
        totalDebtPaid += paid;
        if (!c.isCompleted) {
          totalDebtRemaining += remaining;
        }
      } else {
        totalCreditCollected += paid;
        if (!c.isCompleted) {
          totalCreditRemaining += remaining;
        }
      }
    });

    const freedomPercentage =
      totalDebtOriginal > 0
        ? Math.min(100, (totalDebtPaid / totalDebtOriginal) * 100)
        : 100;

    return {
      totalDebtRemaining,
      totalDebtPaid,
      totalDebtOriginal,
      freedomPercentage,
      totalCreditRemaining,
      totalCreditCollected,
    };
  }, [commitments, activeCurrency, exchangeRate]);

  return (
    <BudgetContext.Provider
      value={{
        activeView,
        setActiveView,
        selectedDate,
        datePreset,
        setDatePreset,
        shiftMonth,
        activeCurrency,
        setActiveCurrency,
        transactionType,
        setTransactionType,
        exchangeRate,
        refreshExchangeRate,
        transactions,
        allTransactionsForMonth,
        categories,
        activeCategories,
        commitments,
        commitmentsSummary,
        reminders,
        activeReminders,
        notificationSettings,
        updateNotificationSettings,
        upcomingAlerts,
        isAlertBannerDismissed,
        dismissAlertBannerToday,
        lastAddedTransaction,
        lastUndoAction,
        isUndoVisible,
        keypadDraft,
        openKeypad,
        closeKeypad,
        isCategoryManagerOpen,
        editingCategoryId,
        openCategoryManager,
        closeCategoryManager,
        updateCategory,
        addSubTagToCategory,
        removeSubTagFromCategory,
        resetCategoriesToDefault,
        addTransaction,
        importTransactions,
        updateTransaction,
        undoLastTransaction,
        dismissUndo,
        deleteTransaction,
        addCommitment,
        updateCommitment,
        addAmountToCommitment,
        getCommitmentPayments,
        payCommitment,
        deleteCommitment,
        addReminder,
        updateReminder,
        getReminderPayments,
        payReminder,
        markReminderAlreadyPaid,
        deleteReminder,
        restoreBackup,
        monthBalances,
        currentCarryover,
        setMonthOpeningBalance,
        clearMonthOpeningBalance,
        currentTotals,
        categoryTotals,
        refreshData,
      }}
    >
      {children}
    </BudgetContext.Provider>
  );
};

export const useBudget = (): BudgetContextType => {
  const context = useContext(BudgetContext);
  if (!context) {
    throw new Error('useBudget must be used within a BudgetProvider');
  }
  return context;
};
