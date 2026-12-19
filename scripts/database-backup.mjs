import { spawnSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const format = Buffer.from('ENTERPRISEX-1\0');
const saltBytes = 16;
const nonceBytes = 12;
const tagBytes = 16;
const maxDumpBytes = 256 * 1024 * 1024;

function postgres(tool, args, input) {
  const container = process.env.BACKUP_POSTGRES_CONTAINER;
  const command = container ? 'docker' : tool;
  const invocation = container ? ['exec', '-i', container, tool, ...args] : args;
  const env = { ...process.env };
  delete env.BACKUP_ENCRYPTION_KEY;
  let database;

  if (container) {
    database = process.env.BACKUP_POSTGRES_DB;
    invocation.push('--username', process.env.BACKUP_POSTGRES_USER || 'enterprisex');
  } else {
    if (!env.DATABASE_URL) throw new Error('DATABASE_URL or BACKUP_POSTGRES_CONTAINER is required');
    const url = new URL(env.DATABASE_URL);
    database = decodeURIComponent(url.pathname.slice(1));
    env.PGHOST = url.hostname;
    env.PGPORT = url.port || '5432';
    env.PGUSER = decodeURIComponent(url.username);
    env.PGPASSWORD = decodeURIComponent(url.password);
    for (const [param, variable] of [['sslmode', 'PGSSLMODE'], ['sslrootcert', 'PGSSLROOTCERT']]) {
      if (url.searchParams.has(param)) env[variable] = url.searchParams.get(param);
    }
    delete env.DATABASE_URL;
  }
  if (!database) throw new Error('Specify an explicit PostgreSQL database');
  invocation.push('--dbname', database);

  const result = spawnSync(command, invocation, { input, env, maxBuffer: maxDumpBytes });
  if (result.error || result.status !== 0) {
    throw new Error(`${tool} failed. Check target connectivity, permissions, and the 256 MiB archive limit.`);
  }
  return result.stdout;
}

function encrypt(dump, password) {
  const salt = randomBytes(saltBytes);
  const nonce = randomBytes(nonceBytes);
  const header = Buffer.concat([format, salt, nonce]);
  const cipher = createCipheriv('aes-256-gcm', scryptSync(password, salt, 32), nonce);
  cipher.setAAD(header);
  const ciphertext = Buffer.concat([cipher.update(dump), cipher.final()]);
  return Buffer.concat([header, cipher.getAuthTag(), ciphertext]);
}

function decrypt(archive, password) {
  const nonceStart = format.length + saltBytes;
  const headerSize = nonceStart + nonceBytes;
  if (archive.length <= headerSize + tagBytes || !archive.subarray(0, format.length).equals(format)) {
    throw new Error('Invalid EnterpriseX backup format');
  }
  const salt = archive.subarray(format.length, nonceStart);
  const nonce = archive.subarray(nonceStart, headerSize);
  const decipher = createDecipheriv('aes-256-gcm', scryptSync(password, salt, 32), nonce);
  decipher.setAAD(archive.subarray(0, headerSize));
  decipher.setAuthTag(archive.subarray(headerSize, headerSize + tagBytes));
  return Buffer.concat([decipher.update(archive.subarray(headerSize + tagBytes)), decipher.final()]);
}

try {
  const [mode, archive] = process.argv.slice(2);
  const password = process.env.BACKUP_ENCRYPTION_KEY;
  if (!archive || !['backup', 'restore'].includes(mode)) {
    throw new Error('Usage: node scripts/database-backup.mjs backup|restore ARCHIVE');
  }
  if (!password || password.length < 32) throw new Error('Set BACKUP_ENCRYPTION_KEY to a random secret of 32 or more characters');

  if (mode === 'backup') {
    const dump = postgres('pg_dump', ['--format=custom', '--no-password']);
    writeFileSync(archive, encrypt(dump, password), { flag: 'wx', mode: 0o600 });
  } else {
    // Authenticate every byte before launching pg_restore.
    const dump = decrypt(readFileSync(archive), password);
    postgres('pg_restore', ['--no-password', '--single-transaction', '--exit-on-error', '--no-owner', '--no-privileges'], dump);
  }
  console.log(`EnterpriseX ${mode} completed.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
