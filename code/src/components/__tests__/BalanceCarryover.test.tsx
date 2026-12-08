import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BudgetProvider, useBudget } from '../../context/BudgetContext';
import { BudgetDial } from '../Dial/BudgetDial';
import { db } from '../../db/db';

const MonthShifterHelper = () => {
  const { shiftMonth, selectedDate, restoreBackup } = useBudget();
  return (
    <div>
      <span data-testid="active-month">{selectedDate.substring(0, 7)}</span>
      <button type="button" onClick={() => shiftMonth(1)}>
        Mes Siguiente
      </button>
      <button
        type="button"
        onClick={() =>
          restoreBackup({
            monthBalances: [
              {
                month: selectedDate.substring(0, 7),
                openingBalance: -50000,
                currency: 'ARS',
                mode: 'manual',
                note: 'Descubierto backup',
                updatedAt: new Date().toISOString(),
              },
            ],
          })
        }
      >
        Restaurar Arrastre
      </button>
    </div>
  );
};

describe('Balance Carryover & Calibration UI', () => {
  beforeEach(async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Offline in tests'));
    await db.transactions.clear();
    await db.categories.clear();
    await db.commitments.clear();
    await db.reminders.clear();
    await db.monthBalances.clear();
  });

  it('calibrates current balance against real bank balance without altering category expenses and rolls over to next month', async () => {
    const today = new Date();
    const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    const txDate = `${currentMonth}-05`;

    await db.transactions.bulkAdd([
      {
        id: 'inc-1',
        amount: 1000000,
        type: 'income',
        categoryId: 'cat-sueldo',
        currency: 'ARS',
        exchangeRate: 1400,
        date: txDate,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        deletedAt: null,
      },
      {
        id: 'exp-1',
        amount: 300000,
        type: 'expense',
        categoryId: 'cat-super',
        currency: 'ARS',
        exchangeRate: 1400,
        date: txDate,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        deletedAt: null,
      },
    ]);

    render(
      <BudgetProvider>
        <MonthShifterHelper />
        <BudgetDial />
      </BudgetProvider>
    );

    // Without anchor, shows Balance Mes = 700.000
    await waitFor(() => {
      expect(screen.getByText('Balance Mes')).toBeInTheDocument();
      expect(screen.getByText('700.000')).toBeInTheDocument();
    });

    // Open calibration modal
    fireEvent.click(screen.getByRole('button', { name: /Saldo inicial \/ Calibrar cuenta/i }));

    // User enters real bank balance = 500000 (implies -200000 opening balance)
    const input = screen.getByLabelText(/Cuánta plata real ves hoy/i);
    fireEvent.change(input, { target: { value: '500000' } });

    fireEvent.click(screen.getByRole('button', { name: /Guardar ajuste/i }));

    // Center switches to Disponible Real = 500.000 and shows Arrastre: -$ 200.000
    await waitFor(() => {
      expect(screen.getByText('Disponible Real')).toBeInTheDocument();
      expect(screen.getByText('500.000')).toBeInTheDocument();
      expect(screen.getByText(/Arrastre: -\$ 200\.000/i)).toBeInTheDocument();
    });

    // Category expense remains untouched (300.000, NOT 500.000)
    expect(screen.getByText('300.000')).toBeInTheDocument();

    // Shift to next month: 500.000 should carry over automatically!
    fireEvent.click(screen.getByRole('button', { name: 'Mes Siguiente' }));

    await waitFor(() => {
      expect(screen.getByText('Disponible Real')).toBeInTheDocument();
      expect(screen.getByText(/Arrastre auto: \+\$ 500\.000/i)).toBeInTheDocument();
    });
  });

  it('restores monthBalances from JSON backup via restoreBackup', async () => {
    render(
      <BudgetProvider>
        <MonthShifterHelper />
        <BudgetDial />
      </BudgetProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Restaurar Arrastre' }));

    await waitFor(() => {
      expect(screen.getByText('Disponible Real')).toBeInTheDocument();
      expect(screen.getByText(/Arrastre: -\$ 50\.000/i)).toBeInTheDocument();
    });
  });
});
