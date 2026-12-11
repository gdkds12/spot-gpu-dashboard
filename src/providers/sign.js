// 서명이 필요한 API용 도우미 (서버 수집기에서만 사용, Node 내장 crypto만 씀)
import { createHmac, createHash, randomUUID } from 'node:crypto';

const enc3986 = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** 알리바바 클라우드 RPC 서명 v1 (HMAC-SHA1). 서명된 쿼리 문자열을 돌려줍니다. */
export function alibabaSignedQuery(params, accessKeyId, secret, { timestamp, nonce } = {}) {
  const all = {
    Format: 'JSON', SignatureMethod: 'HMAC-SHA1', SignatureVersion: '1.0',
    SignatureNonce: nonce || randomUUID(), AccessKeyId: accessKeyId,
    Timestamp: timestamp || new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    ...params,
  };
  const canonical = Object.keys(all).sort().map((k) => `${enc3986(k)}=${enc3986(all[k])}`).join('&');
  const toSign = `GET&${enc3986('/')}&${enc3986(canonical)}`;
  const sig = createHmac('sha1', `${secret}&`).update(toSign).digest('base64');
  return `Signature=${enc3986(sig)}&${canonical}`;
}

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const hmac = (key, s) => createHmac('sha256', key).update(s).digest();

/** 텐센트 클라우드 TC3-HMAC-SHA256 서명 헤더 */
export function tencentHeaders({ host, service, action, version, region, body, secretId, secretKey, timestamp }) {
  const ts = timestamp ?? Math.floor(Date.now() / 1000);
  const date = new Date(ts * 1000).toISOString().slice(0, 10);
  const ct = 'application/json; charset=utf-8';
  const canonical = `POST\n/\n\ncontent-type:${ct}\nhost:${host}\nx-tc-action:${action.toLowerCase()}\n\ncontent-type;host;x-tc-action\n${sha256(body)}`;
  const scope = `${date}/${service}/tc3_request`;
  const toSign = `TC3-HMAC-SHA256\n${ts}\n${scope}\n${sha256(canonical)}`;
  const key = hmac(hmac(hmac(`TC3${secretKey}`, date), service), 'tc3_request');
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  return {
    authorization: `TC3-HMAC-SHA256 Credential=${secretId}/${scope}, SignedHeaders=content-type;host;x-tc-action, Signature=${signature}`,
    'content-type': ct, host, 'x-tc-action': action, 'x-tc-timestamp': String(ts), 'x-tc-version': version, 'x-tc-region': region,
  };
}

/** 동시에 n개까지만 실행 */
export async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}
