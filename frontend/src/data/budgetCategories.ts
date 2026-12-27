export const householdExpenseCategories = [
  'Housing & Utilities', 'Insurance', 'Transportation', 'Groceries & Food Essentials',
  'Grooming & Hygiene Essentials', 'Cleaning Supplies', 'Household Essentials', 'Faith-Based Giving',
  'Debt payments', 'Family', 'Fees & Charges', 'Health & Medication', 'Dining & Entertainment',
  'Car Maintainance', 'Shopping', 'Personal care', 'Travel', 'Miscellaneous',
];

export const budgetCategories = {
  income: ['Salary', 'Bonus', 'Relocation', 'RSU', 'Interest', 'Others'],
  expense: householdExpenseCategories,
};

export const financeCategoryLabels = { expense: 'Expense', income: 'Income', savings: 'Savings', investment: 'Investment' } as const;
export type FinanceCategoryKind = keyof typeof financeCategoryLabels;
export const financeCategoryKinds = Object.keys(financeCategoryLabels) as FinanceCategoryKind[];

export const budgetTrackerCategories = {
  debt: ['debt', 'debt payment', 'loan payment', 'interest', 'credit card payment', 'debt payments', 'student loan', 'car loan', 'credit card'],
  rent: ['rent', 'utilities', 'housing & utilities', 'rent & utilities', 'rent and utilities', 'electricity', 'water', 'gas bill', 'internet'],
  car: ['car maintenance', 'car maintainance', 'vehicle maintenance', 'auto maintenance', 'car repairs', 'auto repair'],
  tax: ['tax payments', 'taxes', 'tax payment', 'estimated taxes', 'estimated tax payment'],
  giving: ['tithe', 'offering', 'giving', 'faith-based giving', 'donation', 'donations'],
  family: ['family', 'family support'],
  loans: ['money lent', 'loan given', 'loan repayment received', 'money repaid'],
  savings: ['savings', 'savings contribution', 'emergency fund'],
  investments: ['investment', 'investments', 'investment contribution', 'ghana investment'],
} as const;

export function budgetTrackerFor(category: string) {
  return (Object.keys(budgetTrackerCategories) as (keyof typeof budgetTrackerCategories)[])
    .find(key => (budgetTrackerCategories[key] as readonly string[]).includes(category));
}

export function budgetHouseholdGroup(category: string, classification?: string | null) {
  const tracker = budgetTrackerFor(category);
  if (tracker === 'investments') return 'Investments';
  if (tracker === 'savings') return 'Savings';
  if (tracker === 'giving') return 'Giving';
  if (tracker === 'family') return 'Family support';
  if (tracker === 'debt' || tracker === 'loans' || classification === 'debt') return 'Debt';
  if (tracker === 'car' || ['transportation', 'transport', 'fuel', 'gasoline', 'parking'].includes(category)) return 'Transport';
  if (tracker === 'rent' || tracker === 'tax' || classification === 'needs'
    || ['housing', 'groceries', 'groceries & food essentials', 'insurance', 'cleaning supplies', 'household essentials',
      'grooming & hygiene essentials', 'health & medication'].includes(category)) return 'Essentials';
  return 'Other expenses';
}
