import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ReportsAndAiModal } from '../Export/ReportsAndAiModal';
import { BudgetProvider } from '../../context/BudgetContext';
import { db } from '../../db/db';

describe('ReportsAndAiModal Component (Fase 4)', () => {
  beforeEach(async () => {
    await db.transactions.clear();
    await db.categories.clear();
    await db.commitments.clear();
    await db.reminders.clear();
  });

  it('renders all 3 tabs: Excel/CSV, IA Local, and Wi-Fi Sync', () => {
    render(
      <BudgetProvider>
        <ReportsAndAiModal onClose={vi.fn()} />
      </BudgetProvider>
    );

    expect(screen.getByRole('button', { name: /Excel \/ CSV/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /IA Local/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Wi-Fi Sync/i })).toBeInTheDocument();
  });

  it('allows switching to IA Local tab and copying the prompt', async () => {
    // Mock navigator.clipboard
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });

    render(
      <BudgetProvider>
        <ReportsAndAiModal onClose={vi.fn()} />
      </BudgetProvider>
    );

    // Switch to IA Local tab
    fireEvent.click(screen.getByRole('button', { name: /IA Local/i }));

    expect(screen.getAllByText(/LM Studio/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Vista previa del prompt/i)).toBeInTheDocument();

    // Click copy button
    const copyBtn = screen.getByRole('button', { name: /Copiar Prompt para LM Studio \/ Ollama/i });
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalled();
    });
  });

  it('allows switching to Wi-Fi Sync tab and shows E2EE QR pairing panel rejecting public/non-LAN QR payloads', async () => {
    render(
      <BudgetProvider>
        <ReportsAndAiModal onClose={vi.fn()} />
      </BudgetProvider>
    );

    // Switch to Wi-Fi Sync tab
    fireEvent.click(screen.getByRole('button', { name: /Wi-Fi Sync/i }));

    expect(screen.getByText(/Sincronización Segura Wi-Fi \(QR E2EE\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Escanear QR de mi PC/i }));

    // In jsdom without camera, scanner falls back cleanly to manual QR code paste
    const textarea = await screen.findByPlaceholderText(/focusbudget:\/\/pair/i);
    const maliciousQr = JSON.stringify({
      v: 1,
      pairingId: 'p1',
      desktopId: 'd1',
      desktopName: 'Attacker',
      urls: ['https://evil-external-site.com:47821'],
      pairingSecret: 'secret',
      desktopPubKey: 'pub',
      caFingerprint: 'AA:BB',
      expiresAt: Date.now() + 60_000,
    });
    fireEvent.change(textarea, { target: { value: maliciousQr } });
    fireEvent.click(screen.getByRole('button', { name: /^Vincular$/i }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        /no contiene direcciones HTTPS válidas de tu red local/i
      );
    });
  });

  it('imports a native Focus Budget CSV directly via preview and saves transactions to Dexie', async () => {
    render(
      <BudgetProvider>
        <ReportsAndAiModal onClose={vi.fn()} />
      </BudgetProvider>
    );

    // Wait for categories to seed
    await waitFor(async () => {
      expect(await db.categories.count()).toBeGreaterThan(0);
    });

    // Switch to Importar CSV mode
    fireEvent.click(screen.getByRole('button', { name: /Importar CSV/i }));

    const csvContent =
      'Fecha;Tipo;Categoría;Sub-etiqueta;Monto;Moneda;Nota\n' +
      '2026-11-15;Gasto;Súper y Almacén;Supermercado;25000;ARS;Compra semanal\n' +
      '2026-11-16;Gasto;Mascotas;;9500;ARS;Alimento perro';

    const file = new File([csvContent], 'gastos_noviembre.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'text', {
      value: () => Promise.resolve(csvContent),
    });

    const input = screen.getByLabelText(/Seleccionar archivo CSV/i);
    fireEvent.change(input, { target: { files: [file] } });

    // Native format skips column mapper and goes straight to preview
    await waitFor(() => {
      expect(screen.getByText(/Importar 2 movimientos/i)).toBeInTheDocument();
    });

    // Unmatched category warning appears for "Mascotas"
    expect(screen.getByText(/Categorías no reconocidas/i)).toBeInTheDocument();

    // Confirm import
    fireEvent.click(screen.getByRole('button', { name: /Importar 2 movimientos/i }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/2 movimientos importados/i);
    });

    const saved = await db.transactions.toArray();
    expect(saved).toHaveLength(2);
    expect(saved.find((t) => t.note === 'Compra semanal')?.categoryId).toBe('cat-super');
    expect(saved.find((t) => t.note === 'Alimento perro')?.categoryId).toBe('cat-despues-veo');
  });
});
