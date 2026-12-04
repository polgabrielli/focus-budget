import {
  type Category,
  type CurrencyCode,
  type Transaction,
  type TransactionType,
} from '../types';

export type CsvDelimiter = ';' | ',' | '\t';

export interface ParsedCsvFile {
  delimiter: CsvDelimiter;
  headers: string[];
  rows: string[][];
}

export interface CsvColumnMapping {
  date: number | null;
  amount: number | null;
  type: number | null;
  category: number | null;
  subTag: number | null;
  currency: number | null;
  note: number | null;
}

export interface ColumnDetectionResult {
  mapping: CsvColumnMapping;
  isNativeFormat: boolean;
}

export interface CsvImportRow {
  rowIndex: number; // 1-based data row number (header = 0)
  date: string; // YYYY-MM-DD
  amount: number;
  type: TransactionType;
  categoryId: string;
  rawCategory: string;
  categoryUnmatched: boolean;
  subTag: string | null;
  currency: CurrencyCode;
  note: string;
  isDuplicate: boolean;
  selected: boolean;
  error: string | null;
}

export interface CsvPreviewSummary {
  rows: CsvImportRow[];
  validCount: number;
  errorCount: number;
  duplicateCount: number;
  unmatchedCategories: string[];
}

export const MAX_CSV_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Normalizes text for accent-insensitive, case-insensitive matching.
 */
export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Strips the leading single-quote added by sanitizeSpreadsheetCell (CWE-1236)
 * when re-importing CSV files exported by Focus Budget.
 */
function stripSpreadsheetSanitizationQuote(value: string): string {
  if (value.length >= 2 && value.startsWith("'") && /^[=+\-@\t\r]/.test(value.slice(1))) {
    return value.slice(1);
  }
  return value;
}

/**
 * Auto-detects the most likely CSV delimiter from the first non-empty line.
 */
export function detectDelimiter(text: string): CsvDelimiter {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLineEnd = clean.search(/\r?\n/);
  const firstLine = firstLineEnd === -1 ? clean : clean.slice(0, firstLineEnd);

  const countOutsideQuotes = (char: string): number => {
    let inQuotes = false;
    let count = 0;
    for (let i = 0; i < firstLine.length; i++) {
      const ch = firstLine[i];
      if (ch === '"') {
        if (inQuotes && firstLine[i + 1] === '"') {
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (!inQuotes && ch === char) {
        count++;
      }
    }
    return count;
  };

  const semiCount = countOutsideQuotes(';');
  const commaCount = countOutsideQuotes(',');
  const tabCount = countOutsideQuotes('\t');

  if (semiCount >= commaCount && semiCount >= tabCount && semiCount > 0) return ';';
  if (tabCount > commaCount && tabCount > 0) return '\t';
  return ',';
}

/**
 * RFC-4180 compliant CSV parser supporting UTF-8 BOM, quoted fields, escaped quotes,
 * embedded newlines, and auto-detected delimiters (;, ,, \t).
 */
export function parseCsvText(rawText: string, explicitDelimiter?: CsvDelimiter): ParsedCsvFile {
  const text = rawText.replace(/^\uFEFF/, '');
  const delimiter = explicitDelimiter ?? detectDelimiter(text);

  const allRows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') {
        i++;
      }
      currentRow.push(currentField.trim());
      allRows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField.trim());
      allRows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  // Push last field/row if non-empty
  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    allRows.push(currentRow);
  }

  // Remove completely blank rows
  const nonEmptyRows = allRows.filter((row) => row.some((cell) => cell.trim() !== ''));
  if (nonEmptyRows.length === 0) {
    return { delimiter, headers: [], rows: [] };
  }

  const headers = nonEmptyRows[0];
  const rows = nonEmptyRows.slice(1);
  return { delimiter, headers, rows };
}

const HEADER_SYNONYMS: Record<keyof CsvColumnMapping, string[]> = {
  date: ['fecha', 'date', 'dia', 'fecha operacion', 'fecha movimiento', 'fecha valor'],
  amount: ['monto', 'importe', 'amount', 'valor', 'total', 'precio', 'monto ars', 'monto neto'],
  type: ['tipo', 'type', 'tipo movimiento', 'sentido', 'naturaleza'],
  category: ['categoria', 'category', 'rubro', 'categoria sugerida', 'categoriaid', 'categoryid'],
  subTag: ['sub etiqueta', 'subetiqueta', 'subtag', 'sub tag', 'etiqueta', 'tag', 'chip', 'subcategoria'],
  currency: ['moneda', 'currency', 'divisa'],
  note: ['nota', 'notas', 'note', 'descripcion', 'detalle', 'concepto', 'destinatario', 'comercio', 'referencia'],
};

/**
 * Auto-detects column indices from CSV headers and whether the file matches
 * Focus Budget's native CSV format.
 */
export function detectColumnMapping(headers: string[]): ColumnDetectionResult {
  const normalizedHeaders = headers.map((h) => normalizeText(h));
  const usedIndices = new Set<number>();

  const findMatch = (field: keyof CsvColumnMapping): number | null => {
    const synonyms = HEADER_SYNONYMS[field];
    // 1. Exact normalized match
    for (const syn of synonyms) {
      const idx = normalizedHeaders.findIndex((h, i) => !usedIndices.has(i) && h === syn);
      if (idx !== -1) {
        usedIndices.add(idx);
        return idx;
      }
    }
    // 2. StartsWith / includes match for longer column names (e.g. "Fecha (YYYY-MM-DD)")
    for (const syn of synonyms) {
      if (syn.length < 4) continue;
      const idx = normalizedHeaders.findIndex(
        (h, i) => !usedIndices.has(i) && (h.startsWith(`${syn} `) || h.includes(syn))
      );
      if (idx !== -1) {
        usedIndices.add(idx);
        return idx;
      }
    }
    return null;
  };

  const mapping: CsvColumnMapping = {
    date: findMatch('date'),
    type: findMatch('type'),
    category: findMatch('category'),
    subTag: findMatch('subTag'),
    amount: findMatch('amount'),
    currency: findMatch('currency'),
    note: findMatch('note'),
  };

  // Native Focus Budget format has exact headers for Fecha, Tipo, Categoría, Monto
  const hasNativeFecha = normalizedHeaders.includes('fecha');
  const hasNativeTipo = normalizedHeaders.includes('tipo');
  const hasNativeCategoria = normalizedHeaders.includes('categoria');
  const hasNativeMonto = normalizedHeaders.includes('monto');

  const isNativeFormat =
    hasNativeFecha &&
    hasNativeTipo &&
    hasNativeCategoria &&
    hasNativeMonto &&
    mapping.date !== null &&
    mapping.amount !== null;

  return { mapping, isNativeFormat };
}

/**
 * Parses common date formats into YYYY-MM-DD:
 * - YYYY-MM-DD (or ISO timestamp YYYY-MM-DDTHH:mm:ss)
 * - DD/MM/YYYY or DD-MM-YYYY
 * - DD/MM/YY or DD-MM-YY
 */
export function parseCsvDate(raw: string): string | null {
  const value = stripSpreadsheetSanitizationQuote(raw.trim());
  if (!value) return null;

  let year: number;
  let month: number;
  let day: number;

  // YYYY-MM-DD (with optional time suffix)
  const isoMatch = value.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    year = parseInt(isoMatch[1], 10);
    month = parseInt(isoMatch[2], 10);
    day = parseInt(isoMatch[3], 10);
  } else {
    // DD/MM/YYYY or DD/MM/YY (with optional time suffix)
    const dmyMatch = value.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2}|\d{4})(?:\s.*)?$/);
    if (!dmyMatch) return null;
    day = parseInt(dmyMatch[1], 10);
    month = parseInt(dmyMatch[2], 10);
    const rawYear = parseInt(dmyMatch[3], 10);
    year = dmyMatch[3].length === 2 ? 2000 + rawYear : rawYear;
  }

  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  // Validate real calendar date (e.g. rejects Feb 30)
  const check = new Date(year, month - 1, day);
  if (
    check.getFullYear() !== year ||
    check.getMonth() !== month - 1 ||
    check.getDate() !== day
  ) {
    return null;
  }

  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Parses Argentine (1.234,56) and standard (1,234.56 / 1234.56) numeric strings.
 * Returns absolute positive amount and whether the raw value was negative.
 */
export function parseCsvAmount(raw: string): { value: number; isNegative: boolean } | null {
  let cleaned = stripSpreadsheetSanitizationQuote(raw.trim());
  if (!cleaned) return null;

  // Remove currency symbols and spaces
  cleaned = cleaned.replace(/(?:ARS|USD|US\$|U\$S|\$)/gi, '').replace(/\s+/g, '');
  if (!cleaned) return null;

  let isNegative = false;
  if (cleaned.startsWith('-')) {
    isNegative = true;
    cleaned = cleaned.slice(1);
  } else if (cleaned.startsWith('+')) {
    cleaned = cleaned.slice(1);
  } else if (cleaned.startsWith('(') && cleaned.endsWith(')')) {
    isNegative = true;
    cleaned = cleaned.slice(1, -1);
  }

  if (!/^[\d.,]+$/.test(cleaned)) return null;

  const lastDot = cleaned.lastIndexOf('.');
  const lastComma = cleaned.lastIndexOf(',');

  let normalizedNumber: string;
  if (lastDot !== -1 && lastComma !== -1) {
    // Both separators present: whichever appears last is the decimal separator
    if (lastComma > lastDot) {
      // Argentine / EU: 1.234,56
      normalizedNumber = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // US: 1,234.56
      normalizedNumber = cleaned.replace(/,/g, '');
    }
  } else if (lastComma !== -1) {
    // Only comma present: check if it looks like thousands (e.g. 1,000) or decimal (12,50)
    const parts = cleaned.split(',');
    if (parts.length > 2) {
      normalizedNumber = cleaned.replace(/,/g, '');
    } else if (parts[1].length === 3 && parts[0].length >= 1) {
      // Ambiguous like 1,500 -> treat as thousands separator if 3 digits after comma and no decimals
      normalizedNumber = cleaned.replace(/,/g, '');
    } else {
      normalizedNumber = cleaned.replace(',', '.');
    }
  } else if (lastDot !== -1) {
    const parts = cleaned.split('.');
    if (parts.length > 2) {
      // Multiple dots: Argentine thousands (1.250.000)
      normalizedNumber = cleaned.replace(/\./g, '');
    } else if (parts[1].length === 3 && parts[0].length >= 1 && parts[0].length <= 3) {
      // e.g. 15.000 in Argentina -> thousands separator
      normalizedNumber = cleaned.replace(/\./g, '');
    } else {
      normalizedNumber = cleaned;
    }
  } else {
    normalizedNumber = cleaned;
  }

  const parsed = Number(normalizedNumber);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;

  return {
    value: Math.round(parsed * 100) / 100,
    isNegative,
  };
}

export function parseCsvType(raw: string): TransactionType | null {
  const norm = normalizeText(stripSpreadsheetSanitizationQuote(raw));
  if (!norm) return null;

  if (
    norm === 'gasto' ||
    norm === 'gastos' ||
    norm === 'egreso' ||
    norm === 'egresos' ||
    norm === 'debito' ||
    norm === 'expense' ||
    norm === 'salida'
  ) {
    return 'expense';
  }

  if (
    norm === 'ingreso' ||
    norm === 'ingresos' ||
    norm === 'credito' ||
    norm === 'income' ||
    norm === 'entrada' ||
    norm === 'abono'
  ) {
    return 'income';
  }

  return null;
}

export function parseCsvCurrency(raw: string): CurrencyCode {
  const norm = normalizeText(stripSpreadsheetSanitizationQuote(raw));
  if (
    norm === 'usd' ||
    norm === 'us' ||
    norm === 'dolar' ||
    norm === 'dolares' ||
    norm.includes('usd') ||
    norm.includes('dolar')
  ) {
    return 'USD';
  }
  return 'ARS';
}

export function getFallbackCategoryId(type: TransactionType, categories: Category[]): string {
  const preferredId = type === 'income' ? 'cat-otros-ingresos' : 'cat-despues-veo';
  if (categories.some((c) => c.id === preferredId)) {
    return preferredId;
  }
  const firstOfType = categories.find((c) => c.type === type);
  return firstOfType?.id || categories[0]?.id || preferredId;
}

/**
 * Matches a raw category string (name or ID) against existing categories,
 * ignoring case, accents, and emojis.
 */
export function matchCategory(
  rawCategory: string,
  type: TransactionType,
  categories: Category[]
): { categoryId: string; unmatched: boolean } {
  const trimmed = stripSpreadsheetSanitizationQuote(rawCategory.trim());
  if (!trimmed) {
    return { categoryId: getFallbackCategoryId(type, categories), unmatched: false };
  }

  const normInput = normalizeText(trimmed);
  const sameType = categories.filter((c) => c.type === type);
  const pools = [sameType, categories];

  for (const pool of pools) {
    // 1. Exact ID match
    const byId = pool.find((c) => c.id.toLowerCase() === trimmed.toLowerCase());
    if (byId) return { categoryId: byId.id, unmatched: false };

    // 2. Exact normalized name match
    const byName = pool.find((c) => normalizeText(c.name) === normInput);
    if (byName) return { categoryId: byName.id, unmatched: false };

    // 3. Unambiguous substring match (input >= 4 chars)
    if (normInput.length >= 4) {
      const partialMatches = pool.filter((c) => {
        const normCat = normalizeText(c.name);
        return normCat.includes(normInput) || (normCat.length >= 4 && normInput.includes(normCat));
      });
      if (partialMatches.length === 1) {
        return { categoryId: partialMatches[0].id, unmatched: false };
      }
    }
  }

  return {
    categoryId: getFallbackCategoryId(type, categories),
    unmatched: true,
  };
}

function buildDuplicateKey(
  date: string,
  amount: number,
  currency: CurrencyCode,
  type: TransactionType
): string {
  return `${date}|${amount.toFixed(2)}|${currency}|${type}`;
}

/**
 * Transforms parsed CSV rows + column mapping into validated preview rows,
 * including flexible category matching and duplicate detection against existing DB transactions.
 */
export function buildCsvImportPreview(
  rows: string[][],
  mapping: CsvColumnMapping,
  categories: Category[],
  existingTransactions: Transaction[]
): CsvPreviewSummary {
  // Check whether any row has a negative amount so we can infer type from sign when Type column is absent
  const hasSignedAmounts =
    mapping.amount !== null &&
    rows.some((row) => {
      const cell = row[mapping.amount as number] ?? '';
      const parsed = parseCsvAmount(cell);
      return parsed?.isNegative === true;
    });

  // Count existing non-deleted transactions per duplicate key
  const existingCounts = new Map<string, number>();
  for (const tx of existingTransactions) {
    if (tx.deletedAt) continue;
    const key = buildDuplicateKey(tx.date, tx.amount, tx.currency, tx.type);
    existingCounts.set(key, (existingCounts.get(key) ?? 0) + 1);
  }
  const matchedDupCounts = new Map<string, number>();

  const previewRows: CsvImportRow[] = [];
  const unmatchedSet = new Set<string>();

  rows.forEach((row, index) => {
    const getCell = (colIdx: number | null): string => {
      if (colIdx === null || colIdx < 0 || colIdx >= row.length) return '';
      return row[colIdx] ?? '';
    };

    const rawDate = getCell(mapping.date);
    const rawAmount = getCell(mapping.amount);
    const rawType = getCell(mapping.type);
    const rawCategory = stripSpreadsheetSanitizationQuote(getCell(mapping.category).trim());
    const rawSubTag = stripSpreadsheetSanitizationQuote(getCell(mapping.subTag).trim());
    const rawCurrency = getCell(mapping.currency);
    const rawNote = stripSpreadsheetSanitizationQuote(getCell(mapping.note).trim());

    const parsedDate = parseCsvDate(rawDate);
    const parsedAmount = parseCsvAmount(rawAmount);

    let error: string | null = null;
    if (!parsedDate) {
      error = rawDate ? `Fecha inválida ("${rawDate}")` : 'Falta la fecha';
    } else if (!parsedAmount) {
      error = rawAmount ? `Monto inválido ("${rawAmount}")` : 'Falta el monto';
    }

    // Determine type: explicit column > sign inference > default expense
    let txType: TransactionType = 'expense';
    const explicitType = parseCsvType(rawType);
    if (explicitType) {
      txType = explicitType;
    } else if (parsedAmount) {
      if (parsedAmount.isNegative) {
        txType = 'expense';
      } else if (hasSignedAmounts) {
        txType = 'income';
      } else {
        txType = 'expense';
      }
    }

    const currency = parseCsvCurrency(rawCurrency);
    const { categoryId, unmatched } = matchCategory(rawCategory, txType, categories);

    if (!error && unmatched && rawCategory) {
      unmatchedSet.add(rawCategory);
    }

    let isDuplicate = false;
    if (!error && parsedDate && parsedAmount) {
      const key = buildDuplicateKey(parsedDate, parsedAmount.value, currency, txType);
      const existingCount = existingCounts.get(key) ?? 0;
      const usedCount = matchedDupCounts.get(key) ?? 0;
      if (usedCount < existingCount) {
        isDuplicate = true;
        matchedDupCounts.set(key, usedCount + 1);
      }
    }

    previewRows.push({
      rowIndex: index + 1,
      date: parsedDate || '',
      amount: parsedAmount?.value ?? 0,
      type: txType,
      categoryId,
      rawCategory,
      categoryUnmatched: !error && unmatched,
      subTag: rawSubTag ? rawSubTag.slice(0, 40) : null,
      currency,
      note: rawNote.slice(0, 300),
      isDuplicate,
      selected: !error && !isDuplicate,
      error,
    });
  });

  const validCount = previewRows.filter((r) => !r.error).length;
  const errorCount = previewRows.length - validCount;
  const duplicateCount = previewRows.filter((r) => !r.error && r.isDuplicate).length;

  return {
    rows: previewRows,
    validCount,
    errorCount,
    duplicateCount,
    unmatchedCategories: Array.from(unmatchedSet),
  };
}

/**
 * Downloads a sample Focus Budget CSV template (UTF-8 BOM, semicolon delimited)
 * without Cotización Dólar.
 */
export function downloadCsvTemplate(): void {
  const headers = ['Fecha', 'Tipo', 'Categoría', 'Sub-etiqueta', 'Monto', 'Moneda', 'Nota'];
  const sampleRows = [
    ['2026-11-15', 'Gasto', 'Súper y Almacén', 'Supermercado', '45200.50', 'ARS', 'Compra semanal'],
    ['2026-11-01', 'Ingreso', 'Sueldo / Honorarios', 'Sueldo', '1500000', 'ARS', 'Acreditación mensual'],
  ];

  const lines = [headers.join(';'), ...sampleRows.map((r) => r.join(';'))];
  const csvContent = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', 'plantilla_focus_budget.csv');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
