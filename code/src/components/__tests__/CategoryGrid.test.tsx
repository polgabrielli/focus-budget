import React, { useState } from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { CategoryGrid } from '../Categories/CategoryGrid';
import { BudgetProvider } from '../../context/BudgetContext';
import { db } from '../../db/db';

const CategoryGridWrapper: React.FC<{ initialAmount?: string }> = ({ initialAmount = '0' }) => {
  const [amountStr, setAmountStr] = useState(initialAmount);
  const [note, setNote] = useState('');
  const [, setIsNoteOpen] = useState(false);

  return (
    <BudgetProvider>
      <div data-testid="current-amount">{amountStr}</div>
      <CategoryGrid
        amountStr={amountStr}
        setAmountStr={setAmountStr}
        note={note}
        setNote={setNote}
        setIsNoteOpen={setIsNoteOpen}
      />
    </BudgetProvider>
  );
};

describe('CategoryGrid Component (2-Touch Rule & Anti-Parálisis)', () => {
  beforeEach(async () => {
    await db.transactions.clear();
    await db.categories.clear();
  });

  it('displays warning when clicking category with amount 0', async () => {
    render(<CategoryGridWrapper initialAmount="0" />);

    await waitFor(() => {
      expect(screen.getByText('Súper y Almacén')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Súper y Almacén'));

    // Should display warning
    expect(screen.getByText(/¡Escribe un monto primero!/i)).toBeInTheDocument();

    // No transactions saved in DB
    const count = await db.transactions.count();
    expect(count).toBe(0);
  });

  it('saves instantly when clicking a category with amount > 0 (The 2-Touch Rule)', async () => {
    render(<CategoryGridWrapper initialAmount="2500" />);

    await waitFor(() => {
      expect(screen.getByText('Súper y Almacén')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Súper y Almacén'));

    await waitFor(async () => {
      const txs = await db.transactions.toArray();
      expect(txs).toHaveLength(1);
      expect(txs[0].amount).toBe(2500);
      expect(txs[0].categoryId).toBe('cat-super');
    });

    // Keypad amount should be reset to '0'
    expect(screen.getByTestId('current-amount')).toHaveTextContent('0');
  });

  it('renders "Después veo ⏳" anti-parálisis category and saves instantly', async () => {
    render(<CategoryGridWrapper initialAmount="800" />);

    await waitFor(() => {
      expect(screen.getByText('Después veo ⏳')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Después veo ⏳'));

    await waitFor(async () => {
      const txs = await db.transactions.toArray();
      expect(txs).toHaveLength(1);
      expect(txs[0].amount).toBe(800);
      expect(txs[0].categoryId).toBe('cat-despues-veo');
    });
  });

  it('renders "Salud y Bienestar" and "Personalizar" button in the grid', async () => {
    render(<CategoryGridWrapper initialAmount="0" />);

    await waitFor(() => {
      expect(screen.getByText('Salud y Bienestar')).toBeInTheDocument();
      expect(screen.getByText('Hogar y Fijos')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Personalizar categorías/i })).toBeInTheDocument();
    });
  });

  it('toggles between Gastos (-) and Ingresos (+) and updates visible categories', async () => {
    render(<CategoryGridWrapper initialAmount="0" />);

    const expenseBtn = screen.getByText('Gastos (-)').closest('button');
    const incomeBtn = screen.getByText('Ingresos (+)').closest('button');

    expect(expenseBtn).toBeInTheDocument();
    expect(incomeBtn).toBeInTheDocument();
    expect(expenseBtn?.className).toContain('bg-rose-500/20');
    expect(screen.getByText('Categorías de Gasto')).toBeInTheDocument();

    fireEvent.click(incomeBtn!);

    await waitFor(() => {
      expect(incomeBtn?.className).toContain('bg-emerald-500/20');
      expect(screen.getByText('Categorías de Ingreso')).toBeInTheDocument();
      expect(screen.getByText('Freelance / Ventas')).toBeInTheDocument();
    });
  });

  it('expands sub-tags for "Hija" and saves with chosen subTag', async () => {
    render(<CategoryGridWrapper initialAmount="15000" />);

    await waitFor(() => {
      expect(screen.getByText('Hija')).toBeInTheDocument();
    });

    // Click Hija category
    fireEvent.click(screen.getByText('Hija'));

    // Should display sub-tags
    await waitFor(() => {
      expect(screen.getByText('Pañales/Farmacia')).toBeInTheDocument();
      expect(screen.getByText('Niñera')).toBeInTheDocument();
      expect(screen.getByText('Cuota')).toBeInTheDocument();
    });

    // Click 'Pañales/Farmacia'
    fireEvent.click(screen.getByText('Pañales/Farmacia'));

    await waitFor(async () => {
      const txs = await db.transactions.toArray();
      expect(txs).toHaveLength(1);
      expect(txs[0].amount).toBe(15000);
      expect(txs[0].categoryId).toBe('cat-hija');
      expect(txs[0].subTag).toBe('Pañales/Farmacia');
    });

    // Reset amount
    expect(screen.getByTestId('current-amount')).toHaveTextContent('0');
  });
});
