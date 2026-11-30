import { Worker } from 'node:worker_threads';
import { type StatementDocument, StatementPreviewError, statementRowLimit } from './statementPreview';
import type { Paystub } from './paystub';

type Extraction = { document: StatementDocument | Paystub } | { error: string };
let busyWorkers = 0;

export async function readPdfStatement(buffer: Buffer, fuzzy = false, combined = false) {
  const result = await readPdf(buffer, { fuzzy, combined });
  if (!('records' in result)) throw new Error('Statement PDF returned an unexpected result.');
  return result;
}

export async function readPdfPaystub(buffer: Buffer) {
  const result = await readPdf(buffer, { payroll: true });
  if (!('pay_date' in result)) throw new Error('Paystub PDF returned an unexpected result.');
  return result;
}

async function readPdf(buffer: Buffer, options: { fuzzy?: boolean; combined?: boolean; payroll?: boolean }): Promise<StatementDocument | Paystub> {
  if (!buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
    throw new StatementPreviewError('The selected file is not a PDF.');
  }
  if (busyWorkers >= 2) {
    throw new StatementPreviewError('PDF processing is busy. Try again shortly.', 503);
  }
  const worker = new Worker(require.resolve('./pdfStatementWorker'), {
    workerData: { data: Uint8Array.from(buffer), rowLimit: statementRowLimit, ...options },
    resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32 },
  });
  busyWorkers++;
  try {
    return await new Promise<StatementDocument | Paystub>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new StatementPreviewError('This PDF took too long to read. Try a shorter statement or use CSV.')), 8000);
      worker.once('message', (message: Extraction) => {
        if ('document' in message) resolve(message.document);
        else reject(new StatementPreviewError(message.error));
      });
      worker.once('error', (error: Error & { code?: string }) => {
        reject(error.code === 'ERR_WORKER_OUT_OF_MEMORY'
          ? new StatementPreviewError('This PDF is too complex to read. Use CSV instead.') : error);
      });
      worker.once('exit', code => {
        clearTimeout(timeout);
        reject(new Error(`PDF worker exited without a result (${code}).`));
      });
    });
  } finally {
    try { await worker.terminate(); }
    finally { busyWorkers--; }
  }
}
