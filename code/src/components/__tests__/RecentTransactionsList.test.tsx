import React from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RecentTransactionsList } from '../Transactions/RecentTransactionsList';
import { KeypadBottomSheet } from '../Keypad/NumericKeypad';
import { BudgetProvider, useBudget } from '../../context/BudgetContext';
import { db } from '../../db/db';

const TestListWrapper: React.FC = () => {
  const { addTransaction } = useBudget();

  return (
    <div>
      <button
        onClick={async () => {
          await addTransaction({
            amount: 7200,
            categoryId: 'cat-hija',
            subTag: 'Pañales/Farmacia',
            note: 'Óleo y toallitas',
          });
        }}
      >
        Agregar Movimiento
      </button>
      <RecentTransactionsList />
      <KeypadBottomSheet />
    </div>
  );
};

describe('RecentTransactionsList Component', () => {
  beforeEach(async () => {
    await db.transactions.clear();
    await db.categories.clear();
  });

  it('renders friendly empty state when there are no transactions', () => {
    render(
      <BudgetProvider>
        <RecentTransactionsList />
      </BudgetProvider>
    );

    expect(screen.getByText(/No hay registros/i)).toBeInTheDocument();
  });

  it('displays recorded transaction with category, subTag, and note', async () => {
    render(
      <BudgetProvider>
        <TestListWrapper />
      </BudgetProvider>
    );

    fireEvent.click(screen.getByText('Agregar Movimiento'));

    await waitFor(() => {
      expect(screen.getByText('Hija')).toBeInTheDocument();
      expect(screen.getByText('Pañales/Farmacia')).toBeInTheDocument();
      expect(screen.getByText(/"Óleo y toallitas"/i)).toBeInTheDocument();
      expect(screen.getByText('-$ 7.200')).toBeInTheDocument();
    });
  });

  it('does not render a delete button in the list and removes transaction from inside the edit modal', async () => {
    render(
      <BudgetProvider>
        <TestListWrapper />
      </BudgetProvider>
    );

    fireEvent.click(screen.getByText('Agregar Movimiento'));

    await waitFor(() => {
      expect(screen.getByText('Hija')).toBeInTheDocument();
    });

    // Delete button should not exist in the historical list row
    expect(screen.queryByTitle('Eliminar registro')).not.toBeInTheDocument();

    // Open edit modal
    const editBtn = screen.getByTitle('Editar registro');
    fireEvent.click(editBtn);

    // Delete button should now be visible inside the edit modal
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Editar movimiento' })).toBeInTheDocument();
      expect(screen.getByTitle('Eliminar registro')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTitle('Eliminar registro'));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Editar movimiento' })).not.toBeInTheDocument();
      expect(screen.queryByText('Hija')).not.toBeInTheDocument();
      expect(screen.getByText(/No hay registros/i)).toBeInTheDocument();
    });
  });
});
