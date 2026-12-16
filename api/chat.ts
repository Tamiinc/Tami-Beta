import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleAiRouterRequest } from '../lib/server/aiRouter.js';

/**
 * POST /api/chat — Tami Intelligence 5.0 Unified Chat & Tool Calling Endpoint
 * GET  /api/chat — Returns registered AI tool schemas & runtime metadata
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const result = await handleAiRouterRequest({
    httpMethod: (req.method || 'GET').toUpperCase(),
    headers: req.headers as Record<string, string | string[] | undefined>,
    body: req.body,
    clientIp: req.socket?.remoteAddress,
  });

  for (const [k, v] of Object.entries(result.headers)) {
    res.setHeader(k, v);
  }
  return res.status(result.statusCode).send(result.body);
}
