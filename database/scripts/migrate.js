const { Client } = require('pg');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const checkOnly = args.length === 1 && args[0] === '--check';
if (args.length && !checkOnly) {
  console.error('Usage: npm run migrate -- [--check]');
  process.exit(1);
}
if (checkOnly && !process.env.DATABASE_URL) {
  console.error('Set DATABASE_URL explicitly to check migration history.');
  process.exit(1);
}
if (!checkOnly) require('dotenv').config();

const client = new Client({
  connectionString: process.env.DATABASE_URL || `postgresql://${process.env.DB_USER || 'postgres'}:${process.env.DB_PASSWORD || ''}@${process.env.DB_HOST || 'localhost'}:${process.env.DB_PORT || 5432}/${process.env.DB_NAME || 'lifeos'}`
});

async function runMigrations() {
  try {
    await client.connect();
    console.log('Connected to database');

    if (checkOnly && !(await client.query("SELECT to_regclass('schema_migrations') AS history")).rows[0].history) {
      console.error('Migration history table is missing.');
      process.exitCode = 1;
      return;
    }

    if (!checkOnly) await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Get applied migrations
    const result = await client.query('SELECT version FROM schema_migrations ORDER BY version');
    const appliedMigrations = new Set(result.rows.map(row => row.version));

    // Read migration files
    const migrationsDir = path.join(__dirname, '..', 'migrations');
    const files = fs.readdirSync(migrationsDir)
      .filter(file => file.endsWith('.sql'))
      .sort();

    if (checkOnly) {
      const expected = new Set(files.map(file => file.replace(/\.sql$/, '')));
      const missing = [...expected].filter(version => !appliedMigrations.has(version));
      const extra = [...appliedMigrations].filter(version => !expected.has(version));
      if (missing.length || extra.length) {
        if (missing.length) console.error(`Missing migrations: ${missing.join(', ')}`);
        if (extra.length) console.error(`Unexpected applied migrations: ${extra.join(', ')}`);
        process.exitCode = 1;
      } else {
        console.log(`Migration history matches all ${expected.size} files.`);
      }
      return;
    }

    // Apply pending migrations
    for (const file of files) {
      const version = file.replace('.sql', '');
      if (!appliedMigrations.has(version)) {
        console.log(`Applying migration: ${file}`);
        const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
        
        await client.query('BEGIN');
        try {
          await client.query(sql);
          await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
          await client.query('COMMIT');
          console.log(`✓ Applied migration: ${file}`);
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        }
      } else {
        console.log(`- Skipping already applied migration: ${file}`);
      }
    }

    console.log('All migrations applied successfully');
  } catch (error) {
    console.error('Migration error:', error);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

runMigrations();
