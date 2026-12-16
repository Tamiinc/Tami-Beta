import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleAccountLifecycleRequest } from '../lib/server/accountLifecycleHandler.js';

type AccountActionHint =
  | 'status'
  | 'otp_send'
  | 'deactivate'
  | 'delete'
  | 'reactivate'
  | 'recover'
  | 'logout_all_devices'
  | 'cron_delete';

function resolveActionHint(
  query: VercelRequest['query'],
  url?: string
): AccountActionHint | undefined {
  const rawHint = Array.isArray(query?.action) ? query.action[0] : query?.action;
  const candidate = String(rawHint || '').trim().toLowerCase();
  if (candidate === 'logout-all' || candidate === 'logout_all_devices') {
    return 'logout_all_devices';
  }
  if (
    candidate === 'status' ||
    candidate === 'otp_send' ||
    candidate === 'deactivate' ||
    candidate === 'delete' ||
    candidate === 'reactivate' ||
    candidate === 'recover' ||
    candidate === 'cron_delete'
  ) {
    return candidate;
  }

  if (typeof url === 'string') {
    const pathname = url.split('?')[0].toLowerCase();
    if (pathname.endsWith('/account/status')) return 'status';
    if (pathname.endsWith('/account/otp/send')) return 'otp_send';
    if (pathname.endsWith('/account/deactivate')) return 'deactivate';
    if (pathname.endsWith('/account/delete')) return 'delete';
    if (pathname.endsWith('/account/reactivate')) return 'reactivate';
    if (pathname.endsWith('/account/recover')) return 'recover';
    if (pathname.endsWith('/account/logout-all')) return 'logout_all_devices';
    if (pathname.endsWith('/cron/account-deletions')) return 'cron_delete';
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
 * Unified Account Deactivation, Email OTP & 30-Day Deletion API:
 * - GET  /api/account/status
 * - POST /api/account/otp/send
 * - POST /api/account/deactivate
 * - POST /api/account/delete
 * - POST /api/account/reactivate
 * - POST /api/account/recover
 * - GET|POST /api/cron/account-deletions
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const method = (req.method || 'GET').toUpperCase();
  const actionHint = resolveActionHint(req.query, req.url);

  const result = await handleAccountLifecycleRequest({
    httpMethod: method,
    headers: req.headers as Record<string, string | string[] | undefined>,
    body: method === 'GET' ? null : normalizeBody(req.body),
    query: req.query as Record<string, string | string[] | undefined>,
    actionHint,
  });

  if (result.headers) {
    for (const [key, value] of Object.entries(result.headers)) {
      res.setHeader(key, value);
    }
  }
  return res.status(result.statusCode).send(result.body);
}
