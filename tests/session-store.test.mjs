import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mysqlSessionStore } from '../src/lib/server/runtime/session-store.js';
const token = 'A'.repeat(43);
const credentialDigest = 'b'.repeat(64);
const hash = createHash('sha256').update(token).digest('hex');
test('session repository stores only token digest and binds all values', async () => {
  const calls=[];
  const store=mysqlSessionStore({execute:async (...args)=>{calls.push(args);return [[]];}});
  await store.insert(token,{userId:'alice',credentialDigest,expiresAt:200},100);
  assert.deepEqual(calls[0][1],[hash,'alice',credentialDigest,200]);
  assert.ok(!JSON.stringify(calls).includes(token));
  await store.revoke(token);
  assert.deepEqual(calls[1][1],[hash]);
});
test('resolution enforces expiry and rejects malformed tokens without querying', async () => {
  let calls=0;
  const store=mysqlSessionStore({execute:async (sql,args)=>{
    calls++; assert.deepEqual(args,[hash,100]);
    return [[{user_id:'alice',credential_digest:credentialDigest,expires_at_ms:'200'}]];
  }});
  assert.equal(await store.resolve('bad',100),null);
  assert.equal(calls,0);
  assert.deepEqual(await store.resolve(token,100),{userId:'alice',credentialDigest,expiresAt:200});
  const expired=mysqlSessionStore({execute:async()=>[[{user_id:'alice',credential_digest:credentialDigest,expires_at_ms:'100'}]]});
  assert.equal(await expired.resolve(token,100),null);
});
test('invalid inserts fail before SQL and pruning is bounded',async()=>{
  let calls=0;
  const store=mysqlSessionStore({execute:async(sql,args)=>{calls++;assert.match(sql,/LIMIT 1000/);assert.deepEqual(args,[100]);return [{affectedRows:3}];}});
  await assert.rejects(store.insert(token,{userId:'alice',credentialDigest,expiresAt:100},100),TypeError);
  assert.equal(calls,0);
  assert.equal(await store.prune(100),3);
});
