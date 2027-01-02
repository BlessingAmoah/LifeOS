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

const sharedCategoryCounts = `SELECT
  (SELECT COUNT(*)::int FROM budget_plans WHERE user_id = $1 AND entry_type = $2 AND category_key = $3) AS targets,
  (SELECT COUNT(*)::int FROM budget_manual_actuals WHERE user_id = $1 AND entry_type = $2 AND category_key = $3) AS actuals,
  (SELECT COUNT(*)::int FROM transactions WHERE user_id = $1 AND type = $2 AND lower(btrim(category)) = $3) AS transactions`;

export async function sharedCategoryUsage(client: Pick<PoolClient, 'query'>, user: string, type: string, category: string) {
  const { rows: [usage] } = await client.query<{ targets: number; actuals: number; transactions: number }>(
    sharedCategoryCounts, [user, type, key(category)]);
  return usage;
}

/** Deletes a Budget category's targets and manual actuals in every period; transactions keep their category. */
export async function deleteSharedCategory(client: PoolClient, user: string, type: 'income' | 'expense', category: string) {
  const from = key(category);
  const args = [user, type, from];
  const plans = await client.query('DELETE FROM budget_plans WHERE user_id = $1 AND entry_type = $2 AND category_key = $3', args);
  const actuals = await client.query('DELETE FROM budget_manual_actuals WHERE user_id = $1 AND entry_type = $2 AND category_key = $3', args);
  let other = 0;
  if (type === 'expense') {
    other += (await client.query('DELETE FROM budget_category_groups WHERE user_id = $1 AND category_key = $2', [user, from])).rowCount ?? 0;
    other += (await client.query('DELETE FROM budgets WHERE user_id = $1 AND lower(btrim(category)) = $2', [user, from])).rowCount ?? 0;
  }
  const rowKey = `${type}:${from}`;
  other += (await client.query(`UPDATE budget_workspace_views SET categories = array_remove(categories, $2)
    WHERE user_id = $1 AND $2 = ANY(categories) AND cardinality(categories) > 1`, [user, rowKey])).rowCount ?? 0;
  await client.query(`DELETE FROM budget_workspace_cells v USING budget_workspace_columns c
    WHERE c.id = v.column_id AND c.user_id = $1 AND v.row_key = $2`, [user, rowKey]);
  await client.query('DELETE FROM budget_workspace_hidden_rows WHERE user_id = $1 AND row_key = $2', [user, rowKey]);
  return Boolean((plans.rowCount ?? 0) + (actuals.rowCount ?? 0) + other);
}

const trackerRowCondition = `user_id = $1 AND tracker = $2 AND (
    ($5::boolean AND lower(coalesce(nullif(account, ''), category)) = $3)
    OR (NOT $5::boolean AND lower(category) = $3 AND lower(account) = $4))`;

export async function trackerRowUsage(client: Pick<PoolClient, 'query'>, user: string, tracker: string, category: string, account: string) {
  const { rows: [usage] } = await client.query<{ entries: number; linked_account: string | null }>(`SELECT
      (SELECT COUNT(*)::int FROM budget_workspace_entries WHERE ${trackerRowCondition}) AS entries,
      (SELECT a.name FROM financial_accounts a WHERE a.id IN (
        SELECT financial_account_id FROM budget_workspace_rows WHERE ${trackerRowCondition}) LIMIT 1) AS linked_account`,
  [user, tracker, key(category), key(account), tracker === 'debt']);
  return usage;
}

/** Deletes a tracker row with all its entries across periods, its custom cells, and its hidden-row record. */
export async function deleteTrackerRow(client: PoolClient, user: string, tracker: string, category: string, account: string) {
  const args = [user, tracker, key(category), key(account), tracker === 'debt'];
  const { rows: linked } = await client.query<{ id: string }>(`SELECT DISTINCT financial_account_id AS id FROM budget_workspace_rows
    WHERE ${trackerRowCondition} AND financial_account_id IS NOT NULL`, args);
  // A linked account keeps its latest balance and becomes Manual instead of losing it.
  await client.query(`UPDATE financial_account_balances b SET source = 'manual' WHERE b.id IN (
      SELECT DISTINCT ON (x.account_id) x.id FROM financial_account_balances x
      WHERE x.account_id IN (SELECT financial_account_id FROM budget_workspace_rows WHERE ${trackerRowCondition})
      ORDER BY x.account_id, x.balance_as_of DESC, x.id DESC
    ) AND b.source <> 'manual'`, args);
  const removed = await client.query<{ id: string }>(`DELETE FROM budget_workspace_entries WHERE ${trackerRowCondition} RETURNING id`, args);
  const rows = await client.query<{ category: string; account: string }>(
    `DELETE FROM budget_workspace_rows WHERE ${trackerRowCondition} RETURNING category, account`, args);
  if (!removed.rowCount && !rows.rowCount) return false;
  await client.query(`UPDATE financial_accounts a SET manual_balance = true WHERE a.user_id = $1 AND a.id = ANY($2::uuid[])
    AND NOT EXISTS (SELECT 1 FROM budget_workspace_rows r WHERE r.user_id = $1 AND r.financial_account_id = a.id)`,
  [user, linked.map(row => row.id)]);
  const keys = [...removed.rows.map(row => row.id), trackerKey(category, tracker === 'debt' ? category : account)];
  await client.query(`DELETE FROM budget_workspace_cells v USING budget_workspace_columns c
    WHERE c.id = v.column_id AND c.user_id = $1 AND c.scope = $2 AND v.row_key = ANY($3::text[])`, [user, tracker, keys]);
  await client.query('DELETE FROM budget_workspace_hidden_rows WHERE user_id = $1 AND scope = $2 AND row_key = ANY($3::text[])',
    [user, tracker, keys]);
  return true;
}

export async function renameTrackerRow(client: PoolClient, user: string, tracker: string, category: string, account: string,
  name: string, newAccount?: string) {
  const debt = tracker === 'debt';
  const nextAccount = debt ? name : newAccount ?? account;
  const args = [user, tracker, key(category), key(account), debt];
  const condition = trackerRowCondition;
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
