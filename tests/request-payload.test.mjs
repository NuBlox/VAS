import test from 'node:test';
import assert from 'node:assert/strict';
import { readPayload, MAX_JSON_BYTES } from '../src/lib/server/runtime/request-payload.js';
const request = (body, headers = {}) => new Request('http://localhost/', {method:'POST',body,duplex:'half',headers:{'content-type':'application/json',...headers}});
const status = n => e => e.status === n;
test('valid JSON and exact byte boundary', async () => {
  assert.deepEqual(await readPayload(request('{"ok":true}')), {ok:true});
  assert.equal((await readPayload(request('"'+ 'a'.repeat(MAX_JSON_BYTES-2)+'"'))).length,MAX_JSON_BYTES-2);
});
test('rejects invalid media type, declared size and malformed JSON', async () => {
  await assert.rejects(readPayload(request('{}',{'content-type':'application/jsonx'})),status(415));
  await assert.rejects(readPayload(request('{}',{'content-length':'65537'})),status(413));
  await assert.rejects(readPayload(request('{}',{'content-length':'-1'})),status(400));
  await assert.rejects(readPayload(request('{')),status(400));
});
test('counts UTF-8 bytes rather than characters', async () => {
  await assert.rejects(readPayload(request('"'+ 'é'.repeat(32768)+'"')),status(413));
  await assert.rejects(readPayload(request(new Uint8Array([34,255,34]))),status(400));
});
test('cancels oversized chunked stream even with misleading length', async () => {
  let cancelled=false;
  const stream=new ReadableStream({pull(c){c.enqueue(new Uint8Array(32769));},cancel(){cancelled=true;}});
  await assert.rejects(readPayload(request(stream,{'content-length':'1'})),status(413));
  assert.equal(cancelled,true);
});
test('accepts a multibyte character split across chunks', async () => {
  const stream=new ReadableStream({start(c){c.enqueue(new Uint8Array([34,195]));c.enqueue(new Uint8Array([169,34]));c.close();}});
  assert.equal(await readPayload(request(stream)), 'é');
});
