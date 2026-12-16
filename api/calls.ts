import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handleLiveKitTokenRequest } from '../lib/server/livekitToken.js';
import { handleCallAvailabilityRequest } from '../lib/server/callAvailabilityHandler.js';
import { handleCallManagementRequest } from '../lib/server/callManagementHandler.js';

function normalizeBody(body: unknown): string | null {
  if (body == null) return null;
  if (typeof body === 'string') return body;
  if (Buffer.isBuffer(body)) return body.toString('utf8');
  return JSON.stringify(body);
}

type CallApiAction =
  | 'token'
  | 'availability'
  | 'create'
  | 'status'
  | 'state'
  | 'ice-config'
  | 'push-config'
  | 'push-subscribe'
  | 'push-unsubscribe';

function resolveCallAction(req: VercelRequest): CallApiAction {
  const raw = req.query?.action || req.query?.target || req.query?.endpoint;
  const action = Array.isArray(raw) ? raw[0] : raw;
  if (
    action === 'availability' ||
    action === 'token' ||
    action === 'create' ||
    action === 'status' ||
    action === 'state' ||
    action === 'ice-config' ||
    action === 'push-config' ||
    action === 'push-subscribe' ||
    action === 'push-unsubscribe'
  ) {
    return action;
  }
  const url = typeof req.url === 'string' ? req.url.toLowerCase() : '';
  if (url.includes('call-availability') || url.includes('/availability')) {
    return 'availability';
  }
  return 'token';
}

/**
 * Unified Call Management Serverless Function:
 * - POST /api/calls?action=create -> authoritative call creation + push + ICE config
 * - GET/POST /api/calls?action=status -> verify call validity/expiry
 * - POST /api/calls?action=state -> sync call status
 * - GET/POST /api/calls?action=ice-config -> ephemeral coturn TURN + STUN config
 * - GET /api/calls?action=push-config | POST push-subscribe | push-unsubscribe
 * - POST /api/livekit-token | /api/calls?action=token -> signed LiveKit SFU token
 * - POST /api/call-availability | /api/calls?action=availability -> callee online/busy/offline
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const action = resolveCallAction(req);
  const normalizedBody = normalizeBody(req.body);
  const requestEvent = {
    httpMethod: (req.method || 'GET').toUpperCase(),
    headers: req.headers as Record<string, string | string[] | undefined>,
    body: normalizedBody,
    bodyObj: req.body,
    query: req.query as Record<string, string | string[] | undefined>,
  };

  let result;
  if (action === 'availability') {
    result = await handleCallAvailabilityRequest(requestEvent);
  } else if (action === 'token') {
    result = await handleLiveKitTokenRequest(requestEvent);
  } else {
    result = await handleCallManagementRequest({
      ...requestEvent,
      action,
    });
  }

  if (result.headers) {
    for (const [key, value] of Object.entries(result.headers)) {
      res.setHeader(key, value);
    }
  }

  return res.status(result.statusCode).send(result.body);
}




