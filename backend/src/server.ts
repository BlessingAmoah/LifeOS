import { createServer } from 'node:http';
import app from './app';
import { config } from './config/env';
import pool from './config/db';
import { stopReadiness } from './config/readiness';
import { cleanupUnverifiedUsers } from './jobs/cleanupUnverifiedUsers';
import { cleanExpiredWritingUploads } from './services/writingUpload';
import { generateNotifications } from './jobs/generateNotifications';
import { massiveKey, syncUsMarketPrices } from './jobs/usMarketPrices';
import { runScheduledGmailReceiptSync } from './routes/gmail-receipts';

const port = Number(process.env.PORT ?? config.port);
const server = createServer(app);
const jobs: { timer: NodeJS.Timeout; running?: Promise<void> }[] = [];
let draining = false;

function schedule(name: string, interval: number, run: () => Promise<unknown>, immediate = true) {
  const tick = () => {
    if (draining || job.running) return;
    job.running = Promise.resolve().then(run).then(() => undefined, () => {
      console.error(JSON.stringify({ event: 'background_job_failed', job: name }));
    }).finally(() => { job.running = undefined; });
  };
  const job: typeof jobs[number] = { timer: setInterval(tick, interval).unref() };
  jobs.push(job);
  if (immediate) tick();
}

function fatal(event: string) {
  console.error(JSON.stringify({ event }));
  process.exit(1);
}

async function shutdown(signal: string) {
  if (draining) return;
  draining = true;
  stopReadiness();
  for (const job of jobs) clearInterval(job.timer);
  const timer = setTimeout(() => fatal('shutdown_deadline_exceeded'), 10_000);
  try {
    await Promise.all([
      new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
      ...jobs.map(job => job.running),
    ]);
    await pool.end();
    clearTimeout(timer);
    console.log(JSON.stringify({ event: 'shutdown_complete', signal }));
  } catch {
    fatal('shutdown_failed');
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('uncaughtException', () => fatal('uncaught_exception'));
process.on('unhandledRejection', () => fatal('unhandled_rejection'));
server.on('error', () => fatal('http_server_error'));

server.listen(port, process.env.HOST || '0.0.0.0', () => {
  const address = server.address();
  console.log(JSON.stringify({ event: 'server_listening', port: typeof address === 'object' ? address?.port : port }));
  if (config.database.url.trim()) {
    schedule('unverified_user_cleanup', 2 * 60_000, cleanupUnverifiedUsers);
    schedule('writing_upload_cleanup', 15 * 60_000, cleanExpiredWritingUploads);
    // Dashboard reminders read source records directly. Only legacy inbox clients need this job.
    if (process.env.ENABLE_LEGACY_NOTIFICATION_JOB === 'true') {
      schedule('notification_generation', 60 * 60_000, generateNotifications);
    }
    if (massiveKey()) schedule('market_prices', 30 * 60_000, syncUsMarketPrices);
    schedule('gmail_receipt_sync', 60_000, runScheduledGmailReceiptSync, false);
  }
});
