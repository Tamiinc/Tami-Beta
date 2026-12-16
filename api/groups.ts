import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleGroupsRequest } from '../lib/server/groupsHandler.js';

/**
 * GET  /api/groups -> Paginated group members, communities list, or audit logs
 * POST /api/groups -> Role-checked Group/Community RBAC, moderation, polls & invites
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const result = await handleGroupsRequest({
    httpMethod: (req.method || 'GET').toUpperCase(),
    headers: req.headers as Record<string, string | string[] | undefined>,
    body: req.body ? JSON.stringify(req.body) : null,
    query: req.query as Record<string, string | string[] | undefined>,
  });

  if (result.headers) {
    for (const [k, v] of Object.entries(result.headers)) {
      res.setHeader(k, v);
    }
  }
  return res.status(result.statusCode).send(result.body);
}
