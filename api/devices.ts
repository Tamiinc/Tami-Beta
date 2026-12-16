import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  handleDeviceRequest,
  handleReverseGeocodeRequest,
} from '../lib/server/deviceLocationHandler.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const method = (req.method || 'GET').toUpperCase();
  const query = (req.query || {}) as Record<string, string | string[] | undefined>;
  const rawAction = Array.isArray(query.action) ? query.action[0] : query.action;
  const endpointHint = typeof rawAction === 'string' ? rawAction : undefined;

  const result =
    endpointHint === 'reverse-geocode' || (req.url && req.url.includes('/geocode/reverse'))
      ? await handleReverseGeocodeRequest({
          httpMethod: method,
          headers: req.headers as Record<string, string | string[] | undefined>,
          query,
        })
      : await handleDeviceRequest({
          httpMethod: method,
          headers: req.headers as Record<string, string | string[] | undefined>,
          body: method === 'GET' ? null : JSON.stringify(req.body ?? {}),
          bodyObj: method === 'GET' ? undefined : (req.body as Record<string, any> | undefined),
          query,
          clientIp: typeof req.socket?.remoteAddress === 'string' ? req.socket.remoteAddress : null,
          endpointHint,
        });

  if (result.headers) {
    for (const [k, v] of Object.entries(result.headers)) {
      res.setHeader(k, v);
    }
  }
  return res.status(result.statusCode).send(result.body);
}
