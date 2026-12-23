import { useMutation } from '@tanstack/react-query';
import { useAuthStore } from '../context/AuthContext';
import api from '../services/api';
import { downloadBlob } from '../utils/exportUtils';
import ErrorMessage from './ErrorMessage';

const datasetNames = ['accounts', 'balance_history', 'transactions', 'budgets',
  'savings_goals', 'goal_allocations', 'holdings'] as const;
const optionalDatasets = ['budget_plans', 'budget_category_groups', 'manual_financial_reviews'] as const;

interface FinanceExport {
  version: number;
  exported_at: string;
  datasets: Record<typeof datasetNames[number], unknown[]> & Partial<Record<typeof optionalDatasets[number], unknown[]>>;
}

export default function FinanceDataExport() {
  const download = useMutation({
    mutationFn: async () => {
      const { token } = useAuthStore.getState();
      const [{ data }, { strToU8, zipSync }] = await Promise.all([
        api.get<FinanceExport>('/finance-export'),
        import('fflate'),
      ]);
      if (data?.version !== 1 || typeof data.exported_at !== 'string' ||
          !datasetNames.every(name => Array.isArray(data.datasets?.[name])) ||
          !optionalDatasets.every(name => data.datasets[name] === undefined || Array.isArray(data.datasets[name]))) {
        throw new Error('Invalid Finance export response');
      }
      if (!token || useAuthStore.getState().token !== token) {
        throw new Error('The session changed before the download was ready');
      }
      const files: Record<string, Uint8Array> = {};
      for (const name of datasetNames) {
        files[`${name}.json`] = strToU8(JSON.stringify(data.datasets[name], null, 2));
      }
      for (const name of optionalDatasets) {
        const dataset = data.datasets[name];
        if (dataset) files[`${name}.json`] = strToU8(JSON.stringify(dataset, null, 2));
      }
      files['manifest.json'] = strToU8(JSON.stringify({
        version: data.version,
        exported_at: data.exported_at,
        scope: 'Selected Finance records only; not a full LifeOS backup.',
        files: Object.keys(files),
      }, null, 2));
      downloadBlob(new Blob([new Uint8Array(zipSync(files, { level: 0 }))], { type: 'application/zip' }),
        `lifeos-finance-data-${data.exported_at.slice(0, 10)}.zip`);
    },
  });

  return (
    <section aria-labelledby="finance-data-export-title">
      <h2 id="finance-data-export-title">Download my data</h2>
      <p>Export selected Finance records as JSON files in a ZIP.</p>
      <ul className="dashboard-card-list" role="list">
        <li>
          <strong className="dashboard-card-title">Included</strong>
          <p>Accounts (including archived), balance history, and transactions.</p>
          <p>Budgets, weekly, monthly, quarterly, and yearly plans, spending groups, and saved manual financial reviews.</p>
          <p>Savings goals and allocations, and investment holdings.</p>
        </li>
        <li>
          <strong className="dashboard-card-title">Not a full LifeOS backup</strong>
          <p>Other records, credentials, and original uploads are not included.</p>
          <p>Keep the ZIP somewhere private.</p>
        </li>
      </ul>
      <button type="button" className="btn-primary" disabled={download.isPending} onClick={() => download.mutate()}>
        {download.isPending ? 'Preparing download...' : 'Download Finance data'}
      </button>
      {download.isError && <div role="alert"><ErrorMessage message="Could not download your Finance data. Please try again." /></div>}
    </section>
  );
}
