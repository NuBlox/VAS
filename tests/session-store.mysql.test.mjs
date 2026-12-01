import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { mysqlSessionStore } from '../src/lib/server/runtime/session-store.js';

test('MySQL session lifecycle persists across connections and enforces revocation and expiry', {
  skip: process.env.MYSQL_INTEGRATION !== '1'
}, async () => {
  const host = process.env.DB_HOST ?? '127.0.0.1';
  assert.ok(['127.0.0.1', 'localhost'].includes(host), 'Use disposable loopback MySQL only');
  assert.equal(process.env.DB_NAME, 'visual_studio_dev');
  assert.ok(process.env.GITHUB_ACTIONS === 'true' || process.env.VAS_ACCEPTANCE_DISPOSABLE === 'yes',
    'Explicit disposable database confirmation required');
  const mysql = await import('mysql2/promise');
  const options = { host, port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME };
  const schema = 'vas_session_test_' + randomBytes(8).toString('hex');
  const admin = await mysql.createConnection(options);
  let first, second, created = false;
  try {
    await admin.query('CREATE DATABASE `' + schema + '`');
    created = true;
    first = await mysql.createConnection({ ...options, database: schema });
    const ddl = await readFile(new URL('../runtime/sessions.mysql.sql', import.meta.url), 'utf8');
    await first.query(ddl);
    const token = randomBytes(32).toString('base64url');
    const expired = randomBytes(32).toString('base64url');
    const now = 1700000000000;
    const session = { userId: 'alice', credentialDigest: 'b'.repeat(64), expiresAt: now + 2000 };
    const store = mysqlSessionStore(first);
    await store.insert(token, session, now);
    await store.insert(expired, { ...session, expiresAt: now + 1000 }, now);
    await assert.rejects(store.insert(token, session, now), { code: 'ER_DUP_ENTRY' });
    const [rows] = await first.query('SELECT token_digest FROM vas_runtime_sessions');
    assert.deepEqual(rows.map(row => row.token_digest).sort(),
      [token, expired].map(value => createHash('sha256').update(value).digest('hex')).sort());
    await first.end();
    first = undefined;
    second = await mysql.createConnection({ ...options, database: schema });
    const reopened = mysqlSessionStore(second);
    assert.deepEqual(await reopened.resolve(token, now + 1000), session);
    assert.equal(await reopened.resolve(expired, now + 1000), null);
    assert.equal(await reopened.prune(now + 1000), 1);
    assert.equal(await reopened.prune(now + 1000), 0);
    assert.deepEqual(await reopened.resolve(token, now + 1999), session);
    assert.equal(await reopened.resolve(token, now + 2000), null);
    await reopened.revoke(token);
    await reopened.revoke(token);
    assert.equal(await reopened.resolve(token, now), null);
    const [remaining] = await second.query('SELECT COUNT(*) AS total FROM vas_runtime_sessions');
    assert.equal(Number(remaining[0].total), 0);
  } finally {
    try {
      if (first) await first.end();
      if (second) await second.end();
    } finally {
      try {
        if (created) await admin.query('DROP DATABASE `' + schema + '`');
      } finally {
        await admin.end();
      }
    }
  }
});
