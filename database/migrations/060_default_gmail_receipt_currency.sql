UPDATE finance_receipt_drafts
SET currency = 'USD'
WHERE gmail_source AND currency IS NULL;
