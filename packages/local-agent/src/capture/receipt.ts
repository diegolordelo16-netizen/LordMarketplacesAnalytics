import { createHash } from 'node:crypto';

/** Preserve the legacy receipt format, including optional SPA record identity. */
export function captureIdentity(url: string, filterSignature = '', capturePageIdentity?: string) {
  const source = new URL(url);
  if (source.protocol !== 'https:' || source.username || source.password) throw Error('URL do recibo inválida');
  source.hash = '';
  source.searchParams.sort();
  return createHash('sha256').update(capturePageIdentity
    ? JSON.stringify([source.href, filterSignature, capturePageIdentity])
    : filterSignature ? JSON.stringify([source.href, filterSignature]) : source.href).digest('hex');
}
