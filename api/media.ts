import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleMediaRequest } from '../lib/server/mediaHandler.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

/**
 * GET    /api/media -> List owner's media_assets or inspect Cloudinary/Storage health
 * POST   /api/media -> Multipart image upload to Cloudinary OR JSON metadata registration
 * DELETE /api/media -> Remove owned media_assets record & destroy Cloudinary/Storage asset
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const result = await handleMediaRequest({
    httpMethod: (req.method || 'GET').toUpperCase(),
    headers: req.headers as Record<string, string | string[] | undefined>,
    body: null,
    rawReq: req,
    query: req.query as Record<string, string | string[] | undefined>,
  });

  if (result.headers) {
    for (const [k, v] of Object.entries(result.headers)) {
      res.setHeader(k, v);
    }
  }
  return res.status(result.statusCode).send(result.body);
}
