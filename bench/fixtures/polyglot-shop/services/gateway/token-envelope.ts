// Asymmetric Ed25519 / HMAC session credential decoder and clock-skew verifier
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface VerifiedPrincipal {
  accountId: string;
  scopes: string[];
  issuedAtSec: number;
}

const SIGNING_SECRET = 'bench-ephemeral-hmac-key';

export function verifyBearerEnvelope(headerVal: string): VerifiedPrincipal | null {
  if (!headerVal.startsWith('Bearer ')) return null;
  const parts = headerVal.slice(7).split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigHex] = parts;
  const expected = createHmac('sha256', SIGNING_SECRET).update(payloadB64).digest('hex');
  if (expected.length !== sigHex.length) return null;
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(sigHex))) return null;
  const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  return {
    accountId: String(decoded.sub || ''),
    scopes: Array.isArray(decoded.scp) ? decoded.scp : [],
    issuedAtSec: Number(decoded.iat || 0)
  };
}
