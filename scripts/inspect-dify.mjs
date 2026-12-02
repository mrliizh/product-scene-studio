import { readFile } from 'node:fs/promises';
import { createDecipheriv } from 'node:crypto';
const vars = Object.fromEntries((await readFile('.dev.vars', 'utf8')).trim().split('\n').map(line => {
  const i = line.indexOf('='); return [line.slice(0, i), JSON.parse(line.slice(i + 1))];
}));
const [iv, value] = vars.DIFY_API_KEY_ENCRYPTED.split('.').map(x => Buffer.from(x, 'base64'));
const decipher = createDecipheriv('aes-256-gcm', Buffer.from(vars.DIFY_ENCRYPTION_KEY, 'base64'), iv);
decipher.setAuthTag(value.subarray(-16));
const key = Buffer.concat([decipher.update(value.subarray(0, -16)), decipher.final()]).toString();
for (const path of ['/info', '/parameters']) {
  try {
    const response = await fetch(vars.DIFY_API_BASE + path, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(30000) });
    console.log(path, response.status, (await response.text()).replaceAll(key, '[REDACTED]'));
  } catch (error) { console.error(path, error.message, error.cause?.code || ''); }
}
