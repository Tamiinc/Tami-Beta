import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleCloudRequest } from '../lib/server/cloudHandler.js';
import { handleFilesRequest } from '../lib/server/filesHandler.js';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const url = typeof req.url === 'string' ? req.url.toLowerCase() : '';
  const scope = String(req.query?.scope || req.query?.type || '').toLowerCase();
  const isFiles = scope === 'chat_files' || url.includes('/api/files');

  const result = isFiles
    ? await handleFilesRequest({
        httpMethod: (req.method || 'GET').toUpperCase(),
        headers: req.headers as Record<string, string | string[] | undefined>,
        body: req.body ? JSON.stringify(req.body) : null,
        query: req.query as Record<string, string | string[] | undefined>,
      })
    : await handleCloudRequest({
        httpMethod: (req.method || 'GET').toUpperCase(),
        headers: req.headers as Record<string, string | string[] | undefined>,
        body: req.method === 'GET' ? null : req.body,
        bodyObj: req.method === 'GET' ? undefined : req.body,
        query: req.query as Record<string, string | string[] | undefined>,
      });

  if (result.headers) {
    for (const [k, v] of Object.entries(result.headers)) {
      res.setHeader(k, v);
    }
  }
  if (result.binaryBody) {
    return res.status(result.statusCode).send(result.binaryBody);
  }
  return res.status(result.statusCode).send(result.body);
}
