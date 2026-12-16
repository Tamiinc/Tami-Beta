import crypto from 'crypto';
import type { ServerFunctionRequest, ServerFunctionResponse } from './livekitToken.js';
import {
  deleteCloudinaryResource,
  inferCloudinaryResourceFromMessageMeta,
} from './cloudinary.js';
import { runScheduledAccountDeletions } from './accountLifecycleHandler.js';

const DEFAULT_PROJECT_ID = 'tami-chat';
const DEFAULT_BUCKET = 'tami-chat.firebasestorage.app';
const MAX_BATCHES_PER_RUN = 5;
const BATCH_LIMIT = 100;

interface ServiceAccountCreds {
  project_id?: string;
  client_email: string;
  private_key: string;
}

export interface CleanupRunSummary {
  ok: boolean;
  scanned: number;
  deletedMessages: number;
  deletedAttachments: number;
  updatedConversations: number;
  errorsCount: number;
  durationMs: number;
  executedAt: string;
}

const NO_STORE_JSON = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
};

function getHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | undefined {
  const direct = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(direct)) return direct[0];
  return direct;
}

function base64UrlEncode(input: string | Buffer): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Safely parses `FIREBASE_SERVICE_ACCOUNT_JSON` (raw JSON or base64-encoded JSON)
 * and normalizes escaped `\n` sequences inside PEM `private_key`.
 */
export function parseServiceAccountCreds(rawInput?: string): ServiceAccountCreds {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    throw new Error('CLEANUP_SERVICE_ACCOUNT_NOT_CONFIGURED');
  }

  let jsonString = trimmed;
  if (!trimmed.startsWith('{')) {
    try {
      const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) {
        jsonString = decoded;
      }
    } catch {
      // Keep original string for JSON.parse error handling below
    }
  }

  let parsed: Partial<ServiceAccountCreds>;
  try {
    parsed = JSON.parse(jsonString) as Partial<ServiceAccountCreds>;
  } catch {
    throw new Error('INVALID_SERVICE_ACCOUNT_JSON_FORMAT');
  }

  if (
    !parsed ||
    typeof parsed.client_email !== 'string' ||
    !parsed.client_email.includes('@') ||
    typeof parsed.private_key !== 'string' ||
    !parsed.private_key.includes('PRIVATE KEY')
  ) {
    throw new Error('INVALID_SERVICE_ACCOUNT_CREDENTIALS');
  }

  return {
    project_id:
      typeof parsed.project_id === 'string' && parsed.project_id
        ? parsed.project_id
        : DEFAULT_PROJECT_ID,
    client_email: parsed.client_email,
    private_key: parsed.private_key.replace(/\\n/g, '\n'),
  };
}

async function getGoogleAccessToken(creds: ServiceAccountCreds): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: creds.client_email,
      scope:
        'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/devstorage.read_write',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claimSet}`);
  signer.end();
  const signature = base64UrlEncode(signer.sign(creds.private_key));
  const assertion = `${header}.${claimSet}.${signature}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text().catch(() => '');
    throw new Error(`OAUTH_TOKEN_FAILED_${tokenRes.status}: ${errText.slice(0, 300)}`);
  }

  const tokenJson = (await tokenRes.json()) as { access_token?: string };
  if (!tokenJson.access_token) {
    throw new Error('MISSING_ACCESS_TOKEN');
  }
  return tokenJson.access_token;
}

async function refreshConversationPreview(
  _projectId: string,
  convDocName: string,
  accessToken: string
): Promise<boolean> {
  try {
    const latestQueryUrl = `https://firestore.googleapis.com/v1/${convDocName}:runQuery`;
    const latestRes = await fetch(latestQueryUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'messages' }],
          orderBy: [{ field: { fieldPath: 'createdAtMs' }, direction: 'DESCENDING' }],
          limit: 1,
        },
      }),
    });

    if (!latestRes.ok) return false;
    const latestRows = (await latestRes.json()) as Array<{
      document?: { fields?: Record<string, any> };
    }>;
    const latestFields = latestRows.find((r) => r.document?.fields)?.document?.fields;

    let nextLastMessage = 'Tin nhắn tự xóa đã hết hạn';
    let nextLastMessageAt = '';

    if (latestFields) {
      const isEncrypted = latestFields.isEncrypted?.booleanValue === true;
      const mediaType = latestFields.mediaType?.stringValue || '';
      const mediaName = latestFields.mediaName?.stringValue || '';
      const content = latestFields.content?.stringValue || '';
      nextLastMessageAt = latestFields.createdAt?.stringValue || '';

      if (isEncrypted) nextLastMessage = 'Tin nhắn được mã hóa đầu cuối';
      else if (mediaType === 'sticker') nextLastMessage = 'Nhãn dán Tami';
      else if (mediaType === 'audio') nextLastMessage = 'Tin nhắn thoại';
      else if (mediaType === 'image') nextLastMessage = content || 'Hình ảnh';
      else if (mediaType === 'video') nextLastMessage = content || 'Video';
      else if (mediaType === 'file') nextLastMessage = content || mediaName || 'Tệp đính kèm';
      else nextLastMessage = content || 'Tin nhắn';
    }

    const patchUrl = `https://firestore.googleapis.com/v1/${convDocName}?updateMask.fieldPaths=lastMessage&updateMask.fieldPaths=lastMessageAt`;
    const patchRes = await fetch(patchUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        fields: {
          lastMessage: { stringValue: nextLastMessage },
          lastMessageAt: { stringValue: nextLastMessageAt },
        },
      }),
    });

    return patchRes.ok;
  } catch (err) {
    console.warn('[Tami Cleanup] Failed to refresh conversation preview:', convDocName, err);
    return false;
  }
}

export async function runExpiredMessagesCleanup(source = 'http'): Promise<CleanupRunSummary> {
  const startedAt = Date.now();
  const creds = parseServiceAccountCreds(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
  const projectId = creds.project_id || DEFAULT_PROJECT_ID;
  const bucket =
    process.env.FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app` || DEFAULT_BUCKET;

  console.info(
    JSON.stringify({
      event: 'cleanup_started',
      source,
      projectId,
      bucket,
      timestamp: new Date(startedAt).toISOString(),
    })
  );

  const accessToken = await getGoogleAccessToken(creds);
  const queryUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/(default)/documents:runQuery`;

  let scanned = 0;
  let deletedMessages = 0;
  let deletedAttachments = 0;
  let errorsCount = 0;
  const touchedConversations = new Set<string>();

  for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
    const nowMs = Date.now();
    const queryRes = await fetch(queryUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'messages', allDescendants: true }],
          where: {
            compositeFilter: {
              op: 'AND',
              filters: [
                {
                  fieldFilter: {
                    field: { fieldPath: 'isDisappearing' },
                    op: 'EQUAL',
                    value: { booleanValue: true },
                  },
                },
                {
                  fieldFilter: {
                    field: { fieldPath: 'expiresAtMs' },
                    op: 'LESS_THAN_OR_EQUAL',
                    value: { integerValue: String(nowMs) },
                  },
                },
              ],
            },
          },
          limit: BATCH_LIMIT,
        },
      }),
    });

    if (!queryRes.ok) {
      const errText = await queryRes.text().catch(() => '');
      throw new Error(`FIRESTORE_QUERY_FAILED_${queryRes.status}: ${errText.slice(0, 400)}`);
    }

    const rows = (await queryRes.json()) as Array<{
      document?: { name: string; fields?: Record<string, any> };
    }>;

    let batchDeleted = 0;
    let validDocsInBatch = 0;

    for (const row of rows) {
      const doc = row.document;
      if (!doc?.name || !doc.fields) continue;
      validDocsInBatch++;
      scanned++;

      const isDisappearing = doc.fields.isDisappearing?.booleanValue === true;
      const expiresRaw = doc.fields.expiresAtMs?.integerValue ?? doc.fields.expiresAtMs?.doubleValue;
      const expiresAtMs =
        typeof expiresRaw === 'string' || typeof expiresRaw === 'number' ? Number(expiresRaw) : NaN;

      // Strict guard: never delete non-disappearing or unexpired messages
      if (!isDisappearing || !Number.isFinite(expiresAtMs) || expiresAtMs > nowMs) {
        continue;
      }

      try {
        const delDocRes = await fetch(`https://firestore.googleapis.com/v1/${doc.name}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
        });

        if (delDocRes.ok) {
          deletedMessages++;
          batchDeleted++;
          const convMatch = doc.name.match(/^(.*\/conversations\/[^/]+)\/messages\/[^/]+$/);
          if (convMatch?.[1]) {
            touchedConversations.add(convMatch[1]);
          }
        } else {
          errorsCount++;
          const errBody = await delDocRes.text().catch(() => '');
          console.error(
            '[Tami Cleanup] Message delete failed:',
            doc.name,
            delDocRes.status,
            errBody.slice(0, 200)
          );
        }
      } catch (docErr) {
        errorsCount++;
        console.error('[Tami Cleanup] Message delete error:', doc.name, docErr);
      }

      const storagePath = doc.fields.mediaStoragePath?.stringValue;
      const mediaUrl = doc.fields.mediaUrl?.stringValue;
      const mediaType = doc.fields.mediaType?.stringValue;
      const mediaMimeType = doc.fields.mediaMimeType?.stringValue;
      const senderId = doc.fields.senderId?.stringValue;
      if (
        typeof storagePath === 'string' &&
        storagePath.startsWith('cloudinary:') &&
        typeof senderId === 'string' &&
        senderId
      ) {
        try {
          const meta = inferCloudinaryResourceFromMessageMeta({
            storagePath,
            url: mediaUrl,
            mediaType,
            mimeType: mediaMimeType,
          });
          if (meta.publicId) {
            const res = await deleteCloudinaryResource({
              publicId: meta.publicId,
              ownerUid: senderId,
              resourceType: meta.resourceType,
              deliveryType: meta.deliveryType,
            });
            if (res.deleted) deletedAttachments++;
          }
        } catch (objErr) {
          errorsCount++;
          console.error('[Tami Cleanup] Cloudinary attachment delete error:', storagePath, objErr);
        }
      } else if (
        typeof storagePath === 'string' &&
        storagePath.startsWith('chat_attachments/') &&
        !storagePath.includes('..')
      ) {
        try {
          const delObjUrl = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
            bucket
          )}/o/${encodeURIComponent(storagePath)}`;
          const delObjRes = await fetch(delObjUrl, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${accessToken}` },
          });
          if (delObjRes.ok) {
            deletedAttachments++;
          } else if (delObjRes.status !== 404) {
            errorsCount++;
            const errBody = await delObjRes.text().catch(() => '');
            console.error(
              '[Tami Cleanup] Attachment delete failed:',
              storagePath,
              delObjRes.status,
              errBody.slice(0, 200)
            );
          }
        } catch (objErr) {
          errorsCount++;
          console.error('[Tami Cleanup] Attachment delete error:', storagePath, objErr);
        }
      }
    }

    if (validDocsInBatch < BATCH_LIMIT || batchDeleted === 0) {
      break;
    }
  }

  let updatedConversations = 0;
  for (const convDocName of touchedConversations) {
    const refreshed = await refreshConversationPreview(projectId, convDocName, accessToken);
    if (refreshed) updatedConversations++;
  }

  const summary: CleanupRunSummary = {
    ok: errorsCount === 0,
    scanned,
    deletedMessages,
    deletedAttachments,
    updatedConversations,
    errorsCount,
    durationMs: Date.now() - startedAt,
    executedAt: new Date().toISOString(),
  };

  console.info(JSON.stringify({ event: 'cleanup_completed', source, ...summary }));
  return summary;
}

function isAuthorizedCleanupCaller(headers: Record<string, string | string[] | undefined>): {
  authorized: boolean;
  configured: boolean;
} {
  const validSecrets = [process.env.CRON_SECRET, process.env.CLEANUP_CRON_SECRET].filter(
    (v): v is string => typeof v === 'string' && v.trim().length > 0
  );
  if (validSecrets.length === 0) {
    return { authorized: false, configured: false };
  }

  const authHeader = getHeader(headers, 'authorization') || '';
  const providedSecret = authHeader.startsWith('Bearer ')
    ? authHeader.slice('Bearer '.length).trim()
    : '';
  if (!providedSecret) {
    return { authorized: false, configured: true };
  }

  const matched = validSecrets.some((secret) => constantTimeEquals(providedSecret, secret));
  return { authorized: matched, configured: true };
}

export async function handleCleanupExpiredRequest(
  event: ServerFunctionRequest,
  source = 'http_trigger'
): Promise<ServerFunctionResponse> {
  const allowedMethods = source === 'vercel_cron' ? ['GET', 'POST'] : ['POST'];
  if (!allowedMethods.includes(event.httpMethod)) {
    return {
      statusCode: 405,
      headers: NO_STORE_JSON,
      body: JSON.stringify({ error: 'Method not allowed' }),
    };
  }

  const authCheck = isAuthorizedCleanupCaller(event.headers);
  if (!authCheck.configured) {
    return {
      statusCode: 503,
      headers: NO_STORE_JSON,
      body: JSON.stringify({ error: 'CLEANUP_SECRET_NOT_CONFIGURED' }),
    };
  }
  if (!authCheck.authorized) {
    console.warn(`[Tami Cleanup] Rejected unauthorized ${source} trigger`);
    return {
      statusCode: 401,
      headers: NO_STORE_JSON,
      body: JSON.stringify({ error: 'UNAUTHORIZED_CLEANUP_TRIGGER' }),
    };
  }

  try {
    const summary = await runExpiredMessagesCleanup(source);
    let accountDeletionSummary: Record<string, unknown> | null = null;
    try {
      accountDeletionSummary = await runScheduledAccountDeletions(source);
    } catch (delErr: any) {
      accountDeletionSummary = {
        ok: false,
        error: delErr?.message || 'ACCOUNT_DELETION_WORKER_FAILED',
      };
    }
    return {
      statusCode: 200,
      headers: NO_STORE_JSON,
      body: JSON.stringify({ ...summary, accountDeletionSummary }),
    };
  } catch (err: any) {
    const msg = err?.message || 'Cleanup failed';
    const isMissingConfig = msg.includes('NOT_CONFIGURED');
    console.error('[Tami Cleanup] Run failed:', msg);
    return {
      statusCode: isMissingConfig ? 503 : 500,
      headers: NO_STORE_JSON,
      body: JSON.stringify({ ok: false, error: msg }),
    };
  }
}
