import React from 'react';
import { BudgetProvider } from './context/BudgetContext';
import { DesktopShell } from './components/Desktop/DesktopShell';

export const App: React.FC = () => {
  return (
    <BudgetProvider>
      <DesktopShell />
    </BudgetProvider>
  );
};

export default App;
