import React from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BudgetDial } from '../Dial/BudgetDial';
import { BudgetProvider, useBudget } from '../../context/BudgetContext';
import { db } from '../../db/db';

const TestDialWrapper: React.FC = () => {
  const { addTransaction } = useBudget();

  return (
    <div>
      <button
        onClick={async () => {
          await addTransaction({
            amount: 50000,
            categoryId: 'cat-sueldo',
            type: 'income',
          });
          await addTransaction({
            amount: 15000,
            categoryId: 'cat-super',
            type: 'expense',
          });
        }}
      >
        Cargar Datos Dial
      </button>
      <BudgetDial />
    </div>
  );
};

describe('BudgetDial Component', () => {
  beforeEach(async () => {
    await db.transactions.clear();
    await db.categories.clear();
  });

  it('renders initial balance 0 without the Gastos/Ingresos switch inside the chart card', () => {
    render(
      <BudgetProvider>
        <BudgetDial />
      </BudgetProvider>
    );

    expect(screen.getByText('Balance Mes')).toBeInTheDocument();
    expect(screen.queryByText('Gastos (-)')).not.toBeInTheDocument();
    expect(screen.queryByText('Ingresos (+)')).not.toBeInTheDocument();
  });

  it('updates Net Balance, Income (+), and Expenses (-) accurately', async () => {
    render(
      <BudgetProvider>
        <TestDialWrapper />
      </BudgetProvider>
    );

    fireEvent.click(screen.getByText('Cargar Datos Dial'));

    // Net balance = 50.000 - 15.000 = 35.000
    await waitFor(() => {
      expect(screen.getByText('35.000')).toBeInTheDocument();
      expect(screen.getByText('50.000')).toBeInTheDocument();
      expect(screen.getByText('15.000')).toBeInTheDocument();
    });
  });

  it('switches between the 3 visual modes: Anillo, Ritmo, and Top Chips', async () => {
    render(
      <BudgetProvider>
        <TestDialWrapper />
      </BudgetProvider>
    );

    fireEvent.click(screen.getByText('Cargar Datos Dial'));

    // Switch to "Ritmo" mode
    fireEvent.click(screen.getByRole('tab', { name: /Ritmo/i }));
    await waitFor(() => {
      expect(screen.getByText(/Plata vs\. Calendario/i)).toBeInTheDocument();
      expect(screen.getByText(/Pulso por Semana del Mes/i)).toBeInTheDocument();
    });

    // Switch to "Top Chips" mode
    fireEvent.click(screen.getByRole('tab', { name: /Top Chips/i }));
    await waitFor(() => {
      expect(screen.getByText(/Top 5 Gastos por Chip \/ Rubro/i)).toBeInTheDocument();
    });
  });
});

