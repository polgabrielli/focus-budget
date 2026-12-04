import { describe, it, expect } from 'vitest';
import {
  parseCsvText,
  detectColumnMapping,
  parseCsvDate,
  parseCsvAmount,
  matchCategory,
  buildCsvImportPreview,
} from '../csvImportService';
import { INITIAL_CATEGORIES } from '../../db/db';
import { type Transaction } from '../../types';

describe('csvImportService', () => {
  it('parses UTF-8 BOM semicolon CSV with quoted fields and escaped quotes', () => {
    const csv =
      '\uFEFFFecha;Tipo;Categoría;Sub-etiqueta;Monto;Moneda;Nota\r\n' +
      '2026-11-10;Gasto;Súper y Almacén;Supermercado;45200.50;ARS;"Compra ""grande""; ofertas"\r\n' +
      '2026-11-11;Ingreso;Sueldo / Honorarios;;1500000;ARS;Sueldo noviembre';

    const parsed = parseCsvText(csv);
    expect(parsed.delimiter).toBe(';');
    expect(parsed.headers).toEqual([
      'Fecha',
      'Tipo',
      'Categoría',
      'Sub-etiqueta',
      'Monto',
      'Moneda',
      'Nota',
    ]);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0][6]).toBe('Compra "grande"; ofertas');
  });

  it('auto-detects native Focus Budget format vs custom bank/MP CSV', () => {
    const nativeDetection = detectColumnMapping([
      'Fecha',
      'Tipo',
      'Categoría',
      'Sub-etiqueta',
      'Monto',
      'Moneda',
      'Cotización Dólar',
      'Nota',
    ]);
    expect(nativeDetection.isNativeFormat).toBe(true);
    expect(nativeDetection.mapping.date).toBe(0);
    expect(nativeDetection.mapping.type).toBe(1);
    expect(nativeDetection.mapping.category).toBe(2);
    expect(nativeDetection.mapping.amount).toBe(4);
    expect(nativeDetection.mapping.note).toBe(7);

    const customDetection = detectColumnMapping([
      'ID',
      'Fecha',
      'Origen',
      'Importe',
      'Divisa',
      'Destinatario',
    ]);
    expect(customDetection.isNativeFormat).toBe(false);
    expect(customDetection.mapping.date).toBe(1);
    expect(customDetection.mapping.amount).toBe(3);
    expect(customDetection.mapping.currency).toBe(4);
    expect(customDetection.mapping.note).toBe(5);
  });

  it('parses ISO, DD/MM/YYYY, and DD/MM/YY dates and rejects invalid dates', () => {
    expect(parseCsvDate('2026-11-15')).toBe('2026-11-15');
    expect(parseCsvDate('2026-11-15T14:30:00Z')).toBe('2026-11-15');
    expect(parseCsvDate('15/11/2026')).toBe('2026-11-15');
    expect(parseCsvDate('05/11/26')).toBe('2026-11-05');
    expect(parseCsvDate('30/02/2026')).toBeNull();
    expect(parseCsvDate('no-es-fecha')).toBeNull();
  });

  it('parses Argentine and standard amounts including signed values and formula quotes', () => {
    expect(parseCsvAmount('45.200,50')).toEqual({ value: 45200.5, isNegative: false });
    expect(parseCsvAmount('-12.500,00')).toEqual({ value: 12500, isNegative: true });
    expect(parseCsvAmount("'-6500")).toEqual({ value: 6500, isNegative: true });
    expect(parseCsvAmount('$ 1,234.56')).toEqual({ value: 1234.56, isNegative: false });
    expect(parseCsvAmount('15.000')).toEqual({ value: 15000, isNegative: false });
    expect(parseCsvAmount('0')).toBeNull();
    expect(parseCsvAmount('abc')).toBeNull();
  });

  it('matches categories flexibly (case/accent insensitive) and falls back to Después veo', () => {
    expect(matchCategory('Super y Almacen', 'expense', INITIAL_CATEGORIES)).toEqual({
      categoryId: 'cat-super',
      unmatched: false,
    });
    expect(matchCategory('cat-hija', 'expense', INITIAL_CATEGORIES)).toEqual({
      categoryId: 'cat-hija',
      unmatched: false,
    });
    expect(matchCategory('Mascotas', 'expense', INITIAL_CATEGORIES)).toEqual({
      categoryId: 'cat-despues-veo',
      unmatched: true,
    });
    expect(matchCategory('', 'income', INITIAL_CATEGORIES)).toEqual({
      categoryId: 'cat-otros-ingresos',
      unmatched: false,
    });
  });

  it('builds preview with signed type inference, unmatched categories, and duplicate detection', () => {
    const existing: Transaction[] = [
      {
        id: 'tx-1',
        amount: 12500,
        type: 'expense',
        categoryId: 'cat-super',
        subTag: null,
        currency: 'ARS',
        exchangeRate: 1400,
        date: '2026-11-10',
        note: 'Ya cargado',
        createdAt: '2026-11-10T10:00:00Z',
        updatedAt: '2026-11-10T10:00:00Z',
        deletedAt: null,
      },
    ];

    const rows = [
      ['2026-11-10', '-12500', 'ARS', 'Super y Almacen', 'Compra repetida'],
      ['2026-11-11', '-8000', 'ARS', 'Mascotas', 'Veterinaria'],
      ['2026-11-12', '50000', 'ARS', 'Sueldo / Honorarios', 'Cobro'],
      ['fecha-mala', '-1000', 'ARS', 'Hija', 'Error'],
    ];

    const mapping = {
      date: 0,
      amount: 1,
      type: null,
      category: 3,
      subTag: null,
      currency: 2,
      note: 4,
    };

    const preview = buildCsvImportPreview(rows, mapping, INITIAL_CATEGORIES, existing);

    expect(preview.validCount).toBe(3);
    expect(preview.errorCount).toBe(1);
    expect(preview.duplicateCount).toBe(1);
    expect(preview.unmatchedCategories).toEqual(['Mascotas']);

    // Row 1: duplicate -> unchecked by default
    expect(preview.rows[0].isDuplicate).toBe(true);
    expect(preview.rows[0].selected).toBe(false);
    expect(preview.rows[0].type).toBe('expense');

    // Row 2: unmatched category -> fallback to cat-despues-veo, selected
    expect(preview.rows[1].categoryId).toBe('cat-despues-veo');
    expect(preview.rows[1].categoryUnmatched).toBe(true);
    expect(preview.rows[1].selected).toBe(true);

    // Row 3: positive amount in signed CSV -> inferred income
    expect(preview.rows[2].type).toBe('income');
    expect(preview.rows[2].categoryId).toBe('cat-sueldo');
    expect(preview.rows[2].selected).toBe(true);

    // Row 4: error -> unselected
    expect(preview.rows[3].error).toContain('Fecha inválida');
    expect(preview.rows[3].selected).toBe(false);
  });
});
