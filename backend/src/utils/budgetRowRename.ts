import type { PoolClient } from 'pg';

export class BudgetRowConflict extends Error {}
export const reusableRowScopes = ['savings', 'investments', 'debt'];
const key = (value: string) => value.trim().toLowerCase();
const trackerKey = (category: string, account: string) =>
  `tracker:${key(category).length}:${key(category)}:${key(account)}`;

async function moveRowSettings(client: PoolClient, user: string, oldKey: string, newKey: string, label: string, scope: string | null) {
  const args = [user, oldKey, newKey, label, scope];
  await client.query(`UPDATE budget_workspace_hidden_rows SET row_key = $3, label = $4
    WHERE user_id = $1 AND row_key = $2 AND ($5::text IS NULL OR scope = $5)`, args);
  await client.query(`UPDATE budget_workspace_cells v SET row_key = $3 FROM budget_workspace_columns c
    WHERE c.id = v.column_id AND c.user_id = $1 AND v.row_key = $2 AND ($4::text IS NULL OR c.scope = $4)`,
  [user, oldKey, newKey, scope]);
}

export async function renameSharedCategory(client: PoolClient, user: string, type: 'income' | 'expense', source: string, name: string) {
  const from = key(source);
  const to = key(name);
  const { rows: [previous] } = await client.query<{ original_key: string; category_key: string }>(
    `SELECT original_key, category_key FROM budget_category_renames
     WHERE user_id = $1 AND entry_type = $2 AND (category_key = $3 OR original_key = $3)
     ORDER BY (category_key = $3) DESC LIMIT 1`, [user, type, from]);
  if (previous && previous.category_key !== from) {
    throw new BudgetRowConflict('This category was already renamed. Refresh Budget and try again.');
  }
  const original = previous?.original_key ?? from;
  if (from !== to) {
    const { rows: [{ occupied }] } = await client.query<{ occupied: boolean }>(`SELECT EXISTS (
      SELECT 1 FROM transactions WHERE user_id = $1 AND type = $2 AND lower(btrim(category)) = $3
      UNION ALL SELECT 1 FROM budget_plans WHERE user_id = $1 AND entry_type = $2 AND category_key = $3
      UNION ALL SELECT 1 FROM budget_manual_actuals WHERE user_id = $1 AND entry_type = $2 AND category_key = $3
      UNION ALL SELECT 1 FROM budget_category_groups WHERE user_id = $1 AND $2 = 'expense' AND category_key = $3
      UNION ALL SELECT 1 FROM budgets WHERE user_id = $1 AND $2 = 'expense' AND lower(btrim(category)) = $3
      UNION ALL SELECT 1 FROM budget_workspace_views WHERE user_id = $1 AND ($2 || ':' || $3) = ANY(categories)
      UNION ALL SELECT 1 FROM budget_category_renames WHERE user_id = $1 AND entry_type = $2
        AND (category_key = $3 OR (original_key = $3 AND original_key <> $4))
    ) AS occupied`, [user, type, to, original]);
    if (occupied) throw new BudgetRowConflict('That category already exists. Choose a different name; categories are not merged.');
  }
  const args = [user, type, from, name];
  await client.query('UPDATE transactions SET category = $4 WHERE user_id = $1 AND type = $2 AND lower(btrim(category)) = $3', args);
  await client.query('UPDATE budget_plans SET category = $4 WHERE user_id = $1 AND entry_type = $2 AND category_key = $3', args);
  await client.query('UPDATE budget_manual_actuals SET category = $4 WHERE user_id = $1 AND entry_type = $2 AND category_key = $3', args);
  if (type === 'expense') {
    await client.query(`UPDATE budget_category_groups SET category_key = lower(btrim($3)), category_label = $3
      WHERE user_id = $1 AND category_key = $2`, [user, from, name]);
    await client.query('UPDATE budgets SET category = $3 WHERE user_id = $1 AND lower(btrim(category)) = $2', [user, from, name]);
  }
  const oldKey = `${type}:${from}`;
  const newKey = `${type}:${to}`;
  if (oldKey !== newKey) await client.query(`UPDATE budget_workspace_views SET categories = array_replace(categories, $2, $3)
    WHERE user_id = $1 AND $2 = ANY(categories)`, [user, oldKey, newKey]);
  await moveRowSettings(client, user, oldKey, newKey, name, null);
  await client.query(`INSERT INTO budget_category_renames (user_id, entry_type, original_key, category)
    VALUES ($1, $2, $3, $4) ON CONFLICT (user_id, entry_type, original_key) DO UPDATE SET category = EXCLUDED.category`,
  [user, type, original, name]);
}

export async function renameTrackerRow(client: PoolClient, user: string, tracker: string, category: string, account: string,
  name: string, newAccount?: string) {
  const debt = tracker === 'debt';
  const nextAccount = debt ? name : newAccount ?? account;
  const args = [user, tracker, key(category), key(account), debt];
  const condition = `user_id = $1 AND tracker = $2 AND (
    ($5::boolean AND lower(coalesce(nullif(account, ''), category)) = $3)
    OR (NOT $5::boolean AND lower(category) = $3 AND lower(account) = $4))`;
  const existing = await client.query(`SELECT 1 FROM budget_workspace_rows WHERE ${condition}
    UNION ALL SELECT 1 FROM budget_workspace_entries WHERE ${condition} LIMIT 1`, args);
  if (!existing.rowCount) return false;
  if (key(name) !== key(category) || key(nextAccount) !== key(account)) {
    const target = await client.query(`SELECT 1 FROM budget_workspace_rows WHERE ${condition}
      UNION ALL SELECT 1 FROM budget_workspace_entries WHERE ${condition} LIMIT 1`, [user, tracker, key(name), key(nextAccount), debt]);
    if (target.rowCount) throw new BudgetRowConflict('That tracker row already exists. Choose a different name.');
  }
  await client.query(`UPDATE budget_workspace_entries SET category = $6, account = coalesce($7, account)
    WHERE ${condition}`, [...args, name, debt ? name : newAccount ?? null]);
  if (debt) {
    await client.query(`WITH removed AS (
        DELETE FROM budget_workspace_rows WHERE user_id = $1 AND tracker = $2
        AND lower(coalesce(nullif(account, ''), category)) = $3
        RETURNING financial_account_id, account_link_chosen
      )
      INSERT INTO budget_workspace_rows (user_id, tracker, category, account, financial_account_id, account_link_chosen)
      SELECT $1, $2, $4, $4, (SELECT financial_account_id FROM removed WHERE financial_account_id IS NOT NULL LIMIT 1),
        COALESCE((SELECT bool_or(account_link_chosen) FROM removed), false)`, [user, tracker, key(category), name]);
  } else {
    await client.query(`UPDATE budget_workspace_rows SET category = $6, account = $7 WHERE ${condition}`, [...args, name, nextAccount]);
  }
  await moveRowSettings(client, user, trackerKey(category, account), trackerKey(name, nextAccount),
    nextAccount && !debt ? `${name} (${nextAccount})` : name, tracker);
  return true;
}
