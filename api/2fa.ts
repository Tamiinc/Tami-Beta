import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleTwoFactorRequest } from '../lib/server/twoFactorHandler.js';

function normalizeBody(body: unknown): string | null {
  if (body == null) return null;
  if (typeof body === 'string') return body;
  if (Buffer.isBuffer(body)) return body.toString('utf8');
  return JSON.stringify(body);
}

/**
 * Unified Two-Factor Authentication (2FA) & Session Management API:
 * - GET  /api/2fa?action=status
 * - GET  /api/2fa?action=sessions
 * - POST /api/2fa?action=setup
 * - POST /api/2fa?action=verify_setup
 * - POST /api/2fa?action=cancel_setup
 * - POST /api/2fa?action=login
 * - POST /api/2fa?action=recovery
 * - POST /api/2fa?action=regenerate_recovery_codes
 * - POST /api/2fa?action=disable
 * - POST /api/2fa?action=sessions_revoke
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const method = (req.method || 'GET').toUpperCase();
  const rawAction = Array.isArray(req.query?.action) ? req.query.action[0] : req.query?.action;

  const result = await handleTwoFactorRequest({
    httpMethod: method,
    headers: req.headers as Record<string, string | string[] | undefined>,
    body: method === 'GET' ? null : normalizeBody(req.body),
    bodyObj: method === 'GET' ? undefined : (req.body as Record<string, any> | undefined),
    query: req.query as Record<string, string | string[] | undefined>,
    actionHint: typeof rawAction === 'string' ? rawAction : undefined,
    clientIp: typeof req.socket?.remoteAddress === 'string' ? req.socket.remoteAddress : null,
  });

  if (result.headers) {
    for (const [key, value] of Object.entries(result.headers)) {
      res.setHeader(key, value);
    }
  }
  return res.status(result.statusCode).send(result.body);
}
