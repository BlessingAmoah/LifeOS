import api from '../services/api';

export type TransactionType = 'income' | 'expense' | 'transfer' | 'savings' | 'investment';
export type TransactionForm = {
  type: TransactionType;
  amount: string;
  category: string;
  description: string;
  transaction_date: string;
  payment_method: string;
  tags: string;
  is_recurring: boolean;
  frequency: 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly' | '';
  account: 'checking' | 'savings' | 'credit_card' | 'cash' | 'other' | '';
  financial_account_id: string;
  destination_account_id: string;
};

export function transactionPayload(data: TransactionForm) {
  const transfer = data.type === 'transfer';
  const allocation = data.type === 'savings' || data.type === 'investment' ? data.type : null;
  return {
    ...data,
    type: allocation ? 'expense' : data.type,
    allocation_kind: allocation,
    category: transfer ? 'Transfer' : data.category,
    tags: data.tags ? data.tags.split(',').map(tag => tag.trim()).filter(Boolean) : [],
    is_recurring: !transfer && data.is_recurring,
    frequency: !transfer && data.is_recurring ? data.frequency || null : null,
    account: transfer ? null : data.account || null,
    financial_account_id: data.financial_account_id || null,
    destination_account_id: transfer ? data.destination_account_id || null : null,
  };
}

export function createTransaction(data: TransactionForm, receiptId?: string, captureId?: string, keepReceiptSeparate = false) {
  return api.post('/transactions', { ...transactionPayload(data), ...(receiptId && { receipt_draft_id: receiptId }),
    ...(receiptId && keepReceiptSeparate && { keep_receipt_separate: true }),
    ...(captureId && { capture_id: captureId }) });
}
