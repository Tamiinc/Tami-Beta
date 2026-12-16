import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleVerificationRequest } from '../lib/server/verificationHandler.js';

type VerificationActionHint = 'create' | 'register' | 'activate' | 'status' | 'revoke' | 'approve';

const METHOD_GUARDS: Partial<Record<VerificationActionHint, string[]>> = {
  create: ['POST'],
  register: ['POST'],
  activate: ['POST'],
  revoke: ['POST'],
  status: ['GET'],
};

function normalizeActionHint(
  query: VercelRequest['query'],
  url?: string
): VerificationActionHint | undefined {
  const rawQueryHint = Array.isArray(query?.actionHint)
    ? query.actionHint[0]
    : query?.actionHint;
  const candidate = String(rawQueryHint || '').trim().toLowerCase();
  if (
    candidate === 'create' ||
    candidate === 'register' ||
    candidate === 'activate' ||
    candidate === 'status' ||
    candidate === 'revoke' ||
    candidate === 'approve'
  ) {
    return candidate;
  }

  if (typeof url === 'string') {
    const pathname = url.split('?')[0].toLowerCase();
    if (pathname.endsWith('/verification/create')) return 'create';
    if (pathname.endsWith('/verification/register')) return 'register';
    if (pathname.endsWith('/verification/activate')) return 'activate';
    if (pathname.endsWith('/verification/status')) return 'status';
    if (pathname.endsWith('/verification/revoke')) return 'revoke';
  }
  return undefined;
}

function normalizeBody(body: unknown): string | null {
  if (body == null) return null;
  if (typeof body === 'string') return body;
  if (Buffer.isBuffer(body)) return body.toString('utf8');
  return JSON.stringify(body);
}

/**
 * Unified Tami Verified API entrypoint (serves /api/verification and rewritten /api/verification/* routes):
 * - GET   /api/verification | /api/verification/status
 * - POST  /api/verification/create | /register | /activate | /revoke | /api/verification
 * - PATCH /api/verification
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const method = (req.method || 'GET').toUpperCase();
  const actionHint = normalizeActionHint(req.query, req.url);

  const allowedMethods = actionHint ? METHOD_GUARDS[actionHint] : undefined;
  if (allowedMethods && method !== 'OPTIONS' && !allowedMethods.includes(method)) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
  }

  const endpointPath =
    typeof req.url === 'string' && req.url
      ? req.url.split('?')[0]
      : actionHint
        ? `/api/verification/${actionHint}`
        : '/api/verification';

  const result = await handleVerificationRequest({
    httpMethod: method,
    headers: req.headers as Record<string, string | string[] | undefined>,
    body: method === 'GET' ? null : normalizeBody(req.body),
    query: req.query as Record<string, string | string[] | undefined>,
    actionHint,
    endpoint: endpointPath,
  });

  if (result.headers) {
    for (const [k, v] of Object.entries(result.headers)) {
      res.setHeader(k, v);
    }
  }
  return res.status(result.statusCode).send(result.body);
}
