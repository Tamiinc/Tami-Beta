import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handlePostsRequest } from '../lib/server/postsHandler.js';
import { handleJournalsRequest } from '../lib/server/journalsHandler.js';
import { handleEventsRequest } from '../lib/server/eventsHandler.js';

/**
 * Unified Posts & Profile Content (Journals/Events) Serverless Function:
 * - /api/posts -> Social posts CRUD
 * - /api/journals -> Personal & business journals CRUD
 * - /api/events -> Community events & RSVP
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const section = String(req.query?.section || req.query?.type || '').toLowerCase();
  const url = typeof req.url === 'string' ? req.url.toLowerCase() : '';
  const requestEvent = {
    httpMethod: (req.method || 'GET').toUpperCase(),
    headers: req.headers as Record<string, string | string[] | undefined>,
    body: req.body ? JSON.stringify(req.body) : null,
    query: req.query as Record<string, string | string[] | undefined>,
  };

  let result;
  if (section === 'events' || url.includes('/api/events')) {
    result = await handleEventsRequest(requestEvent);
  } else if (section === 'journals' || url.includes('/api/journals')) {
    result = await handleJournalsRequest(requestEvent);
  } else {
    result = await handlePostsRequest(requestEvent);
  }

  if (result.headers) {
    for (const [k, v] of Object.entries(result.headers)) {
      res.setHeader(k, v);
    }
  }
  return res.status(result.statusCode).send(result.body);
}
