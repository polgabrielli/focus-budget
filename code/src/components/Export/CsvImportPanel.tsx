import React, { useState, useRef, useMemo } from 'react';
import { useBudget } from '../../context/BudgetContext';
import { db } from '../../db/db';
import { type Transaction } from '../../types';
import {
  MAX_CSV_FILE_BYTES,
  parseCsvText,
  detectColumnMapping,
  buildCsvImportPreview,
  downloadCsvTemplate,
  type ParsedCsvFile,
  type CsvColumnMapping,
  type CsvImportRow,
} from '../../services/csvImportService';
import {
  Upload,
  FileSpreadsheet,
  AlertTriangle,
  CheckCircle2,
  SlidersHorizontal,
  Download,
  RotateCcw,
  Calendar,
} from 'lucide-react';

interface CsvImportPanelProps {
  onImportComplete?: () => void;
}

type ImportStep = 'upload' | 'mapping' | 'preview' | 'done';

const MAPPING_FIELDS: Array<{
  key: keyof CsvColumnMapping;
  label: string;
  required?: boolean;
  hint?: string;
}> = [
  { key: 'date', label: 'Fecha', required: true },
  { key: 'amount', label: 'Monto', required: true },
  { key: 'type', label: 'Tipo (Gasto/Ingreso)', hint: 'Si falta, negativos = Gasto' },
  { key: 'category', label: 'Categoría', hint: 'Vacío → Después veo ⏳' },
  { key: 'subTag', label: 'Sub-etiqueta' },
  { key: 'currency', label: 'Moneda', hint: 'Por defecto ARS' },
  { key: 'note', label: 'Nota / Destinatario' },
];

export const CsvImportPanel: React.FC<CsvImportPanelProps> = ({ onImportComplete }) => {
  const { categories, importTransactions, setDatePreset, selectedDate } = useBudget();

  const [step, setStep] = useState<ImportStep>('upload');
  const [fileName, setFileName] = useState<string>('');
  const [parsedFile, setParsedFile] = useState<ParsedCsvFile | null>(null);
  const [mapping, setMapping] = useState<CsvColumnMapping>({
    date: null,
    amount: null,
    type: null,
    category: null,
    subTag: null,
    currency: null,
    note: null,
  });
  const [previewRows, setPreviewRows] = useState<CsvImportRow[]>([]);
  const [existingTxsCache, setExistingTxsCache] = useState<Transaction[]>([]);
  const [rowFilter, setRowFilter] = useState<'all' | 'duplicates' | 'errors'>('all');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importedCount, setImportedCount] = useState(0);
  const [importedFirstDate, setImportedFirstDate] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const resetFlow = () => {
    setStep('upload');
    setFileName('');
    setParsedFile(null);
    setPreviewRows([]);
    setRowFilter('all');
    setErrorMessage(null);
    setImportedCount(0);
    setImportedFirstDate(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const generatePreview = (
    file: ParsedCsvFile,
    colMapping: CsvColumnMapping,
    existingTxs: Transaction[]
  ) => {
    const summary = buildCsvImportPreview(file.rows, colMapping, categories, existingTxs);
    setPreviewRows(summary.rows);
    setRowFilter('all');
    setStep('preview');
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);

    try {
      if (file.size > MAX_CSV_FILE_BYTES) {
        throw new Error('El archivo excede el tamaño máximo permitido de 5 MB.');
      }

      const text = await file.text();
      const parsed = parseCsvText(text);

      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        throw new Error('El archivo CSV está vacío o no tiene filas de datos.');
      }

      const existingTxs = await db.transactions.filter((t) => !t.deletedAt).toArray();
      setExistingTxsCache(existingTxs);

      const detection = detectColumnMapping(parsed.headers);
      setFileName(file.name);
      setParsedFile(parsed);
      setMapping(detection.mapping);

      if (detection.isNativeFormat) {
        generatePreview(parsed, detection.mapping, existingTxs);
      } else {
        setStep('mapping');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(msg);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleMappingChange = (field: keyof CsvColumnMapping, value: string) => {
    setMapping((prev) => ({
      ...prev,
      [field]: value === '' ? null : Number(value),
    }));
  };

  const handleContinueToPreview = () => {
    if (!parsedFile || mapping.date === null || mapping.amount === null) return;
    generatePreview(parsedFile, mapping, existingTxsCache);
  };

  const toggleRowSelection = (rowIndex: number) => {
    setPreviewRows((prev) =>
      prev.map((row) =>
        row.rowIndex === rowIndex && !row.error ? { ...row, selected: !row.selected } : row
      )
    );
  };

  const updateRowCategory = (rowIndex: number, newCategoryId: string) => {
    const matchedCat = categories.find((c) => c.id === newCategoryId);
    setPreviewRows((prev) =>
      prev.map((row) =>
        row.rowIndex === rowIndex
          ? {
              ...row,
              categoryId: newCategoryId,
              type: matchedCat?.type ?? row.type,
              categoryUnmatched: false,
            }
          : row
      )
    );
  };

  const bulkReassignUnknownCategory = (rawCatName: string, newCategoryId: string) => {
    const matchedCat = categories.find((c) => c.id === newCategoryId);
    setPreviewRows((prev) =>
      prev.map((row) =>
        row.categoryUnmatched && row.rawCategory === rawCatName
          ? {
              ...row,
              categoryId: newCategoryId,
              type: matchedCat?.type ?? row.type,
              categoryUnmatched: false,
            }
          : row
      )
    );
  };

  const stats = useMemo(() => {
    let selectedCount = 0;
    let duplicateCount = 0;
    let errorCount = 0;
    const unmatchedMap = new Map<string, number>();

    for (const row of previewRows) {
      if (row.error) {
        errorCount++;
      } else {
        if (row.selected) selectedCount++;
        if (row.isDuplicate) duplicateCount++;
        if (row.categoryUnmatched && row.rawCategory) {
          unmatchedMap.set(row.rawCategory, (unmatchedMap.get(row.rawCategory) ?? 0) + 1);
        }
      }
    }

    return {
      total: previewRows.length,
      selectedCount,
      duplicateCount,
      errorCount,
      unmatchedEntries: Array.from(unmatchedMap.entries()),
    };
  }, [previewRows]);

  const visibleRows = useMemo(() => {
    if (rowFilter === 'duplicates') return previewRows.filter((r) => !r.error && r.isDuplicate);
    if (rowFilter === 'errors') return previewRows.filter((r) => Boolean(r.error));
    return previewRows;
  }, [previewRows, rowFilter]);

  const handleConfirmImport = async () => {
    const rowsToImport = previewRows.filter((r) => r.selected && !r.error);
    if (rowsToImport.length === 0) return;

    setIsImporting(true);
    setErrorMessage(null);
    try {
      const count = await importTransactions(
        rowsToImport.map((r) => ({
          amount: r.amount,
          categoryId: r.categoryId,
          subTag: r.subTag,
          note: r.note,
          type: r.type,
          currency: r.currency,
          date: r.date,
        }))
      );

      // Find most recent date among imported rows so user can jump straight to that month
      const sortedDates = rowsToImport.map((r) => r.date).sort();
      setImportedFirstDate(sortedDates[sortedDates.length - 1] ?? null);
      setImportedCount(count);
      setStep('done');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(`Error al guardar los movimientos: ${msg}`);
    } finally {
      setIsImporting(false);
    }
  };

  const formatAmount = (amount: number, currency: string) => {
    const prefix = currency === 'USD' ? 'US$' : '$';
    return `${prefix} ${amount.toLocaleString('es-AR', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    })}`;
  };

  // STEP 1: UPLOAD
  if (step === 'upload') {
    return (
      <div className="flex flex-col gap-3.5 animate-fadeIn">
        <p className="text-xs text-slate-300 leading-relaxed">
          Subí un archivo <strong>.csv</strong> con tus movimientos. Si tiene el formato de Focus
          Budget pasa directo a vista previa; si trae otras columnas, podés mapearlas en 1 paso.
        </p>

        <label className="w-full py-6 px-4 bg-surfaceElevated hover:bg-surfaceHighlight border-2 border-dashed border-indigo-500/40 hover:border-indigo-400 rounded-2xl flex flex-col items-center justify-center gap-2 cursor-pointer transition-colors active-press">
          <div className="w-10 h-10 rounded-xl bg-indigo-500/15 text-indigo-400 flex items-center justify-center">
            <Upload className="w-5 h-5" />
          </div>
          <span className="text-xs font-bold text-white">Seleccionar archivo CSV (.csv)</span>
          <span className="text-[11px] text-slate-400">
            Detecta separador (<code>;</code> o <code>,</code>), fechas y duplicados
          </span>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv,text/plain"
            onChange={handleFileChange}
            className="sr-only"
            aria-label="Seleccionar archivo CSV"
          />
        </label>

        <button
          type="button"
          onClick={downloadCsvTemplate}
          className="w-full py-2.5 px-3 min-h-[40px] bg-surfaceElevated hover:bg-surfaceHighlight text-slate-300 hover:text-white text-xs font-semibold rounded-xl border border-surfaceBorder flex items-center justify-center gap-1.5 active-press transition-colors"
        >
          <Download className="w-3.5 h-3.5 text-indigo-400" />
          <span>Descargar plantilla CSV de ejemplo</span>
        </button>

        {errorMessage && (
          <div
            role="alert"
            className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-xs text-rose-300 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}
      </div>
    );
  }

  // STEP 2: COLUMN MAPPING
  if (step === 'mapping' && parsedFile) {
    const sampleRow = parsedFile.rows[0] ?? [];
    const canContinue = mapping.date !== null && mapping.amount !== null;

    return (
      <div className="flex flex-col gap-3.5 animate-fadeIn">
        <div className="flex items-center justify-between bg-surfaceElevated border border-surfaceBorder rounded-xl px-3 py-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <FileSpreadsheet className="w-4 h-4 text-indigo-400 shrink-0" />
            <span className="font-semibold text-white truncate">{fileName}</span>
          </div>
          <span className="text-slate-400 font-mono shrink-0 ml-2">
            {parsedFile.rows.length} filas
          </span>
        </div>

        <p className="text-xs text-slate-400">
          Asociá las columnas de tu CSV con los campos de Focus Budget:
        </p>

        <div className="flex flex-col gap-2">
          {MAPPING_FIELDS.map((field) => {
            const selectedIdx = mapping[field.key];
            const sampleVal =
              selectedIdx !== null && sampleRow[selectedIdx] ? sampleRow[selectedIdx] : null;

            return (
              <div
                key={field.key}
                className="bg-surfaceElevated border border-surfaceBorder rounded-xl p-2.5 flex flex-col gap-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor={`csv-map-${field.key}`}
                    className="text-xs font-semibold text-slate-200"
                  >
                    {field.label}
                    {field.required && <span className="text-rose-400 ml-0.5">*</span>}
                  </label>
                  <select
                    id={`csv-map-${field.key}`}
                    value={selectedIdx === null ? '' : String(selectedIdx)}
                    onChange={(e) => handleMappingChange(field.key, e.target.value)}
                    className="bg-background border border-surfaceBorder rounded-lg px-2.5 py-1.5 text-xs text-white max-w-[190px] focus:outline-none focus:border-indigo-500"
                  >
                    <option value="">— No importar —</option>
                    {parsedFile.headers.map((header, idx) => (
                      <option key={`${header}-${idx}`} value={String(idx)}>
                        {header || `Columna ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>{field.hint || ''}</span>
                  {sampleVal && (
                    <span className="font-mono text-indigo-300 truncate max-w-[180px]">
                      Ej: {sampleVal}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={resetFlow}
            className="py-3 min-h-[42px] bg-surfaceElevated hover:bg-surfaceHighlight text-slate-300 text-xs font-bold rounded-xl border border-surfaceBorder active-press"
          >
            Cambiar archivo
          </button>
          <button
            type="button"
            disabled={!canContinue}
            onClick={handleContinueToPreview}
            className="py-3 min-h-[42px] bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold rounded-xl active-press"
          >
            Ver vista previa
          </button>
        </div>
      </div>
    );
  }

  // STEP 3: PREVIEW & CONFIRM
  if (step === 'preview') {
    return (
      <div className="flex flex-col gap-3 animate-fadeIn">
        {/* File & counters summary */}
        <div className="bg-surfaceElevated border border-surfaceBorder rounded-2xl p-3 flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-white truncate max-w-[65%]">{fileName}</span>
            <button
              type="button"
              onClick={() => setStep('mapping')}
              className="text-[11px] text-indigo-300 hover:text-indigo-200 font-semibold flex items-center gap-1"
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span>Columnas</span>
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-center tabular-nums">
            <div className="bg-background rounded-xl p-2 border border-surfaceBorder/60">
              <div className="text-sm font-bold text-emerald-400">{stats.selectedCount}</div>
              <div className="text-[10px] text-slate-400">A importar</div>
            </div>
            <div className="bg-background rounded-xl p-2 border border-surfaceBorder/60">
              <div className="text-sm font-bold text-amber-400">{stats.duplicateCount}</div>
              <div className="text-[10px] text-slate-400">Duplicados</div>
            </div>
            <div className="bg-background rounded-xl p-2 border border-surfaceBorder/60">
              <div className="text-sm font-bold text-rose-400">{stats.errorCount}</div>
              <div className="text-[10px] text-slate-400">Errores</div>
            </div>
          </div>
        </div>

        {/* Unmatched categories quick bulk reassignment */}
        {stats.unmatchedEntries.length > 0 && (
          <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-3 flex flex-col gap-2">
            <div className="flex items-start gap-2 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
              <span>
                Categorías no reconocidas (asignadas a <strong>Después veo ⏳</strong>). Podés
                reasignarlas antes de importar:
              </span>
            </div>
            <div className="flex flex-col gap-1.5">
              {stats.unmatchedEntries.map(([rawCat, count]) => (
                <div key={rawCat} className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-200 truncate">
                    &ldquo;{rawCat}&rdquo; <span className="text-slate-400">({count})</span>
                  </span>
                  <select
                    aria-label={`Reasignar categoría ${rawCat}`}
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) bulkReassignUnknownCategory(rawCat, e.target.value);
                    }}
                    className="bg-background border border-surfaceBorder rounded-lg px-2 py-1 text-xs text-white max-w-[165px] focus:outline-none focus:border-indigo-500"
                  >
                    <option value="">Dejar en Después veo</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Filter pills when duplicates or errors exist */}
        {(stats.duplicateCount > 0 || stats.errorCount > 0) && (
          <div className="flex items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => setRowFilter('all')}
              className={`px-2.5 py-1 rounded-lg font-semibold border ${
                rowFilter === 'all'
                  ? 'bg-indigo-600/20 text-indigo-200 border-indigo-500/40'
                  : 'bg-surfaceElevated text-slate-400 border-surfaceBorder'
              }`}
            >
              Todos ({stats.total})
            </button>
            {stats.duplicateCount > 0 && (
              <button
                type="button"
                onClick={() => setRowFilter('duplicates')}
                className={`px-2.5 py-1 rounded-lg font-semibold border ${
                  rowFilter === 'duplicates'
                    ? 'bg-amber-500/20 text-amber-200 border-amber-500/40'
                    : 'bg-surfaceElevated text-slate-400 border-surfaceBorder'
                }`}
              >
                Duplicados ({stats.duplicateCount})
              </button>
            )}
            {stats.errorCount > 0 && (
              <button
                type="button"
                onClick={() => setRowFilter('errors')}
                className={`px-2.5 py-1 rounded-lg font-semibold border ${
                  rowFilter === 'errors'
                    ? 'bg-rose-500/20 text-rose-200 border-rose-500/40'
                    : 'bg-surfaceElevated text-slate-400 border-surfaceBorder'
                }`}
              >
                Errores ({stats.errorCount})
              </button>
            )}
          </div>
        )}

        {/* Scrollable Preview Rows */}
        <div className="max-h-56 overflow-y-auto flex flex-col gap-1.5 pr-0.5">
          {visibleRows.map((row) => (
            <div
              key={row.rowIndex}
              className={`p-2.5 rounded-xl border text-xs flex flex-col gap-1.5 transition-colors ${
                row.error
                  ? 'bg-rose-500/5 border-rose-500/30 opacity-80'
                  : row.isDuplicate && !row.selected
                    ? 'bg-amber-500/5 border-amber-500/25 opacity-75'
                    : 'bg-surfaceElevated border-surfaceBorder'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={row.selected}
                    disabled={Boolean(row.error)}
                    onChange={() => toggleRowSelection(row.rowIndex)}
                    className="rounded border-slate-600 text-indigo-600 focus:ring-indigo-500"
                    aria-label={`Seleccionar fila ${row.rowIndex}`}
                  />
                  <span className="font-mono text-[11px] text-slate-400 shrink-0">
                    {row.date || `Fila ${row.rowIndex}`}
                  </span>
                  <span className="text-slate-200 truncate">
                    {row.note || row.subTag || row.rawCategory || 'Sin nota'}
                  </span>
                </label>

                {!row.error && (
                  <span
                    className={`font-mono font-bold tabular-nums shrink-0 ${
                      row.type === 'income' ? 'text-emerald-400' : 'text-white'
                    }`}
                  >
                    {row.type === 'income' ? '+' : '-'}
                    {formatAmount(row.amount, row.currency)}
                  </span>
                )}
              </div>

              {row.error ? (
                <div className="text-[11px] text-rose-300 pl-6">{row.error}</div>
              ) : (
                <div className="flex items-center justify-between gap-2 pl-6">
                  <select
                    aria-label={`Categoría fila ${row.rowIndex}`}
                    value={row.categoryId}
                    onChange={(e) => updateRowCategory(row.rowIndex, e.target.value)}
                    className="bg-background border border-surfaceBorder rounded-lg px-2 py-1 text-[11px] text-slate-200 max-w-[180px] focus:outline-none focus:border-indigo-500"
                  >
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>

                  <div className="flex items-center gap-1.5">
                    {row.subTag && (
                      <span className="px-1.5 py-0.5 rounded bg-surfaceHighlight text-[10px] text-slate-300">
                        {row.subTag}
                      </span>
                    )}
                    {row.isDuplicate && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-[10px] font-semibold text-amber-300">
                        Duplicado
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="p-2.5 bg-rose-500/10 border border-rose-500/30 rounded-xl text-xs text-rose-300"
          >
            {errorMessage}
          </div>
        )}

        {/* Footer actions */}
        <div className="grid grid-cols-3 gap-2 pt-1">
          <button
            type="button"
            onClick={resetFlow}
            className="py-3 min-h-[44px] bg-surfaceElevated hover:bg-surfaceHighlight text-slate-300 text-xs font-bold rounded-xl border border-surfaceBorder active-press"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={stats.selectedCount === 0 || isImporting}
            onClick={handleConfirmImport}
            className="col-span-2 py-3 min-h-[44px] bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold rounded-xl active-press transition-colors"
          >
            {isImporting
              ? 'Importando...'
              : `Importar ${stats.selectedCount} movimiento${stats.selectedCount === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    );
  }

  // STEP 4: DONE
  const importedMonth = importedFirstDate?.substring(0, 7);
  const currentMonth = selectedDate.substring(0, 7);
  const isDifferentMonth = Boolean(importedMonth && importedMonth !== currentMonth);

  return (
    <div className="flex flex-col gap-3.5 animate-fadeIn">
      <div
        role="status"
        className="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4 flex flex-col items-center text-center gap-2"
      >
        <CheckCircle2 className="w-8 h-8 text-emerald-400" />
        <h3 className="text-sm font-bold text-white">
          ¡{importedCount} movimiento{importedCount === 1 ? '' : 's'} importado
          {importedCount === 1 ? '' : 's'}!
        </h3>
        <p className="text-xs text-slate-300">
          Ya quedaron guardados en tu dispositivo y reflejados en tus totales.
        </p>
      </div>

      {isDifferentMonth && importedFirstDate && (
        <button
          type="button"
          onClick={() => {
            setDatePreset('custom', importedFirstDate);
            onImportComplete?.();
          }}
          className="w-full py-3 min-h-[44px] bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-2xl flex items-center justify-center gap-2 active-press"
        >
          <Calendar className="w-4 h-4" />
          <span>Ver mes importado ({importedMonth})</span>
        </button>
      )}

      <button
        type="button"
        onClick={resetFlow}
        className="w-full py-3 min-h-[42px] bg-surfaceElevated hover:bg-surfaceHighlight text-slate-200 text-xs font-bold rounded-2xl border border-surfaceBorder flex items-center justify-center gap-2 active-press"
      >
        <RotateCcw className="w-3.5 h-3.5" />
        <span>Importar otro archivo CSV</span>
      </button>
    </div>
  );
};
