import { RecordError } from '../../studio/records.js';

export const MAX_JSON_BYTES = 65536;
export async function readPayload(request) {
  const media = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (media !== 'application/json') throw new RecordError('Expected application/json', 415);
  const length = request.headers.get('content-length');
  if (length !== null && !/^\d+$/.test(length)) throw new RecordError('Invalid content length', 400);
  if (length !== null && Number(length) > MAX_JSON_BYTES) throw new RecordError('JSON payload exceeds 64 KiB', 413);
  if (!request.body) throw new RecordError('Invalid JSON', 400);
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0, payload = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_JSON_BYTES) {
        // Do not wait for an untrusted stream's cancellation promise.
        void reader.cancel().catch(() => {});
        throw new RecordError('JSON payload exceeds 64 KiB', 413);
      }
      payload += decoder.decode(value, { stream: true });
    }
    payload += decoder.decode();
  } catch (err) {
    if (err instanceof RecordError) throw err;
    void reader.cancel().catch(() => {});
    throw new RecordError('Unable to read request', 400);
  } finally { reader.releaseLock(); }
  try { return JSON.parse(payload); }
  catch { throw new RecordError('Invalid JSON', 400); }
}
