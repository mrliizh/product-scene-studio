import { randomBytes, createCipheriv } from 'node:crypto';
import { writeFile, chmod } from 'node:fs/promises';

// Reads the secret without terminal echo or command-line arguments.
process.stdout.write('Paste Dify API key (hidden), then Enter: ');
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.resume();
let value = '';
process.stdin.on('data', async (chunk) => {
  for (const char of chunk.toString()) {
    if (char === '\u0003') process.exit(1);
    if (char === '\u007f') { value = value.slice(0, -1); continue; }
    if (char === '\r' || char === '\n') {
      process.stdin.pause();
      if (process.stdin.isTTY) process.stdin.setRawMode(false);
      const secret = value.trim().replace(/^<|>$/g, '');
      if (!/^app-[A-Za-z0-9_-]+$/.test(secret)) {
        console.error('\nInvalid app API key format.'); process.exit(1);
      }
      const key = randomBytes(32);
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final(), cipher.getAuthTag()]);
      const encrypted = `${iv.toString('base64')}.${ciphertext.toString('base64')}`;
      await writeFile('.dev.vars', `DIFY_API_BASE="https://api.dify.ai/v1"\nDIFY_ENCRYPTION_KEY="${key.toString('base64')}"\nDIFY_API_KEY_ENCRYPTED="${encrypted}"\n`, { mode: 0o600 });
      await chmod('.dev.vars', 0o600);
      console.log('\nEncrypted server configuration saved. No plaintext API key stored.');
      process.exit(0);
    }
    value += char;
  }
});
