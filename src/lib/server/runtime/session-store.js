/** Persistent session repository foundation. Not wired to local or production authentication. */
import { createHash } from 'node:crypto';
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const digestPattern = /^[a-f0-9]{64}$/;
const userPattern = /^[a-z][a-z0-9_-]{2,63}$/;
function tokenDigest(token) {
  if (typeof token !== 'string' || !tokenPattern.test(token)) return null;
  return createHash('sha256').update(token).digest('hex');
}
function validTime(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError('Invalid session timestamp');
  return value;
}
export function mysqlSessionStore(db) {
  return {
    async insert(token, {userId, credentialDigest, expiresAt}, now = Date.now()) {
      const hash = tokenDigest(token);
      if (!hash || typeof userId !== 'string' || !userPattern.test(userId) ||
          typeof credentialDigest !== 'string' || !digestPattern.test(credentialDigest) ||
          validTime(expiresAt) <= validTime(now)) throw new TypeError('Invalid session');
      await db.execute('INSERT INTO vas_runtime_sessions (token_digest,user_id,credential_digest,expires_at_ms) VALUES (?,?,?,?)',
        [hash,userId,credentialDigest,expiresAt]);
    },
    async resolve(token, now = Date.now()) {
      const hash = tokenDigest(token);
      if (!hash) return null;
      const [rows] = await db.execute('SELECT user_id,credential_digest,expires_at_ms FROM vas_runtime_sessions WHERE token_digest=? AND expires_at_ms>?', [hash,validTime(now)]);
      const row = rows[0];
      if (!row) return null;
      const expiresAt = Number(row.expires_at_ms);
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= now ||
          typeof row.user_id !== 'string' || !userPattern.test(row.user_id) ||
          typeof row.credential_digest !== 'string' || !digestPattern.test(row.credential_digest)) return null;
      return {userId:row.user_id,credentialDigest:row.credential_digest,expiresAt};
    },
    async revoke(token) {
      const hash = tokenDigest(token);
      if (!hash) return;
      await db.execute('DELETE FROM vas_runtime_sessions WHERE token_digest=?',[hash]);
    },
    async prune(now = Date.now()) {
      const [result] = await db.execute('DELETE FROM vas_runtime_sessions WHERE expires_at_ms<=? ORDER BY expires_at_ms LIMIT 1000',[validTime(now)]);
      return result.affectedRows;
    }
  };
}
