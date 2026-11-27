// HTTP API gateway entry routing checkout, refund, and inventory requests
import { verifyBearerEnvelope } from './token-envelope.ts';
import { submitCheckoutFlow } from '../checkout/order-orchestrator.ts';
import { evaluateRateWindow } from './sliding-quota.ts';

export interface HttpRequest {
  path: string;
  ip: string;
  authorization?: string;
  idempotencyKey?: string;
  body: Record<string, unknown>;
}

export async function handleGatewayRequest(req: HttpRequest) {
  const allowed = evaluateRateWindow(req.ip, req.path);
  if (!allowed.ok) {
    return { status: 429, retryAfterMs: allowed.coolDownMs };
  }
  const principal = verifyBearerEnvelope(req.authorization || '');
  if (!principal) {
    return { status: 401, error: 'unauthenticated' };
  }
  if (req.path === '/api/v1/checkout') {
    const order = await submitCheckoutFlow(principal.accountId, req.body, req.idempotencyKey || '');
    return { status: 200, order };
  }
  return { status: 404, error: 'route_not_found' };
}
