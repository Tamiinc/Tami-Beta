import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleTamiAiRequest } from '../lib/server/tamiAiHandler.js';

/**
 * POST /api/tami-ai — Tami AI chat window powered by Gemini Helium (Interactions API)
 * GET  /api/tami-ai — Returns runtime configuration metadata
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const result = await handleTamiAiRequest({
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
