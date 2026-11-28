import pool from '../config/db';

const transferDateWindow = 3;
const transferDescription = '\\mtransfer[[:space:]]+(from|to)\\M';
const transferPattern = /\btransfer\s+(?:from|to)\b/i;
export const isExplicitStatementTransfer = (description: string) => transferPattern.test(description);

type TransferRow = { line: number; date: string; amount: string; type: 'income' | 'expense' };
type TransferMatch = {
  line: number;
  account_name: string;
  date: string;
  amount: string;
  kind: 'recorded_transfer' | 'opposite_entry';
};

export async function findStatementTransferMatches(
  userId: string | undefined, account: { id: string; currency: string }, candidates: TransferRow[],
) {
  if (!candidates.length) return new Map<number, Omit<TransferMatch, 'line'>>();
  const { rows } = await pool.query<TransferMatch>(`
    WITH inputs AS (
      SELECT * FROM jsonb_to_recordset($4::jsonb) AS mapped(line int, date date, amount numeric, type text)
    ), possible AS (
      SELECT i.line, m.*, COUNT(*) OVER (PARTITION BY i.line) AS match_count
      FROM inputs i
      CROSS JOIN LATERAL (
        SELECT a.name AS account_name, t.transaction_date, t.amount, t.id,
          CASE WHEN t.type = 'transfer' THEN 'recorded_transfer' ELSE 'opposite_entry' END AS kind
        FROM transactions t
        JOIN financial_accounts a ON a.id = CASE
          WHEN t.type = 'transfer' AND i.type = 'expense' THEN t.destination_account_id ELSE t.financial_account_id END
          AND a.user_id = $1 AND a.currency = $3 AND NOT a.is_archived AND a.id <> $2
        WHERE t.user_id = $1 AND t.currency = $3 AND t.amount = i.amount
          AND t.transaction_date BETWEEN i.date - $5::int AND i.date + $5::int
          AND (
            (t.type = 'transfer' AND (
              (i.type = 'expense' AND t.financial_account_id = $2) OR
              (i.type = 'income' AND t.destination_account_id = $2)
            )) OR (
              t.type = CASE WHEN i.type = 'expense' THEN 'income' ELSE 'expense' END
              AND t.description ~* $6
            )
          )
        ORDER BY t.id LIMIT 2
      ) m
    )
    SELECT p.line, p.account_name, TO_CHAR(p.transaction_date, 'YYYY-MM-DD') AS date, p.amount, p.kind
    FROM possible p JOIN inputs i ON i.line = p.line
    WHERE p.match_count = 1 AND NOT EXISTS (
      SELECT 1 FROM inputs other WHERE other.line <> i.line AND other.type = i.type AND other.amount = i.amount
        AND p.transaction_date BETWEEN other.date - $5::int AND other.date + $5::int
    )`, [userId, account.id, account.currency, JSON.stringify(candidates), transferDateWindow, transferDescription]);
  return new Map(rows.map(({ line, ...match }) => [line, match]));
}
