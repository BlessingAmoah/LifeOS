import type { PoolClient } from 'pg';
import { config } from './env';
import pool from './db';

let draining = false;
let probe: Promise<boolean> | undefined;

export function stopReadiness() {
  draining = true;
}

export async function isReady(): Promise<boolean> {
  if (draining || !config.database.url.trim()) return false;
  if (!probe) {
    let client: PoolClient | undefined;
    let expired = false;
    let timer: NodeJS.Timeout;
    const deadline = new Promise<boolean>(resolve => {
      timer = setTimeout(() => {
        expired = true;
        const checkedOut = client;
        client = undefined;
        checkedOut?.release(true);
        resolve(false);
      }, 1500);
    });
    const check = (async () => {
      try {
        const connection = await pool.connect();
        if (expired) {
          connection.release();
          return false;
        }
        client = connection;
        await client.query('SELECT 1');
        return !expired;
      } catch {
        return false;
      } finally {
        client?.release();
        clearTimeout(timer);
        probe = undefined;
      }
    })();
    // Keep at most one checkout queued when the application pool is saturated.
    probe = Promise.race([check, deadline]);
  }
  const ready = await probe;
  return ready && !draining;
}
