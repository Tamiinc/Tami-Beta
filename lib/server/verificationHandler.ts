import crypto from 'crypto';
import QRCode from 'qrcode';
import {
  createJsonResponse,
  createRequestId,
  createVerificationProofHash,
  firestoreCommitWrites,
  firestoreGetDoc,
  firestoreRunQuery,
  firestoreSetDoc,
  FirestoreRestError,
  getRequestHeader,
  isAdminCaller,
  logServerError,
  logServerEvent,
  requireAuthenticatedCaller,
  resolveFirestoreBearerToken,
  TokenAuthError,
  type FirestoreCommitWriteItem,
} from './firebaseServer.js';
import type { ServerFunctionRequest, ServerFunctionResponse } from './livekitToken.js';
import { isOwnedCloudinaryPublicId } from './cloudinary.js';

const DEFAULT_TTL_MINUTES = 30;
const MIN_TTL_MINUTES = 5;
const MAX_ADMIN_TTL_MINUTES = 1440;
const MAX_FAILED_ATTEMPTS = 5;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

// Unambiguous high-entropy alphabet (32 characters = 5 bits/character -> 80 bits for 16 chars)
const ACTIVATION_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CANONICAL_CODE_RE = /^TAMI-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const COMPACT_CODE_RE = /^TAMI([A-Z0-9]{16})$/;

// Pre-issued unique system verification code (SHA-256 hash only; plaintext never stored)
const SYSTEM_UNIQUE_ACTIVATION_CODE_HASH =
  'fd4111fa2a59ef080edd18678385c47c59c81713336a1d89070a11e235348900';
const SYSTEM_UNIQUE_CODE_MASKED = 'TAMI-****-****-****-FC4Y';
const SYSTEM_UNIQUE_VERIFICATION_ID = 'vreq_tami_origin_badge_01';

export type VerificationActionHint =
  | 'create'
  | 'register'
  | 'activate'
  | 'status'
  | 'revoke'
  | 'approve';

export type ActivationLifecycleStatus =
  | 'PENDING'
  | 'ACTIVE'
  | 'EXPIRED'
  | 'REVOKED'
  | 'FAILED';

export interface VerificationRequestInput extends ServerFunctionRequest {
  query?: Record<string, string | string[] | undefined>;
  actionHint?: VerificationActionHint;
  endpoint?: string;
}

interface AuthDiagnosticState {
  uid: string | null;
  email: string | null;
  emailVerified: boolean;
  isAdmin: boolean;
  tokenMode: 'service_account' | 'caller_id_token' | 'none';
}

function parseBody(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') return JSON.parse(raw || '{}');
  if (typeof raw === 'object') return raw as Record<string, any>;
  return {};
}

function getQueryParam(
  query: Record<string, string | string[] | undefined> | undefined,
  key: string
): string {
  if (!query) return '';
  const val = query[key];
  if (Array.isArray(val)) return typeof val[0] === 'string' ? val[0].trim() : '';
  return typeof val === 'string' ? val.trim() : '';
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function generateActivationCode(): string {
  const groups: string[] = [];
  for (let g = 0; g < 4; g++) {
    let chunk = '';
    for (let i = 0; i < 4; i++) {
      chunk += ACTIVATION_CODE_ALPHABET[crypto.randomInt(0, ACTIVATION_CODE_ALPHABET.length)];
    }
    groups.push(chunk);
  }
  return `TAMI-${groups.join('-')}`;
}

export function normalizeActivationCode(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  if (CANONICAL_CODE_RE.test(cleaned)) {
    return cleaned;
  }
  const stripped = cleaned.replace(/-/g, '');
  const match = stripped.match(COMPACT_CODE_RE);
  if (match) {
    const body = match[1];
    return `TAMI-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}-${body.slice(12, 16)}`;
  }
  return cleaned;
}

export function maskActivationCode(canonicalCode: string): string {
  const normalized = normalizeActivationCode(canonicalCode);
  const parts = normalized.split('-');
  if (parts.length === 5) {
    return `${parts[0]}-****-****-****-${parts[4]}`;
  }
  return 'TAMI-****-****-****-****';
}

export function hashActivationCode(canonicalCode: string): string {
  return sha256Hex(normalizeActivationCode(canonicalCode));
}

export function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  if (
    typeof aHex !== 'string' ||
    typeof bHex !== 'string' ||
    aHex.length !== 64 ||
    bHex.length !== 64 ||
    !/^[0-9a-f]{64}$/i.test(aHex) ||
    !/^[0-9a-f]{64}$/i.test(bHex)
  ) {
    return false;
  }
  const bufA = Buffer.from(aHex.toLowerCase(), 'hex');
  const bufB = Buffer.from(bHex.toLowerCase(), 'hex');
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function parseVerificationSubmission(body: Record<string, any>): {
  verificationId: string;
  activationCode: string;
} {
  let verificationId =
    typeof body.verification_id === 'string'
      ? body.verification_id.trim()
      : typeof body.verificationId === 'string'
        ? body.verificationId.trim()
        : typeof body.activationId === 'string'
          ? body.activationId.trim()
          : '';

  let activationCode =
    typeof body.activation_code === 'string'
      ? body.activation_code.trim()
      : typeof body.activationCode === 'string'
        ? body.activationCode.trim()
        : '';

  const rawPayload =
    typeof body.qr_payload === 'string'
      ? body.qr_payload.trim()
      : typeof body.qrPayload === 'string'
        ? body.qrPayload.trim()
        : typeof body.qrToken === 'string'
          ? body.qrToken.trim()
          : '';

  const candidate = rawPayload || activationCode;
  if (candidate) {
    // 1. JSON payload
    if (candidate.startsWith('{') && candidate.endsWith('}')) {
      try {
        const parsed = JSON.parse(candidate) as Record<string, unknown>;
        if (!verificationId && typeof parsed.verification_id === 'string') {
          verificationId = parsed.verification_id.trim();
        } else if (!verificationId && typeof parsed.activationId === 'string') {
          verificationId = parsed.activationId.trim();
        } else if (!verificationId && typeof parsed.vid === 'string') {
          verificationId = parsed.vid.trim();
        }
        if (typeof parsed.activation_code === 'string') {
          activationCode = parsed.activation_code.trim();
        } else if (typeof parsed.activationCode === 'string') {
          activationCode = parsed.activationCode.trim();
        } else if (typeof parsed.code === 'string') {
          activationCode = parsed.code.trim();
        }
      } catch {
        // Not JSON; fall through
      }
    }

    // 2. Custom prefix TAMI-ACTIVATE:<vid>:<code>
    if (candidate.startsWith('TAMI-ACTIVATE:')) {
      const parts = candidate.split(':');
      if (parts.length >= 3) {
        if (!verificationId) verificationId = parts[1].trim();
        activationCode = parts[2].trim();
      }
    }

    // 3. URL / hash query string containing vid & code
    if (
      candidate.includes('vid=') ||
      candidate.includes('code=') ||
      candidate.startsWith('http://') ||
      candidate.startsWith('https://') ||
      candidate.startsWith('tami://')
    ) {
      const tryExtractParams = (qs: string) => {
        const params = new URLSearchParams(qs);
        const vidParam =
          params.get('vid') || params.get('verification_id') || params.get('activationId');
        const codeParam =
          params.get('code') || params.get('activation_code') || params.get('activationCode');
        if (!verificationId && vidParam) verificationId = vidParam.trim();
        if (codeParam) activationCode = codeParam.trim();
      };

      const hashQueryIdx = candidate.indexOf('#');
      if (hashQueryIdx >= 0) {
        const hashPart = candidate.slice(hashQueryIdx + 1);
        const qIdx = hashPart.indexOf('?');
        if (qIdx >= 0) {
          tryExtractParams(hashPart.slice(qIdx + 1));
        }
      }
      const queryIdx = candidate.indexOf('?');
      if (queryIdx >= 0) {
        const beforeHash =
          hashQueryIdx > queryIdx
            ? candidate.slice(queryIdx + 1, hashQueryIdx)
            : candidate.slice(queryIdx + 1);
        tryExtractParams(beforeHash);
      }
    }

    if (!activationCode && rawPayload) {
      activationCode = rawPayload;
    }
  }

  return {
    verificationId: SAFE_ID_RE.test(verificationId) ? verificationId : '',
    activationCode: activationCode ? normalizeActivationCode(activationCode) : '',
  };
}

function buildQrVerificationPayload(
  headers: Record<string, string | string[] | undefined>,
  verificationId: string,
  activationCode: string
): string {
  const safeHostRe = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/;
  const forwardedHost = getRequestHeader(headers, 'x-forwarded-host').split(',')[0].trim();
  const hostHeader = getRequestHeader(headers, 'host').split(',')[0].trim();
  const originHeader = getRequestHeader(headers, 'origin').trim();

  let baseOrigin = '';
  if (originHeader) {
    try {
      const parsed = new URL(originHeader);
      if (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        safeHostRe.test(parsed.host)
      ) {
        baseOrigin = `${parsed.protocol}//${parsed.host}`;
      }
    } catch {
      // ignore invalid origin
    }
  }

  if (!baseOrigin) {
    const candidateHost = forwardedHost || hostHeader;
    if (candidateHost && safeHostRe.test(candidateHost)) {
      const forwardedProto = getRequestHeader(headers, 'x-forwarded-proto')
        .split(',')[0]
        .trim()
        .toLowerCase();
      const isLocal =
        candidateHost.startsWith('localhost') || candidateHost.startsWith('127.0.0.1');
      const proto =
        forwardedProto === 'http' || forwardedProto === 'https'
          ? forwardedProto
          : isLocal
            ? 'http'
            : 'https';
      baseOrigin = `${proto}://${candidateHost}`;
    }
  }

  const query = `tamiVerify=1&vid=${encodeURIComponent(verificationId)}&code=${encodeURIComponent(
    activationCode
  )}`;
  if (baseOrigin) {
    return `${baseOrigin}/#/settings?${query}`;
  }
  return `tami://verify?vid=${encodeURIComponent(verificationId)}&code=${encodeURIComponent(
    activationCode
  )}`;
}

function sanitizeEvidenceFiles(input: unknown, uid: string) {
  if (!Array.isArray(input)) return [];
  return input
    .filter((f): f is Record<string, any> => {
      if (!f || typeof f !== 'object') return false;
      if (typeof f.url !== 'string' || !/^https?:\/\//i.test(f.url)) return false;
      if (typeof f.storagePath !== 'string') return false;
      if (f.storagePath.startsWith(`verification_docs/${uid}/`)) return true;
      if (f.storagePath.startsWith('cloudinary:')) {
        const publicId = f.storagePath.slice('cloudinary:'.length).trim();
        return isOwnedCloudinaryPublicId(publicId, uid);
      }
      return false;
    })
    .slice(0, 6)
    .map((f) => ({
      name: String(f.name || 'document').slice(0, 160),
      mimeType: String(f.mimeType || 'application/octet-stream').slice(0, 120),
      size: Number(f.size || 0),
      storagePath: String(f.storagePath),
      url: String(f.url),
      ...(typeof f.assetId === 'string' && !f.assetId.includes('/')
        ? { assetId: f.assetId.slice(0, 120) }
        : {}),
      ...(typeof f.publicId === 'string' && !f.publicId.includes('..')
        ? { publicId: f.publicId.slice(0, 320) }
        : {}),
    }));
}

function computeActivationStatus(
  raw: Record<string, any>,
  nowMs: number
): ActivationLifecycleStatus {
  const rawStatus = String(raw.status || 'pending_activation');
  const explicitActivationStatus = String(raw.activationStatus || '');
  const expiresAtMs = Number(raw.expiresAtMs || 0);

  if (rawStatus === 'revoked' || explicitActivationStatus === 'REVOKED' || Boolean(raw.revoked_at)) {
    return 'REVOKED';
  }
  if (
    rawStatus === 'expired' ||
    explicitActivationStatus === 'EXPIRED' ||
    (rawStatus === 'pending_activation' && expiresAtMs > 0 && nowMs > expiresAtMs)
  ) {
    return 'EXPIRED';
  }
  if (rawStatus === 'rejected' || explicitActivationStatus === 'FAILED') {
    return 'FAILED';
  }
  if (
    rawStatus === 'pending_approval' ||
    rawStatus === 'pending' ||
    rawStatus === 'approved' ||
    explicitActivationStatus === 'ACTIVE' ||
    Boolean(raw.activated_at)
  ) {
    return 'ACTIVE';
  }
  return 'PENDING';
}

function formatPublicRequestRecord(id: string, raw: Record<string, any>, nowMs: number) {
  const expiresAtMs = Number(raw.expiresAtMs || 0);
  const rawStatus = String(raw.status || 'pending_activation');
  const isExpired =
    rawStatus === 'pending_activation' && expiresAtMs > 0 && nowMs > expiresAtMs;
  const effectiveStatus = isExpired ? 'expired' : rawStatus;
  const activationStatus = computeActivationStatus(raw, nowMs);

  // Strip cryptographic hashes and any accidental secret fields before returning to client
  const {
    activation_code_hash,
    activation_code: _droppedCode1,
    activationCode: _droppedCode2,
    qrToken: _droppedQr1,
    qr_payload: _droppedQr2,
    qrPayload: _droppedQr3,
    ...rest
  } = raw;

  const verificationId = String(raw.verification_id || raw.activationId || id);
  const vType = raw.verification_type || raw.verificationType || raw.activationType || 'personal';
  const accountId =
    typeof raw.account_id === 'string' && raw.account_id.trim()
      ? raw.account_id.trim()
      : typeof raw.uid === 'string' && raw.uid.trim()
        ? raw.uid.trim()
        : null;

  return {
    id,
    ...rest,
    activationId: verificationId,
    verification_id: verificationId,
    account_id: accountId,
    uid: accountId,
    verification_type: vType,
    verificationType: vType,
    activationType: vType,
    status: effectiveStatus,
    rawStatus,
    activationStatus,
    activationCodeMasked:
      typeof raw.activationCodeMasked === 'string' ? raw.activationCodeMasked : null,
    createdAt: raw.createdAt || raw.created_at || null,
    expiresAt: raw.expiresAt || raw.expires_at || null,
    activatedAt: raw.activatedAt ?? raw.activated_at ?? null,
    createdBy: raw.createdBy || null,
    createdByEmail: raw.createdByEmail || null,
    activatedBy: raw.activatedBy ?? null,
    activatedByEmail: raw.activatedByEmail ?? null,
    failedAttempts: Number(raw.failedAttempts || 0),
    lastFailureReason: raw.lastFailureReason || null,
    lastFailedAtMs: raw.lastFailedAtMs || null,
    isExpired,
    hasActivationCodeHash:
      typeof activation_code_hash === 'string' && activation_code_hash.length === 64,
    activationCodeHashPreview:
      typeof activation_code_hash === 'string' && activation_code_hash.length >= 12
        ? `${activation_code_hash.slice(0, 12)}...`
        : null,
  };
}

function isFirestoreConflictError(err: unknown): boolean {
  if (err instanceof FirestoreRestError) {
    return (
      err.httpStatus === 409 ||
      err.httpStatus === 412 ||
      err.dbStatus === 'ALREADY_EXISTS' ||
      err.dbStatus === 'ABORTED' ||
      err.dbStatus === 'FAILED_PRECONDITION'
    );
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  return (
    msg.includes('ALREADY_EXISTS') ||
    msg.includes('FAILED_PRECONDITION') ||
    msg.includes('ABORTED') ||
    msg.includes('409')
  );
}

function isFirestorePermissionError(err: unknown): boolean {
  if (err instanceof FirestoreRestError) {
    return err.httpStatus === 403 || err.dbStatus === 'PERMISSION_DENIED';
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  return msg.includes('403') || msg.includes('PERMISSION_DENIED');
}

function buildDetailedErrorResponse(params: {
  statusCode: number;
  requestId: string;
  error: string;
  message: string;
  endpoint: string;
  dbStatus?: string | null;
  dbMessage?: string | null;
  authState?: AuthDiagnosticState;
  hint?: string | null;
}) {
  return createJsonResponse(params.statusCode, {
    ok: false,
    registered: false,
    requestId: params.requestId,
    httpStatus: params.statusCode,
    error: params.error,
    message: params.message,
    endpoint: params.endpoint,
    timestamp: new Date().toISOString(),
    dbStatus: params.dbStatus || null,
    dbMessage: params.dbMessage || null,
    ...(params.authState ? { authState: params.authState } : {}),
    ...(params.hint ? { hint: params.hint } : {}),
  });
}

function resolveEndpointName(req: VerificationRequestInput, resolvedAction?: string): string {
  if (req.endpoint && req.endpoint.trim()) return req.endpoint.trim();
  if (req.actionHint) return `/api/verification/${req.actionHint}`;
  if (resolvedAction) return `/api/verification/${resolvedAction}`;
  return '/api/verification';
}

/**
 * Unified Tami Verification Server Handler:
 * - POST  /api/verification/create   (Admin-only: CSPRNG code + atomic DB registration + QR)
 * - POST  /api/verification/register (Admin-only: register generated or explicit code + atomic DB write)
 * - POST  /api/verification/activate (Authenticated user: verify & consume 1-time code atomically)
 * - GET   /api/verification/status   (Status & admin code registry)
 * - POST  /api/verification/revoke   (Owner or Admin revocation)
 * - PATCH /api/verification          (Admin approval/rejection gate)
 */
export async function handleVerificationRequest(
  req: VerificationRequestInput
): Promise<ServerFunctionResponse> {
  const requestId = createRequestId();
  const method = (req.httpMethod || 'GET').toUpperCase();
  let endpoint = resolveEndpointName(req);
  let authState: AuthDiagnosticState = {
    uid: null,
    email: null,
    emailVerified: false,
    isAdmin: false,
    tokenMode: 'none',
  };

  try {
    if (method === 'OPTIONS') {
      return createJsonResponse(200, { ok: true, requestId, endpoint });
    }

    const { user, idToken } = await requireAuthenticatedCaller(req.headers);
    const dbToken = await resolveFirestoreBearerToken(idToken);
    const callerIsAdmin = isAdminCaller(user);
    const usingServiceAccount = Boolean(dbToken && dbToken !== idToken);

    authState = {
      uid: user.uid,
      email: user.email || null,
      emailVerified: user.emailVerified,
      isAdmin: callerIsAdmin,
      tokenMode: usingServiceAccount ? 'service_account' : dbToken ? 'caller_id_token' : 'none',
    };

    // -----------------------------------------------------------------------
    // 1. GET /api/verification/status | GET /api/verification
    // -----------------------------------------------------------------------
    if (method === 'GET' || (method === 'POST' && req.actionHint === 'status')) {
      endpoint = resolveEndpointName(req, 'status');
      const requestedVid =
        getQueryParam(req.query, 'verification_id') ||
        getQueryParam(req.query, 'activation_id') ||
        getQueryParam(req.query, 'activationId') ||
        getQueryParam(req.query, 'vid');
      const requestedAccountId = getQueryParam(req.query, 'account_id');
      const targetUid =
        requestedAccountId && callerIsAdmin && SAFE_ID_RE.test(requestedAccountId)
          ? requestedAccountId
          : user.uid;

      if (requestedAccountId && requestedAccountId !== user.uid && !callerIsAdmin) {
        return buildDetailedErrorResponse({
          statusCode: 403,
          requestId,
          error: 'FORBIDDEN_ACCOUNT_STATUS',
          message: 'Bạn chỉ có quyền xem trạng thái xác minh của tài khoản mình.',
          endpoint,
          authState,
        });
      }

      const nowMs = Date.now();
      let specificRequest: ReturnType<typeof formatPublicRequestRecord> | null = null;
      if (requestedVid) {
        if (!SAFE_ID_RE.test(requestedVid)) {
          return buildDetailedErrorResponse({
            statusCode: 400,
            requestId,
            error: 'INVALID_VERIFICATION_ID',
            message: 'verification_id / activationId không hợp lệ.',
            endpoint,
            authState,
          });
        }
        try {
          const snap = await firestoreGetDoc(
            `verification_requests/${encodeURIComponent(requestedVid)}`,
            dbToken
          );
          if (!snap.exists || !snap.data) {
            return buildDetailedErrorResponse({
              statusCode: 404,
              requestId,
              error: 'VERIFICATION_REQUEST_NOT_FOUND',
              message: 'Không tìm thấy yêu cầu xác minh trên cơ sở dữ liệu.',
              endpoint,
              dbStatus: 'NOT_FOUND',
              authState,
            });
          }
          const rawOwner = snap.data.account_id ?? snap.data.uid ?? null;
          const ownerId = typeof rawOwner === 'string' && rawOwner.trim() ? rawOwner.trim() : null;
          if (ownerId !== user.uid && !callerIsAdmin) {
            return buildDetailedErrorResponse({
              statusCode: 403,
              requestId,
              error: 'FORBIDDEN_VERIFICATION_RECORD',
              message: 'Yêu cầu xác minh này thuộc về tài khoản khác.',
              endpoint,
              authState,
            });
          }
          specificRequest = formatPublicRequestRecord(snap.id, snap.data, nowMs);
        } catch (err) {
          if (isFirestorePermissionError(err)) {
            const dbErr = err instanceof FirestoreRestError ? err : null;
            return buildDetailedErrorResponse({
              statusCode: 403,
              requestId,
              error: 'FORBIDDEN_VERIFICATION_RECORD',
              message: 'Không có quyền truy cập yêu cầu xác minh này.',
              endpoint,
              dbStatus: dbErr?.dbStatus || 'PERMISSION_DENIED',
              dbMessage: dbErr?.dbMessage || null,
              authState,
            });
          }
          throw err;
        }
      }

      const [userDoc, ownReqRows, adminQueueRows] = await Promise.all([
        firestoreGetDoc(`users/${encodeURIComponent(targetUid)}`, dbToken),
        firestoreRunQuery(
          {
            from: [{ collectionId: 'verification_requests' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'uid' },
                op: 'EQUAL',
                value: { stringValue: targetUid },
              },
            },
            limit: 25,
          },
          dbToken
        ).catch(() => []),
        callerIsAdmin
          ? firestoreRunQuery(
              {
                from: [{ collectionId: 'verification_requests' }],
                limit: 100,
              },
              dbToken
            ).catch(() => [])
          : Promise.resolve([]),
      ]);

      const requests = ownReqRows
        .map((r) => formatPublicRequestRecord(r.id, r.data, nowMs))
        .sort(
          (a: any, b: any) =>
            Number(b.updatedAtMs || b.createdAtMs || 0) -
            Number(a.updatedAtMs || a.createdAtMs || 0)
        );

      const adminQueue = callerIsAdmin
        ? adminQueueRows
            .map((r) => formatPublicRequestRecord(r.id, r.data, nowMs))
            .sort(
              (a: any, b: any) =>
                Number(b.updatedAtMs || b.createdAtMs || 0) -
                Number(a.updatedAtMs || a.createdAtMs || 0)
            )
        : [];

      const effectiveVerificationStatus = userDoc.data?.verificationStatus || 'unverified';

      return createJsonResponse(200, {
        ok: true,
        requestId,
        endpoint,
        isAdmin: callerIsAdmin,
        authState,
        account_id: targetUid,
        status: effectiveVerificationStatus,
        verificationStatus: effectiveVerificationStatus,
        verificationType: userDoc.data?.verificationType || null,
        verifiedAtMs: userDoc.data?.verifiedAtMs || null,
        businessLegalName: userDoc.data?.businessLegalName || null,
        verificationRequestId: userDoc.data?.verificationRequestId || null,
        ...(specificRequest ? { request: specificRequest } : {}),
        requests,
        adminQueue,
      });
    }

    let body: Record<string, any> = {};
    try {
      body = parseBody(req.body);
    } catch {
      return buildDetailedErrorResponse({
        statusCode: 400,
        requestId,
        error: 'INVALID_JSON',
        message: 'Dữ liệu JSON gửi lên máy chủ không hợp lệ.',
        endpoint,
        authState,
      });
    }

    const rawAction = String(body.action || '').trim().toLowerCase();
    const resolvedAction: VerificationActionHint =
      req.actionHint ||
      (rawAction === 'register'
        ? 'register'
        : rawAction === 'create_qr' || rawAction === 'create'
          ? 'create'
          : rawAction === 'redeem_qr' || rawAction === 'activate'
            ? 'activate'
            : rawAction === 'revoke'
              ? 'revoke'
              : rawAction === 'review' || rawAction === 'approve'
                ? 'approve'
                : method === 'PATCH'
                  ? 'approve'
                  : 'create');

    endpoint = resolveEndpointName(req, resolvedAction);

    // -----------------------------------------------------------------------
    // 2. POST /api/verification/create | POST /api/verification/register
    //    STRICT ADMIN-ONLY ISSUANCE + DUPLICATE CHECK + ATOMIC COMMIT
    // -----------------------------------------------------------------------
    if (method === 'POST' && (resolvedAction === 'create' || resolvedAction === 'register')) {
      if (!callerIsAdmin) {
        logServerEvent('verification_register_denied_non_admin', {
          requestId,
          endpoint,
          uid: user.uid,
          email: user.email || null,
          emailVerified: user.emailVerified,
        });
        return buildDetailedErrorResponse({
          statusCode: 403,
          requestId,
          error: 'FORBIDDEN_ADMIN_REQUIRED',
          message:
            'Chỉ tài khoản quản trị viên có thẩm quyền mới được phép tạo hoặc đăng ký mã kích hoạt trên máy chủ.',
          endpoint,
          authState,
          hint: 'Đăng nhập bằng tài khoản quản trị viên đã xác minh email (VD: tami.inc.os@gmail.com) để phát hành mã kích hoạt.',
        });
      }

      const requestedType =
        body.activationType ?? body.verification_type ?? body.verificationType;
      const verificationType = requestedType === 'business' ? 'business' : 'personal';

      const rawTargetAccountId =
        typeof body.account_id === 'string'
          ? body.account_id.trim()
          : typeof body.uid === 'string'
            ? body.uid.trim()
            : typeof body.targetAccountId === 'string'
              ? body.targetAccountId.trim()
              : '';

      if (rawTargetAccountId && !SAFE_ID_RE.test(rawTargetAccountId)) {
        return buildDetailedErrorResponse({
          statusCode: 400,
          requestId,
          error: 'INVALID_ACCOUNT_ID',
          message: 'account_id không hợp lệ.',
          endpoint,
          authState,
        });
      }
      const targetAccountId: string | null = rawTargetAccountId || null;

      const explicitActivationId =
        typeof body.activationId === 'string'
          ? body.activationId.trim()
          : typeof body.verification_id === 'string'
            ? body.verification_id.trim()
            : typeof body.verificationId === 'string'
              ? body.verificationId.trim()
              : '';

      if (explicitActivationId && !SAFE_ID_RE.test(explicitActivationId)) {
        return buildDetailedErrorResponse({
          statusCode: 400,
          requestId,
          error: 'INVALID_ACTIVATION_ID',
          message: 'activationId / verification_id chỉ được chứa chữ, số, "_" hoặc "-".',
          endpoint,
          authState,
        });
      }

      const rawCustomCode =
        typeof body.activationCode === 'string'
          ? body.activationCode.trim()
          : typeof body.activation_code === 'string'
            ? body.activation_code.trim()
            : '';

      let explicitCanonicalCode: string | null = null;
      if (rawCustomCode) {
        const normalized = normalizeActivationCode(rawCustomCode);
        if (!CANONICAL_CODE_RE.test(normalized)) {
          return buildDetailedErrorResponse({
            statusCode: 400,
            requestId,
            error: 'INVALID_ACTIVATION_CODE_FORMAT',
            message:
              'Mã kích hoạt cung cấp không đúng định dạng chuẩn (TAMI-XXXX-XXXX-XXXX-XXXX).',
            endpoint,
            authState,
          });
        }
        explicitCanonicalCode = normalized;
      }

      const rawTtlMinutes = Number(
        body.expires_in_minutes ?? body.ttlMinutes ?? body.expiresInMinutes ?? DEFAULT_TTL_MINUTES
      );
      const ttlMinutes = Number.isFinite(rawTtlMinutes)
        ? Math.min(MAX_ADMIN_TTL_MINUTES, Math.max(MIN_TTL_MINUTES, Math.round(rawTtlMinutes)))
        : DEFAULT_TTL_MINUTES;

      const nowMs = Date.now();
      const expiresAtMs = nowMs + ttlMinutes * 60 * 1000;
      const createdAtIso = new Date(nowMs).toISOString();
      const expiresAtIso = new Date(expiresAtMs).toISOString();

      let applicantName = 'Chờ người dùng kích hoạt';
      let applicantUsername = 'unassigned';
      let applicantEmail = '';

      if (targetAccountId) {
        const userSnap = await firestoreGetDoc(
          `users/${encodeURIComponent(targetAccountId)}`,
          dbToken
        ).catch(() => ({ exists: false, id: targetAccountId, data: null, updateTime: null }));

        applicantName = String(
          userSnap.data?.name || (targetAccountId === user.uid ? user.name : '') || 'Thành viên Tami Chat'
        ).slice(0, 100);
        applicantUsername = String(
          userSnap.data?.username || targetAccountId.slice(0, 12)
        ).slice(0, 60);
        applicantEmail = String(
          userSnap.data?.email || (targetAccountId === user.uid ? user.email : '') || ''
        ).slice(0, 160);
      }

      const maxAttempts = explicitCanonicalCode ? 1 : 3;
      let registeredId = '';
      let registeredCode = '';
      let registeredCodeHash = '';
      let registeredMasked = '';
      let commitSucceeded = false;

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const verificationId =
          explicitActivationId && attempt === 0
            ? explicitActivationId
            : `vreq_${nowMs}_${crypto.randomBytes(6).toString('hex')}`;
        const activationCode = explicitCanonicalCode || generateActivationCode();
        const activationCodeHash = hashActivationCode(activationCode);
        const maskedCode = maskActivationCode(activationCode);

        // Step A: Explicit duplicate check against hash index & existing verification_requests
        const [existingHashDoc, existingReqByHash] = await Promise.all([
          firestoreGetDoc(`activation_code_hashes/${activationCodeHash}`, dbToken),
          firestoreRunQuery(
            {
              from: [{ collectionId: 'verification_requests' }],
              where: {
                fieldFilter: {
                  field: { fieldPath: 'activation_code_hash' },
                  op: 'EQUAL',
                  value: { stringValue: activationCodeHash },
                },
              },
              limit: 1,
            },
            dbToken
          ).catch(() => []),
        ]);

        if (existingHashDoc.exists || existingReqByHash.length > 0) {
          if (explicitCanonicalCode || attempt === maxAttempts - 1) {
            logServerEvent('verification_register_duplicate_code_blocked', {
              requestId,
              endpoint,
              maskedCode,
              hashPrefix: activationCodeHash.slice(0, 12),
              createdBy: user.uid,
            });
            return buildDetailedErrorResponse({
              statusCode: 409,
              requestId,
              error: 'DUPLICATE_ACTIVATION_CODE',
              message:
                'Mã kích hoạt đã tồn tại trên cơ sở dữ liệu. Hệ thống không cho phép đăng ký trùng mã.',
              endpoint,
              dbStatus: 'ALREADY_EXISTS',
              dbMessage: `Hash ${activationCodeHash.slice(0, 12)}... đã được đăng ký trước đó.`,
              authState,
            });
          }
          continue;
        }

        const dbPayload: Record<string, unknown> = {
          verification_id: verificationId,
          activationId: verificationId,
          account_id: targetAccountId,
          uid: targetAccountId,
          activation_code_hash: activationCodeHash,
          activationCodeMasked: maskedCode,
          activationStatus: 'PENDING',
          activationType: verificationType,
          applicantName,
          applicantUsername,
          applicantEmail,
          verification_type: verificationType,
          verificationType,
          status: 'pending_activation',
          createdBy: user.uid,
          createdByEmail: user.email || '',
          activatedBy: null,
          activatedByEmail: null,
          created_at: createdAtIso,
          expires_at: expiresAtIso,
          activated_at: null,
          revoked_at: null,
          createdAt: createdAtIso,
          expiresAt: expiresAtIso,
          activatedAt: null,
          createdAtMs: nowMs,
          expiresAtMs,
          activatedAtMs: null,
          revokedAtMs: null,
          updatedAtMs: nowMs,
          reviewerUid: null,
          reviewerEmail: null,
          reviewedAtMs: null,
          rejectionReason: null,
          revokedByUid: null,
          revocationReason: null,
          proofHash: null,
          failedAttempts: 0,
          lastFailureReason: null,
          lastFailedAtMs: null,
          history: [
            {
              status: 'pending_activation',
              actorUid: user.uid,
              actorEmail: user.email || '',
              actorRole: 'admin_issuer',
              note: targetAccountId
                ? `Quản trị viên đã đăng ký mã kích hoạt cho tài khoản ${targetAccountId} (hạn ${ttlMinutes} phút).`
                : `Quản trị viên đã đăng ký mã kích hoạt mở trên máy chủ (hạn ${ttlMinutes} phút).`,
              atMs: nowMs,
            },
          ],
        };

        const hashIndexPayload: Record<string, unknown> = {
          activationId: verificationId,
          codeHash: activationCodeHash,
          account_id: targetAccountId,
          activationStatus: 'PENDING',
          activationType: verificationType,
          createdBy: user.uid,
          createdAtMs: nowMs,
          expiresAtMs,
          activatedBy: null,
          activatedAtMs: null,
          updatedAtMs: nowMs,
        };

        // Step B: Atomic Firestore commit with exists:false preconditions on BOTH documents
        try {
          const commitResults = await firestoreCommitWrites(
            [
              {
                docPath: `verification_requests/${verificationId}`,
                data: dbPayload,
                currentDocument: { exists: false },
              },
              {
                docPath: `activation_code_hashes/${activationCodeHash}`,
                data: hashIndexPayload,
                currentDocument: { exists: false },
              },
            ],
            dbToken
          );
          if (!Array.isArray(commitResults) || commitResults.length < 2) {
            throw new Error('FIRESTORE_COMMIT_EMPTY_RESPONSE');
          }
          registeredId = verificationId;
          registeredCode = activationCode;
          registeredCodeHash = activationCodeHash;
          registeredMasked = maskedCode;
          commitSucceeded = true;
          break;
        } catch (err) {
          if (isFirestoreConflictError(err)) {
            if (!explicitCanonicalCode && attempt < maxAttempts - 1) {
              continue;
            }
            const dbErr = err instanceof FirestoreRestError ? err : null;
            return buildDetailedErrorResponse({
              statusCode: 409,
              requestId,
              error: explicitActivationId
                ? 'ACTIVATION_ID_ALREADY_EXISTS'
                : 'DUPLICATE_ACTIVATION_CODE',
              message: explicitActivationId
                ? 'activationId / verification_id hoặc mã kích hoạt đã tồn tại trên cơ sở dữ liệu.'
                : 'Mã kích hoạt bị trùng trong lúc ghi đồng thời lên máy chủ. Vui lòng thử lại.',
              endpoint,
              dbStatus: dbErr?.dbStatus || 'ALREADY_EXISTS',
              dbMessage: dbErr?.dbMessage || null,
              authState,
            });
          }
          throw err;
        }
      }

      if (!commitSucceeded || !registeredId || !registeredCode) {
        return buildDetailedErrorResponse({
          statusCode: 500,
          requestId,
          error: 'ACTIVATION_REGISTRATION_NOT_CONFIRMED',
          message: 'Máy chủ chưa xác nhận việc ghi mã kích hoạt vào cơ sở dữ liệu.',
          endpoint,
          authState,
        });
      }

      const qrPayload = buildQrVerificationPayload(req.headers, registeredId, registeredCode);
      const [qrDataUrl, qrSvg] = await Promise.all([
        QRCode.toDataURL(qrPayload, {
          errorCorrectionLevel: 'M',
          margin: 2,
          width: 360,
          color: { dark: '#111318', light: '#FFFFFF' },
        }),
        QRCode.toString(qrPayload, {
          type: 'svg',
          errorCorrectionLevel: 'M',
          margin: 2,
          width: 360,
          color: { dark: '#111318', light: '#FFFFFF' },
        }),
      ]);

      logServerEvent('verification_activation_code_registered', {
        requestId,
        endpoint,
        activationId: registeredId,
        verification_id: registeredId,
        account_id: targetAccountId,
        activationType: verificationType,
        activationStatus: 'PENDING',
        maskedCode: registeredMasked,
        hashPrefix: registeredCodeHash.slice(0, 12),
        createdBy: user.uid,
        expires_at: expiresAtIso,
      });

      return createJsonResponse(201, {
        requestId,
        ok: true,
        registered: true,
        endpoint,
        activationId: registeredId,
        verification_id: registeredId,
        account_id: targetAccountId,
        activationType: verificationType,
        verification_type: verificationType,
        verificationType,
        status: 'pending_activation',
        activationStatus: 'PENDING',
        activationCode: registeredCode,
        activation_code: registeredCode,
        activationCodeMasked: registeredMasked,
        qr_payload: qrPayload,
        qrToken: qrPayload,
        qrDataUrl,
        qrSvg,
        createdAt: createdAtIso,
        expiresAt: expiresAtIso,
        activatedAt: null,
        created_at: createdAtIso,
        expires_at: expiresAtIso,
        activated_at: null,
        createdBy: user.uid,
        createdByEmail: user.email || '',
        activatedBy: null,
        createdAtMs: nowMs,
        expiresAtMs,
        ttlMinutes,
        message: 'Đã đăng ký mã kích hoạt và lưu xác nhận thành công trên cơ sở dữ liệu Tami.',
      });
    }

    // -----------------------------------------------------------------------
    // 3. POST /api/verification/activate -> Atomic server validation & activation
    // -----------------------------------------------------------------------
    if (method === 'POST' && resolvedAction === 'activate') {
      const { verificationId: parsedVid, activationCode } = parseVerificationSubmission(body);

      if (!activationCode) {
        return buildDetailedErrorResponse({
          statusCode: 400,
          requestId,
          error: 'MISSING_ACTIVATION_CODE',
          message: 'Vui lòng cung cấp mã kích hoạt hoặc quét mã QR xác minh Tami.',
          endpoint,
          authState,
        });
      }

      if (!CANONICAL_CODE_RE.test(activationCode)) {
        return buildDetailedErrorResponse({
          statusCode: 400,
          requestId,
          error: 'INVALID_ACTIVATION_CODE_FORMAT',
          message:
            'Định dạng mã kích hoạt không hợp lệ (ví dụ chuẩn: TAMI-XXXX-XXXX-XXXX-XXXX).',
          endpoint,
          authState,
        });
      }

      const computedHash = hashActivationCode(activationCode);
      const isSystemUniqueCode = timingSafeHexEqual(computedHash, SYSTEM_UNIQUE_ACTIVATION_CODE_HASH);
      const maskedSubmitted = maskActivationCode(activationCode);
      let reqDoc: { id: string; data: Record<string, any>; updateTime: string | null } | null =
        null;
      let hashDoc: { id: string; data: Record<string, any>; updateTime: string | null } | null =
        null;

      if (parsedVid) {
        try {
          const [snap, hSnap] = await Promise.all([
            firestoreGetDoc(`verification_requests/${encodeURIComponent(parsedVid)}`, dbToken),
            firestoreGetDoc(`activation_code_hashes/${computedHash}`, dbToken).catch(() => ({
              exists: false,
              id: computedHash,
              data: null,
              updateTime: null,
            })),
          ]);
          if (hSnap.exists && hSnap.data) {
            hashDoc = { id: hSnap.id, data: hSnap.data, updateTime: hSnap.updateTime };
          }
          if (!snap.exists || !snap.data) {
            if (!isSystemUniqueCode || parsedVid !== SYSTEM_UNIQUE_VERIFICATION_ID) {
              return buildDetailedErrorResponse({
                statusCode: 404,
                requestId,
                error: 'ACTIVATION_CODE_NOT_FOUND',
                message: 'Không tìm thấy yêu cầu kích hoạt tương ứng trên cơ sở dữ liệu.',
                endpoint,
                dbStatus: 'NOT_FOUND',
                authState,
              });
            }
          } else {
            reqDoc = { id: snap.id, data: snap.data, updateTime: snap.updateTime };
          }
        } catch (err) {
          if (isFirestorePermissionError(err)) {
            const dbErr = err instanceof FirestoreRestError ? err : null;
            return buildDetailedErrorResponse({
              statusCode: 403,
              requestId,
              error: 'ACCOUNT_MISMATCH',
              message: 'Mã kích hoạt này được đăng ký cho một tài khoản khác.',
              endpoint,
              dbStatus: dbErr?.dbStatus || 'PERMISSION_DENIED',
              dbMessage: dbErr?.dbMessage || null,
              authState,
            });
          }
          throw err;
        }
      } else {
        // Primary O(1) lookup via SHA-256 hash index (works for BOTH bound and unassigned codes)
        const hSnap = await firestoreGetDoc(
          `activation_code_hashes/${computedHash}`,
          dbToken
        ).catch(() => ({
          exists: false,
          id: computedHash,
          data: null as Record<string, any> | null,
          updateTime: null as string | null,
        }));

        if (hSnap.exists && hSnap.data && typeof hSnap.data.activationId === 'string') {
          hashDoc = { id: hSnap.id, data: hSnap.data, updateTime: hSnap.updateTime };
          const snap = await firestoreGetDoc(
            `verification_requests/${encodeURIComponent(hSnap.data.activationId)}`,
            dbToken
          );
          if (snap.exists && snap.data) {
            reqDoc = { id: snap.id, data: snap.data, updateTime: snap.updateTime };
          }
        }

        // Legacy fallback if record was created before activation_code_hashes index existed
        if (!reqDoc) {
          const ownRows = await firestoreRunQuery(
            {
              from: [{ collectionId: 'verification_requests' }],
              where: {
                fieldFilter: {
                  field: { fieldPath: 'uid' },
                  op: 'EQUAL',
                  value: { stringValue: user.uid },
                },
              },
              limit: 40,
            },
            dbToken
          );
          reqDoc =
            ownRows.find((r) =>
              timingSafeHexEqual(String(r.data.activation_code_hash || ''), computedHash)
            ) || null;
        }

        if (!reqDoc && callerIsAdmin) {
          const byHash = await firestoreRunQuery(
            {
              from: [{ collectionId: 'verification_requests' }],
              where: {
                fieldFilter: {
                  field: { fieldPath: 'activation_code_hash' },
                  op: 'EQUAL',
                  value: { stringValue: computedHash },
                },
              },
              limit: 1,
            },
            dbToken
          ).catch(() => []);
          if (byHash.length > 0) {
            reqDoc = byHash[0];
          }
        }

        if (!reqDoc && isSystemUniqueCode) {
          const originSnap = await firestoreGetDoc(
            `verification_requests/${encodeURIComponent(SYSTEM_UNIQUE_VERIFICATION_ID)}`,
            dbToken
          ).catch(() => ({ exists: false, id: SYSTEM_UNIQUE_VERIFICATION_ID, data: null, updateTime: null }));
          if (originSnap.exists && originSnap.data) {
            reqDoc = { id: originSnap.id, data: originSnap.data, updateTime: originSnap.updateTime };
          }
        }
      }

      // Guard if hash index exists in ACTIVE/terminal state even without reqDoc
      if (!reqDoc && hashDoc?.data) {
        const hStatus = String(hashDoc.data.activationStatus || '');
        if (hStatus === 'ACTIVE' || Boolean(hashDoc.data.activatedBy)) {
          return buildDetailedErrorResponse({
            statusCode: 409,
            requestId,
            error: 'CODE_ALREADY_USED',
            message: 'Mã kích hoạt này đã được sử dụng trước đó. Mỗi mã chỉ kích hoạt một lần.',
            endpoint,
            dbStatus: 'ALREADY_EXISTS',
            authState,
          });
        }
      }

      // Direct system insertion on first-time redemption of the pre-issued unique code
      if (!reqDoc && isSystemUniqueCode && (!parsedVid || parsedVid === SYSTEM_UNIQUE_VERIFICATION_ID)) {
        if (hashDoc) {
          return buildDetailedErrorResponse({
            statusCode: 409,
            requestId,
            error: 'CODE_ALREADY_USED',
            message: 'Mã kích hoạt duy nhất này đã tồn tại hoặc đã được sử dụng.',
            endpoint,
            dbStatus: 'ALREADY_EXISTS',
            authState,
          });
        }

        const requestedBusiness =
          body.verification_type === 'business' ||
          body.verificationType === 'business' ||
          body.activationType === 'business' ||
          (typeof body.businessLegalName === 'string' && body.businessLegalName.trim().length > 0);
        const requestedType = requestedBusiness ? 'business' : 'personal';

        if (requestedType === 'business') {
          const bName =
            typeof body.businessLegalName === 'string' ? body.businessLegalName.trim() : '';
          const bReg =
            typeof body.registrationNumber === 'string' ? body.registrationNumber.trim() : '';
          if (!bName || !bReg) {
            return buildDetailedErrorResponse({
              statusCode: 400,
              requestId,
              error: 'BUSINESS_DETAILS_REQUIRED',
              message:
                'Xác minh Doanh nghiệp yêu cầu đầy đủ tên pháp nhân và mã số đăng ký kinh doanh / mã số thuế.',
              endpoint,
              authState,
            });
          }
        }

        const initNowMs = Date.now();
        const initExpiresAtMs = initNowMs + 365 * 24 * 60 * 60 * 1000;
        const initCreatedIso = new Date(initNowMs).toISOString();
        const initExpiresIso = new Date(initExpiresAtMs).toISOString();

        const initReqPayload: Record<string, unknown> = {
          verification_id: SYSTEM_UNIQUE_VERIFICATION_ID,
          activationId: SYSTEM_UNIQUE_VERIFICATION_ID,
          account_id: null,
          uid: null,
          activation_code_hash: SYSTEM_UNIQUE_ACTIVATION_CODE_HASH,
          activationCodeMasked: SYSTEM_UNIQUE_CODE_MASKED,
          activationStatus: 'PENDING',
          activationType: requestedType,
          applicantName: 'Thành viên Tami Chat',
          applicantUsername: 'unassigned',
          applicantEmail: '',
          verification_type: requestedType,
          verificationType: requestedType,
          status: 'pending_activation',
          createdBy: user.uid,
          createdByEmail: user.email || '',
          activatedBy: null,
          activatedByEmail: null,
          created_at: initCreatedIso,
          expires_at: initExpiresIso,
          activated_at: null,
          revoked_at: null,
          createdAt: initCreatedIso,
          expiresAt: initExpiresIso,
          activatedAt: null,
          createdAtMs: initNowMs,
          expiresAtMs: initExpiresAtMs,
          activatedAtMs: null,
          revokedAtMs: null,
          updatedAtMs: initNowMs,
          reviewerUid: null,
          reviewerEmail: null,
          reviewedAtMs: null,
          rejectionReason: null,
          revokedByUid: null,
          revocationReason: null,
          proofHash: null,
          failedAttempts: 0,
          lastFailureReason: null,
          lastFailedAtMs: null,
          history: [
            {
              status: 'pending_activation',
              actorUid: user.uid,
              actorEmail: user.email || '',
              actorRole: 'system_issuer',
              note: 'Khởi tạo mã xác thực hệ thống duy nhất Tami trên cơ sở dữ liệu.',
              atMs: initNowMs,
            },
          ],
        };

        const initHashPayload: Record<string, unknown> = {
          activationId: SYSTEM_UNIQUE_VERIFICATION_ID,
          codeHash: SYSTEM_UNIQUE_ACTIVATION_CODE_HASH,
          account_id: null,
          activationStatus: 'PENDING',
          activationType: requestedType,
          createdBy: user.uid,
          createdAtMs: initNowMs,
          expiresAtMs: initExpiresAtMs,
          activatedBy: null,
          activatedAtMs: null,
          updatedAtMs: initNowMs,
        };

        try {
          const initResults = await firestoreCommitWrites(
            [
              {
                docPath: `verification_requests/${SYSTEM_UNIQUE_VERIFICATION_ID}`,
                data: initReqPayload,
                currentDocument: { exists: false },
              },
              {
                docPath: `activation_code_hashes/${SYSTEM_UNIQUE_ACTIVATION_CODE_HASH}`,
                data: initHashPayload,
                currentDocument: { exists: false },
              },
            ],
            dbToken
          );
          reqDoc = {
            id: SYSTEM_UNIQUE_VERIFICATION_ID,
            data: initReqPayload,
            updateTime: initResults[0]?.updateTime || null,
          };
          hashDoc = {
            id: SYSTEM_UNIQUE_ACTIVATION_CODE_HASH,
            data: initHashPayload,
            updateTime: initResults[1]?.updateTime || null,
          };
        } catch (err) {
          if (isFirestoreConflictError(err)) {
            const dbErr = err instanceof FirestoreRestError ? err : null;
            return buildDetailedErrorResponse({
              statusCode: 409,
              requestId,
              error: 'CODE_ALREADY_USED',
              message:
                'Mã kích hoạt duy nhất này vừa được kích hoạt bởi một yêu cầu khác. Mỗi mã chỉ dùng một lần.',
              endpoint,
              dbStatus: dbErr?.dbStatus || 'ALREADY_EXISTS',
              dbMessage: dbErr?.dbMessage || null,
              authState,
            });
          }
          throw err;
        }
      }

      if (!reqDoc) {
        logServerEvent('verification_activate_not_found', {
          requestId,
          endpoint,
          uid: user.uid,
          maskedCode: maskedSubmitted,
          hashPrefix: computedHash.slice(0, 12),
        });
        return buildDetailedErrorResponse({
          statusCode: 404,
          requestId,
          error: 'ACTIVATION_CODE_NOT_FOUND',
          message:
            'Mã kích hoạt không tồn tại trên hệ thống hoặc không thuộc tài khoản đang đăng nhập.',
          endpoint,
          dbStatus: 'NOT_FOUND',
          authState,
        });
      }

      const reqData = reqDoc.data;
      const vid = String(reqData.verification_id || reqData.activationId || reqDoc.id);
      const rawBoundId = reqData.account_id ?? reqData.uid ?? null;
      const boundAccountId =
        typeof rawBoundId === 'string' && rawBoundId.trim() ? rawBoundId.trim() : null;

      if (boundAccountId !== null && boundAccountId !== user.uid) {
        return buildDetailedErrorResponse({
          statusCode: 403,
          requestId,
          error: 'ACCOUNT_MISMATCH',
          message: 'Mã kích hoạt này đã được gắn chặt với một tài khoản khác.',
          endpoint,
          authState,
        });
      }

      const nowMs = Date.now();
      const currentStatus = String(reqData.status || '');
      const currentActivationStatus = String(reqData.activationStatus || '');

      if (!timingSafeHexEqual(String(reqData.activation_code_hash || ''), computedHash)) {
        const nextFailedAttempts = Number(reqData.failedAttempts || 0) + 1;
        const lockAsFailed =
          currentStatus === 'pending_activation' && nextFailedAttempts >= MAX_FAILED_ATTEMPTS;
        const prevHistory = Array.isArray(reqData.history) ? reqData.history : [];
        const failurePatch: Record<string, unknown> = {
          failedAttempts: nextFailedAttempts,
          lastFailureReason: 'ACTIVATION_CODE_INVALID',
          lastFailedAtMs: nowMs,
          updatedAtMs: nowMs,
          ...(lockAsFailed
            ? {
                activationStatus: 'FAILED',
                status: 'rejected',
                rejectionReason: `Khóa mã kích hoạt do nhập sai ${nextFailedAttempts} lần.`,
                history: [
                  ...prevHistory,
                  {
                    status: 'rejected',
                    actorUid: user.uid,
                    actorEmail: user.email || '',
                    actorRole: 'verification_server',
                    note: `Khóa mã kích hoạt tự động sau ${nextFailedAttempts} lần xác thực thất bại.`,
                    atMs: nowMs,
                  },
                ],
              }
            : {}),
        };
        await firestoreSetDoc(
          `verification_requests/${encodeURIComponent(vid)}`,
          failurePatch,
          dbToken,
          Object.keys(failurePatch),
          reqDoc.updateTime ? { updateTime: reqDoc.updateTime } : undefined
        ).catch(() => {});

        logServerEvent('verification_activate_invalid_code_attempt', {
          requestId,
          endpoint,
          activationId: vid,
          uid: user.uid,
          failedAttempts: nextFailedAttempts,
          locked: lockAsFailed,
        });

        return buildDetailedErrorResponse({
          statusCode: 400,
          requestId,
          error: lockAsFailed ? 'CODE_LOCKED_FAILED' : 'ACTIVATION_CODE_INVALID',
          message: lockAsFailed
            ? 'Mã kích hoạt đã chuyển sang trạng thái FAILED do nhập sai quá số lần quy định.'
            : 'Mã kích hoạt không khớp với bản ghi đã đăng ký trên máy chủ.',
          endpoint,
          authState,
        });
      }

      if (
        currentStatus === 'revoked' ||
        currentActivationStatus === 'REVOKED' ||
        Boolean(reqData.revoked_at)
      ) {
        return buildDetailedErrorResponse({
          statusCode: 410,
          requestId,
          error: 'CODE_REVOKED',
          message: 'Mã kích hoạt này đã bị thu hồi và không còn hiệu lực.',
          endpoint,
          authState,
        });
      }

      if (currentActivationStatus === 'FAILED' || currentStatus === 'rejected') {
        return buildDetailedErrorResponse({
          statusCode: 409,
          requestId,
          error: 'CODE_LOCKED_FAILED',
          message: 'Mã kích hoạt này đã bị khóa hoặc từ chối (trạng thái FAILED).',
          endpoint,
          authState,
        });
      }

      if (
        Boolean(reqData.activated_at) ||
        Boolean(reqData.activatedBy) ||
        currentActivationStatus === 'ACTIVE' ||
        currentStatus === 'pending_approval' ||
        currentStatus === 'pending' ||
        currentStatus === 'approved'
      ) {
        return buildDetailedErrorResponse({
          statusCode: 409,
          requestId,
          error: 'CODE_ALREADY_USED',
          message: 'Mã kích hoạt này đã được sử dụng trước đó. Mỗi mã chỉ kích hoạt một lần.',
          endpoint,
          dbStatus: 'ALREADY_EXISTS',
          authState,
        });
      }

      const expiresAtMs = Number(
        reqData.expiresAtMs || Date.parse(String(reqData.expires_at || '')) || 0
      );
      if (
        currentStatus === 'expired' ||
        currentActivationStatus === 'EXPIRED' ||
        (expiresAtMs > 0 && nowMs > expiresAtMs)
      ) {
        if (currentStatus === 'pending_activation') {
          const prevHistory = Array.isArray(reqData.history) ? reqData.history : [];
          const expireWrites: FirestoreCommitWriteItem[] = [
            {
              docPath: `verification_requests/${vid}`,
              data: {
                status: 'expired',
                activationStatus: 'EXPIRED',
                updatedAtMs: nowMs,
                history: [
                  ...prevHistory,
                  {
                    status: 'expired',
                    actorUid: user.uid,
                    actorEmail: user.email || '',
                    actorRole: 'verification_server',
                    note: 'Từ chối kích hoạt do mã đã quá thời hạn hiệu lực.',
                    atMs: nowMs,
                  },
                ],
              },
              updateMaskPaths: ['status', 'activationStatus', 'updatedAtMs', 'history'],
              ...(reqDoc.updateTime ? { currentDocument: { updateTime: reqDoc.updateTime } } : {}),
            },
          ];
          if (hashDoc) {
            expireWrites.push({
              docPath: `activation_code_hashes/${computedHash}`,
              data: {
                activationStatus: 'EXPIRED',
                updatedAtMs: nowMs,
              },
              updateMaskPaths: ['activationStatus', 'updatedAtMs'],
              ...(hashDoc.updateTime ? { currentDocument: { updateTime: hashDoc.updateTime } } : {}),
            });
          }
          await firestoreCommitWrites(expireWrites, dbToken).catch(() => {});
        }
        return buildDetailedErrorResponse({
          statusCode: 410,
          requestId,
          error: 'CODE_EXPIRED',
          message: 'Mã kích hoạt đã hết hạn. Vui lòng yêu cầu quản trị viên cấp mã mới.',
          endpoint,
          authState,
        });
      }

      if (currentStatus !== 'pending_activation') {
        return buildDetailedErrorResponse({
          statusCode: 409,
          requestId,
          error: 'INVALID_REQUEST_STATE',
          message: `Trạng thái yêu cầu (${currentStatus}) không hợp lệ để kích hoạt.`,
          endpoint,
          authState,
        });
      }

      const vType =
        reqData.verification_type === 'business' ||
        reqData.verificationType === 'business' ||
        reqData.activationType === 'business'
          ? 'business'
          : 'personal';

      let businessLegalName = '';
      let registrationNumber = '';
      let evidenceFiles: ReturnType<typeof sanitizeEvidenceFiles> = [];

      if (vType === 'business') {
        businessLegalName =
          typeof body.businessLegalName === 'string'
            ? body.businessLegalName.trim().slice(0, 140)
            : '';
        registrationNumber =
          typeof body.registrationNumber === 'string'
            ? body.registrationNumber.trim().slice(0, 80)
            : '';
        evidenceFiles = sanitizeEvidenceFiles(body.evidenceFiles, user.uid);

        if (!businessLegalName || !registrationNumber) {
          return buildDetailedErrorResponse({
            statusCode: 400,
            requestId,
            error: 'BUSINESS_DETAILS_REQUIRED',
            message:
              'Xác minh Doanh nghiệp yêu cầu đầy đủ tên pháp nhân và mã số đăng ký kinh doanh / mã số thuế.',
            endpoint,
            authState,
          });
        }
      }

      const userSnap = await firestoreGetDoc(`users/${encodeURIComponent(user.uid)}`, dbToken).catch(
        () => ({ exists: false, id: user.uid, data: null, updateTime: null })
      );

      const activatorName = String(
        userSnap.data?.name || user.name || reqData.applicantName || 'Thành viên Tami Chat'
      ).slice(0, 100);
      const activatorUsername = String(
        userSnap.data?.username ||
          (reqData.applicantUsername && reqData.applicantUsername !== 'unassigned'
            ? reqData.applicantUsername
            : user.uid.slice(0, 12))
      ).slice(0, 60);
      const activatorEmail = String(userSnap.data?.email || user.email || '').slice(0, 160);

      const activatedAtIso = new Date(nowMs).toISOString();
      const prevHistory = Array.isArray(reqData.history) ? reqData.history : [];
      const nextHistory = [
        ...prevHistory,
        {
          status: 'pending_approval',
          actorUid: user.uid,
          actorEmail: user.email || '',
          actorRole: 'applicant',
          note:
            vType === 'business'
              ? 'Đã xác thực mã kích hoạt và nộp hồ sơ pháp nhân, chuyển sang chờ phê duyệt có thẩm quyền.'
              : 'Đã xác thực mã kích hoạt hợp lệ, chuyển sang chờ quản trị viên phê duyệt cấp huy hiệu.',
          atMs: nowMs,
        },
      ];

      const requestPatch: Record<string, unknown> = {
        account_id: user.uid,
        uid: user.uid,
        applicantName: activatorName,
        applicantUsername: activatorUsername,
        applicantEmail: activatorEmail,
        status: 'pending_approval',
        activationStatus: 'ACTIVE',
        activated_at: activatedAtIso,
        activatedAt: activatedAtIso,
        activatedAtMs: nowMs,
        activatedBy: user.uid,
        activatedByEmail: user.email || '',
        updatedAtMs: nowMs,
        history: nextHistory,
      };
      if (vType === 'business') {
        requestPatch.businessLegalName = businessLegalName;
        requestPatch.registrationNumber = registrationNumber;
        requestPatch.suffixDisclaimer =
          'Hậu tố pháp nhân (Inc., LLC, TNHH...) chỉ là thông tin tham khảo và không chứng minh tư cách xác minh.';
        requestPatch.evidenceFiles = evidenceFiles;
      }

      const commitWrites: FirestoreCommitWriteItem[] = [
        {
          docPath: `verification_requests/${vid}`,
          data: requestPatch,
          updateMaskPaths: Object.keys(requestPatch),
          ...(reqDoc.updateTime ? { currentDocument: { updateTime: reqDoc.updateTime } } : {}),
        },
      ];

      if (hashDoc) {
        const hashPatch = {
          account_id: user.uid,
          activationStatus: 'ACTIVE',
          activatedBy: user.uid,
          activatedAtMs: nowMs,
          updatedAtMs: nowMs,
        };
        commitWrites.push({
          docPath: `activation_code_hashes/${computedHash}`,
          data: hashPatch,
          updateMaskPaths: Object.keys(hashPatch),
          ...(hashDoc.updateTime ? { currentDocument: { updateTime: hashDoc.updateTime } } : {}),
        });
      }

      let activateResults: Array<{ updateTime: string | null }> = [];
      try {
        activateResults = await firestoreCommitWrites(commitWrites, dbToken);
      } catch (err) {
        if (isFirestoreConflictError(err)) {
          const dbErr = err instanceof FirestoreRestError ? err : null;
          return buildDetailedErrorResponse({
            statusCode: 409,
            requestId,
            error: 'CODE_ALREADY_USED',
            message:
              'Mã kích hoạt vừa được sử dụng bởi một yêu cầu đồng thời khác. Mỗi mã chỉ dùng một lần.',
            endpoint,
            dbStatus: dbErr?.dbStatus || 'ABORTED',
            dbMessage: dbErr?.dbMessage || null,
            authState,
          });
        }
        throw err;
      }

      // Immediate official badge activation for the pre-issued unique system code
      if (isSystemUniqueCode) {
        const approveNowMs = Math.max(nowMs + 1, Date.now());
        const verifiedIso = new Date(approveNowMs).toISOString();
        const proofHash = createVerificationProofHash({
          uid: user.uid,
          jti: vid,
          type: vType,
          timestampMs: approveNowMs,
        });
        const approvedHistory = [
          ...nextHistory,
          {
            status: 'approved',
            actorUid: user.uid,
            actorEmail: user.email || '',
            actorRole: 'system_auto_verifier',
            note: 'Kích hoạt mã xác thực duy nhất Tami thành công — chính thức cấp huy hiệu xác minh.',
            atMs: approveNowMs,
          },
        ];
        const approvePatch: Record<string, unknown> = {
          status: 'approved',
          activationStatus: 'ACTIVE',
          reviewerUid: user.uid,
          reviewerEmail: user.email || '',
          reviewedAtMs: approveNowMs,
          rejectionReason: null,
          proofHash,
          history: approvedHistory,
          updatedAtMs: approveNowMs,
        };

        await firestoreCommitWrites(
          [
            {
              docPath: `verification_requests/${vid}`,
              data: approvePatch,
              updateMaskPaths: Object.keys(approvePatch),
              ...(activateResults[0]?.updateTime
                ? { currentDocument: { updateTime: activateResults[0].updateTime } }
                : {}),
            },
          ],
          dbToken
        );

        const userVerifiedPatch: Record<string, unknown> = {
          verificationStatus: 'verified',
          verificationType: vType,
          verifiedAtMs: approveNowMs,
          businessLegalName: vType === 'business' ? businessLegalName : null,
          verificationRequestId: vid,
          updatedAt: verifiedIso,
        };
        const userVerifiedMask = Object.keys(userVerifiedPatch);

        await Promise.all([
          userSnap.exists
            ? firestoreSetDoc(
                `users/${encodeURIComponent(user.uid)}`,
                userVerifiedPatch,
                dbToken,
                userVerifiedMask
              )
            : Promise.resolve(null),
          firestoreSetDoc(
            `public_profiles/${encodeURIComponent(user.uid)}`,
            userVerifiedPatch,
            dbToken,
            userVerifiedMask
          ).catch(() => null),
        ]);

        logServerEvent('verification_system_code_approved', {
          requestId,
          endpoint,
          activationId: vid,
          verification_id: vid,
          account_id: user.uid,
          activatedBy: user.uid,
          activationStatus: 'ACTIVE',
          verificationStatus: 'verified',
          verification_type: vType,
        });

        return createJsonResponse(200, {
          requestId,
          ok: true,
          endpoint,
          approved: true,
          activationId: vid,
          verification_id: vid,
          account_id: user.uid,
          activationType: vType,
          verification_type: vType,
          verificationType: vType,
          status: 'approved',
          activationStatus: 'ACTIVE',
          verificationStatus: 'verified',
          verifiedAtMs: approveNowMs,
          proofHash,
          activatedAt: activatedAtIso,
          activated_at: activatedAtIso,
          activatedAtMs: nowMs,
          activatedBy: user.uid,
          message:
            'Mã xác thực duy nhất Tami hợp lệ! Huy hiệu xác minh chính thức đã được kích hoạt trên tài khoản của bạn.',
        });
      }

      const userPendingPatch: Record<string, unknown> = {
        verificationStatus: 'pending',
        verificationType: vType,
        verificationRequestId: vid,
        ...(vType === 'business' ? { businessLegalName } : {}),
      };
      const userMask = Object.keys(userPendingPatch);

      await Promise.all([
        userSnap.exists
          ? firestoreSetDoc(`users/${encodeURIComponent(user.uid)}`, userPendingPatch, dbToken, userMask)
          : Promise.resolve(null),
        firestoreSetDoc(
          `public_profiles/${encodeURIComponent(user.uid)}`,
          userPendingPatch,
          dbToken,
          userMask
        ).catch(() => null),
      ]);

      logServerEvent('verification_code_activated_pending_approval', {
        requestId,
        endpoint,
        activationId: vid,
        verification_id: vid,
        account_id: user.uid,
        activatedBy: user.uid,
        activationStatus: 'ACTIVE',
        verification_type: vType,
      });

      return createJsonResponse(200, {
        requestId,
        ok: true,
        endpoint,
        approved: false,
        activationId: vid,
        verification_id: vid,
        account_id: user.uid,
        activationType: vType,
        verification_type: vType,
        verificationType: vType,
        status: 'pending_approval',
        activationStatus: 'ACTIVE',
        verificationStatus: 'pending',
        activatedAt: activatedAtIso,
        activated_at: activatedAtIso,
        activatedAtMs: nowMs,
        activatedBy: user.uid,
        message:
          'Mã kích hoạt hợp lệ và đã được ghi nhận trên máy chủ. Yêu cầu đang chờ quản trị viên có thẩm quyền phê duyệt trước khi cấp huy hiệu.',
      });
    }

    // -----------------------------------------------------------------------
    // 4. POST /api/verification/revoke -> Atomic revocation
    // -----------------------------------------------------------------------
    if (method === 'POST' && resolvedAction === 'revoke') {
      const targetVid = String(
        body.verification_id ||
          body.verificationId ||
          body.activationId ||
          body.targetRequestId ||
          ''
      ).trim();
      const reason =
        typeof body.reason === 'string'
          ? body.reason.trim().slice(0, 300)
          : typeof body.note === 'string'
            ? body.note.trim().slice(0, 300)
            : '';

      if (!targetVid || !SAFE_ID_RE.test(targetVid)) {
        return buildDetailedErrorResponse({
          statusCode: 400,
          requestId,
          error: 'INVALID_VERIFICATION_ID',
          message: 'Cần cung cấp verification_id / activationId hợp lệ để thu hồi.',
          endpoint,
          authState,
        });
      }

      let snap;
      try {
        snap = await firestoreGetDoc(
          `verification_requests/${encodeURIComponent(targetVid)}`,
          dbToken
        );
      } catch (err) {
        if (isFirestorePermissionError(err)) {
          const dbErr = err instanceof FirestoreRestError ? err : null;
          return buildDetailedErrorResponse({
            statusCode: 403,
            requestId,
            error: 'FORBIDDEN_REVOKE',
            message: 'Bạn không có quyền thu hồi yêu cầu xác minh này.',
            endpoint,
            dbStatus: dbErr?.dbStatus || 'PERMISSION_DENIED',
            dbMessage: dbErr?.dbMessage || null,
            authState,
          });
        }
        throw err;
      }

      if (!snap.exists || !snap.data) {
        return buildDetailedErrorResponse({
          statusCode: 404,
          requestId,
          error: 'VERIFICATION_REQUEST_NOT_FOUND',
          message: 'Không tìm thấy yêu cầu xác minh cần thu hồi.',
          endpoint,
          dbStatus: 'NOT_FOUND',
          authState,
        });
      }

      const reqData = snap.data;
      const rawTargetUid = reqData.account_id ?? reqData.uid ?? null;
      const targetUid =
        typeof rawTargetUid === 'string' && rawTargetUid.trim() ? rawTargetUid.trim() : null;

      if (targetUid !== user.uid && !callerIsAdmin) {
        return buildDetailedErrorResponse({
          statusCode: 403,
          requestId,
          error: 'FORBIDDEN_REVOKE',
          message: 'Bạn không có quyền thu hồi yêu cầu xác minh của tài khoản khác.',
          endpoint,
          authState,
        });
      }

      const currentStatus = String(reqData.status || '');
      if (currentStatus === 'revoked') {
        return buildDetailedErrorResponse({
          statusCode: 409,
          requestId,
          error: 'ALREADY_REVOKED',
          message: 'Mã / yêu cầu xác minh này đã bị thu hồi trước đó.',
          endpoint,
          authState,
        });
      }
      if (currentStatus === 'rejected') {
        return buildDetailedErrorResponse({
          statusCode: 409,
          requestId,
          error: 'ALREADY_REJECTED',
          message: 'Yêu cầu xác minh này đã bị từ chối trước đó.',
          endpoint,
          authState,
        });
      }
      if (currentStatus === 'approved' && !callerIsAdmin) {
        return buildDetailedErrorResponse({
          statusCode: 403,
          requestId,
          error: 'ADMIN_REQUIRED_TO_REVOKE_APPROVED',
          message: 'Chỉ quản trị viên mới có quyền thu hồi huy hiệu đã được phê duyệt.',
          endpoint,
          authState,
        });
      }

      const nowMs = Date.now();
      const revokedAtIso = new Date(nowMs).toISOString();
      const prevHistory = Array.isArray(reqData.history) ? reqData.history : [];
      const revokeReason =
        reason ||
        (callerIsAdmin && targetUid !== user.uid
          ? 'Quản trị viên đã thu hồi xác minh.'
          : 'Chủ tài khoản đã thu hồi mã kích hoạt.');

      const revokePatch: Record<string, unknown> = {
        status: 'revoked',
        activationStatus: 'REVOKED',
        revoked_at: revokedAtIso,
        revokedAtMs: nowMs,
        revokedByUid: user.uid,
        revocationReason: revokeReason,
        updatedAtMs: nowMs,
        history: [
          ...prevHistory,
          {
            status: 'revoked',
            actorUid: user.uid,
            actorEmail: user.email || '',
            actorRole: callerIsAdmin ? 'admin_reviewer' : 'applicant',
            note: revokeReason,
            atMs: nowMs,
          },
        ],
      };

      const revokeWrites: FirestoreCommitWriteItem[] = [
        {
          docPath: `verification_requests/${targetVid}`,
          data: revokePatch,
          updateMaskPaths: Object.keys(revokePatch),
          ...(snap.updateTime ? { currentDocument: { updateTime: snap.updateTime } } : {}),
        },
      ];

      const codeHash =
        typeof reqData.activation_code_hash === 'string' ? reqData.activation_code_hash : '';
      if (codeHash && /^[0-9a-f]{64}$/i.test(codeHash)) {
        const hashSnap = await firestoreGetDoc(
          `activation_code_hashes/${codeHash.toLowerCase()}`,
          dbToken
        ).catch(() => ({ exists: false, id: codeHash, data: null, updateTime: null }));
        if (hashSnap.exists) {
          revokeWrites.push({
            docPath: `activation_code_hashes/${codeHash.toLowerCase()}`,
            data: {
              activationStatus: 'REVOKED',
              updatedAtMs: nowMs,
            },
            updateMaskPaths: ['activationStatus', 'updatedAtMs'],
            ...(hashSnap.updateTime
              ? { currentDocument: { updateTime: hashSnap.updateTime } }
              : {}),
          });
        }
      }

      await firestoreCommitWrites(revokeWrites, dbToken);

      if (targetUid) {
        const userSnap = await firestoreGetDoc(
          `users/${encodeURIComponent(targetUid)}`,
          dbToken
        ).catch(() => ({ exists: false, id: targetUid, data: null, updateTime: null }));
        const linkedReqId = String(userSnap.data?.verificationRequestId || '');
        const userVerStatus = String(userSnap.data?.verificationStatus || 'unverified');

        if (
          (currentStatus === 'approved' && callerIsAdmin) ||
          (linkedReqId === targetVid && userVerStatus === 'pending')
        ) {
          const resetPatch =
            currentStatus === 'approved' && callerIsAdmin
              ? {
                  verificationStatus: 'unverified',
                  verifiedAtMs: null,
                  verificationRequestId: targetVid,
                }
              : {
                  verificationStatus: 'unverified',
                  verificationRequestId: targetVid,
                };
          const maskFields = Object.keys(resetPatch);
          await Promise.all([
            userSnap.exists
              ? firestoreSetDoc(
                  `users/${encodeURIComponent(targetUid)}`,
                  resetPatch,
                  dbToken,
                  maskFields
                )
              : Promise.resolve(null),
            firestoreSetDoc(
              `public_profiles/${encodeURIComponent(targetUid)}`,
              resetPatch,
              dbToken,
              maskFields
            ).catch(() => null),
          ]);
        }
      }

      logServerEvent('verification_revoked', {
        requestId,
        endpoint,
        activationId: targetVid,
        verification_id: targetVid,
        account_id: targetUid,
        revokedByUid: user.uid,
      });

      return createJsonResponse(200, {
        requestId,
        ok: true,
        endpoint,
        activationId: targetVid,
        verification_id: targetVid,
        account_id: targetUid,
        status: 'revoked',
        activationStatus: 'REVOKED',
        revoked_at: revokedAtIso,
        revokedAtMs: nowMs,
        message: 'Đã thu hồi mã / yêu cầu xác minh thành công.',
      });
    }

    // -----------------------------------------------------------------------
    // 5. PATCH /api/verification (or action: 'review' | 'approve')
    //    Authorized Admin Approval Gate before granting verified badge
    // -----------------------------------------------------------------------
    if (method === 'PATCH' || (method === 'POST' && resolvedAction === 'approve')) {
      if (!callerIsAdmin) {
        return buildDetailedErrorResponse({
          statusCode: 403,
          requestId,
          error: 'ADMIN_REVIEW_REQUIRED',
          message:
            'Chỉ quản trị viên được ủy quyền mới có thể phê duyệt hoặc từ chối cấp huy hiệu xác minh.',
          endpoint,
          authState,
        });
      }

      const targetRequestId = String(
        body.targetRequestId ||
          body.verification_id ||
          body.verificationId ||
          body.activationId ||
          ''
      ).trim();
      const decision =
        body.decision === 'approved' ? 'approved' : body.decision === 'rejected' ? 'rejected' : '';
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : '';

      if (!targetRequestId || !SAFE_ID_RE.test(targetRequestId) || !decision) {
        return buildDetailedErrorResponse({
          statusCode: 400,
          requestId,
          error: 'INVALID_REVIEW_PAYLOAD',
          message: 'Cần verification_id / targetRequestId và quyết định approved hoặc rejected.',
          endpoint,
          authState,
        });
      }

      if (decision === 'rejected' && !note) {
        return buildDetailedErrorResponse({
          statusCode: 400,
          requestId,
          error: 'REJECTION_REASON_REQUIRED',
          message: 'Vui lòng nhập lý do từ chối hồ sơ để lưu lịch sử kiểm duyệt.',
          endpoint,
          authState,
        });
      }

      const reqSnap = await firestoreGetDoc(
        `verification_requests/${encodeURIComponent(targetRequestId)}`,
        dbToken
      );
      if (!reqSnap.exists || !reqSnap.data) {
        return buildDetailedErrorResponse({
          statusCode: 404,
          requestId,
          error: 'VERIFICATION_REQUEST_NOT_FOUND',
          message: 'Không tìm thấy yêu cầu xác minh cần phê duyệt.',
          endpoint,
          dbStatus: 'NOT_FOUND',
          authState,
        });
      }

      const reqData = reqSnap.data;
      const targetUid = String(reqData.account_id || reqData.uid || '').trim();
      if (!targetUid) {
        return buildDetailedErrorResponse({
          statusCode: 400,
          requestId,
          error: 'INVALID_APPLICANT_UID',
          message: 'Yêu cầu chưa gắn tài khoản người dùng hợp lệ.',
          endpoint,
          authState,
        });
      }

      const currentStatus = String(reqData.status || '');
      const nowMs = Date.now();
      const expiresAtMs = Number(reqData.expiresAtMs || 0);

      if (currentStatus === 'revoked') {
        return buildDetailedErrorResponse({
          statusCode: 410,
          requestId,
          error: 'CODE_REVOKED',
          message: 'Yêu cầu này đã bị thu hồi và không thể phê duyệt.',
          endpoint,
          authState,
        });
      }
      if (currentStatus === 'pending_activation') {
        if (expiresAtMs > 0 && nowMs > expiresAtMs) {
          return buildDetailedErrorResponse({
            statusCode: 410,
            requestId,
            error: 'CODE_EXPIRED',
            message: 'Mã kích hoạt chưa được kích hoạt và đã hết hạn.',
            endpoint,
            authState,
          });
        }
        return buildDetailedErrorResponse({
          statusCode: 409,
          requestId,
          error: 'ACTIVATION_REQUIRED_BEFORE_APPROVAL',
          message: 'Tài khoản phải kích hoạt mã xác minh trên máy chủ trước khi được phê duyệt.',
          endpoint,
          authState,
        });
      }
      if (currentStatus === 'expired') {
        return buildDetailedErrorResponse({
          statusCode: 410,
          requestId,
          error: 'CODE_EXPIRED',
          message: 'Yêu cầu này đã hết hạn.',
          endpoint,
          authState,
        });
      }
      if (currentStatus !== 'pending_approval' && currentStatus !== 'pending') {
        return buildDetailedErrorResponse({
          statusCode: 409,
          requestId,
          error: 'ALREADY_REVIEWED',
          message: `Yêu cầu này đã ở trạng thái ${currentStatus}.`,
          endpoint,
          authState,
        });
      }

      const vType =
        reqData.verification_type === 'business' ||
        reqData.verificationType === 'business' ||
        reqData.activationType === 'business'
          ? 'business'
          : 'personal';

      const proofHash =
        decision === 'approved'
          ? createVerificationProofHash({
              uid: targetUid,
              jti: targetRequestId,
              type: vType,
              timestampMs: nowMs,
            })
          : null;

      const prevHistory = Array.isArray(reqData.history) ? reqData.history : [];
      const nextHistory = [
        ...prevHistory,
        {
          status: decision,
          actorUid: user.uid,
          actorEmail: user.email || '',
          actorRole: 'admin_reviewer',
          note:
            note ||
            (decision === 'approved'
              ? 'Kiểm duyệt viên có thẩm quyền đã phê duyệt và đồng bộ huy hiệu xác minh.'
              : 'Từ chối yêu cầu xác minh.'),
          atMs: nowMs,
        },
      ];

      const nextActivationStatus: ActivationLifecycleStatus =
        decision === 'approved' ? 'ACTIVE' : 'FAILED';

      const reviewPatch: Record<string, unknown> = {
        status: decision,
        activationStatus: nextActivationStatus,
        reviewerUid: user.uid,
        reviewerEmail: user.email || '',
        reviewedAtMs: nowMs,
        rejectionReason: decision === 'rejected' ? note : null,
        proofHash,
        history: nextHistory,
        updatedAtMs: nowMs,
      };

      const reviewWrites: FirestoreCommitWriteItem[] = [
        {
          docPath: `verification_requests/${targetRequestId}`,
          data: reviewPatch,
          updateMaskPaths: Object.keys(reviewPatch),
          ...(reqSnap.updateTime ? { currentDocument: { updateTime: reqSnap.updateTime } } : {}),
        },
      ];

      const codeHash =
        typeof reqData.activation_code_hash === 'string' ? reqData.activation_code_hash : '';
      if (codeHash && /^[0-9a-f]{64}$/i.test(codeHash)) {
        const hashSnap = await firestoreGetDoc(
          `activation_code_hashes/${codeHash.toLowerCase()}`,
          dbToken
        ).catch(() => ({ exists: false, id: codeHash, data: null, updateTime: null }));
        if (hashSnap.exists) {
          reviewWrites.push({
            docPath: `activation_code_hashes/${codeHash.toLowerCase()}`,
            data: {
              activationStatus: nextActivationStatus,
              updatedAtMs: nowMs,
            },
            updateMaskPaths: ['activationStatus', 'updatedAtMs'],
            ...(hashSnap.updateTime
              ? { currentDocument: { updateTime: hashSnap.updateTime } }
              : {}),
          });
        }
      }

      await firestoreCommitWrites(reviewWrites, dbToken);

      const userPatch =
        decision === 'approved'
          ? {
              verificationStatus: 'verified',
              verificationType: vType,
              verifiedAtMs: nowMs,
              businessLegalName: reqData.businessLegalName || null,
              verificationRequestId: targetRequestId,
            }
          : {
              verificationStatus: 'rejected',
              verifiedAtMs: null,
              verificationRequestId: targetRequestId,
            };

      const maskFields = Object.keys(userPatch);
      await Promise.all([
        firestoreSetDoc(`users/${encodeURIComponent(targetUid)}`, userPatch, dbToken, maskFields),
        firestoreSetDoc(
          `public_profiles/${encodeURIComponent(targetUid)}`,
          userPatch,
          dbToken,
          maskFields
        ).catch(() => null),
      ]);

      logServerEvent('verification_reviewed', {
        requestId,
        endpoint,
        activationId: targetRequestId,
        verification_id: targetRequestId,
        account_id: targetUid,
        decision,
        activationStatus: nextActivationStatus,
        reviewerUid: user.uid,
      });

      return createJsonResponse(200, {
        requestId,
        ok: true,
        endpoint,
        activationId: targetRequestId,
        verification_id: targetRequestId,
        account_id: targetUid,
        decision,
        status: decision,
        activationStatus: nextActivationStatus,
        verificationStatus: decision === 'approved' ? 'verified' : 'rejected',
        reviewedAtMs: nowMs,
        reviewerEmail: user.email,
      });
    }

    return buildDetailedErrorResponse({
      statusCode: 405,
      requestId,
      error: 'METHOD_NOT_ALLOWED',
      message: `Phương thức ${method} không được hỗ trợ tại ${endpoint}.`,
      endpoint,
      authState,
    });
  } catch (err: any) {
    if (err instanceof TokenAuthError) {
      return buildDetailedErrorResponse({
        statusCode: err.status,
        requestId,
        error: err.message,
        message: 'Vui lòng đăng nhập để sử dụng tính năng xác minh tài khoản.',
        endpoint,
        authState,
      });
    }

    if (err instanceof FirestoreRestError) {
      logServerError('verification_firestore_error', err, {
        requestId,
        method,
        endpoint,
        httpStatus: err.httpStatus,
        dbStatus: err.dbStatus,
        docPath: err.docPath,
        authState,
      });

      const mappedStatus =
        err.httpStatus === 403
          ? 403
          : err.httpStatus === 409 || err.httpStatus === 412
            ? 409
            : err.httpStatus === 404
              ? 404
              : err.httpStatus >= 400 && err.httpStatus < 500
                ? err.httpStatus
                : 502;

      return buildDetailedErrorResponse({
        statusCode: mappedStatus,
        requestId,
        error:
          mappedStatus === 403
            ? 'FIRESTORE_PERMISSION_DENIED'
            : mappedStatus === 409
              ? 'FIRESTORE_CONFLICT'
              : `FIRESTORE_${err.dbStatus}`,
        message:
          mappedStatus === 403
            ? 'Cơ sở dữ liệu từ chối quyền ghi/đọc (PERMISSION_DENIED) khi đăng ký hoặc cập nhật mã kích hoạt.'
            : `Lỗi cơ sở dữ liệu Firestore (${err.dbStatus}): ${err.dbMessage}`,
        endpoint,
        dbStatus: err.dbStatus,
        dbMessage: err.dbMessage,
        authState,
        hint:
          mappedStatus === 403
            ? 'Đảm bảo firestore.rules mới nhất đã được deploy lên Firebase project (firebase deploy --only firestore:rules) hoặc cấu hình biến môi trường FIREBASE_SERVICE_ACCOUNT_JSON cho máy chủ.'
            : null,
      });
    }

    logServerError('verification_handler_error', err, { requestId, method, endpoint, authState });
    return buildDetailedErrorResponse({
      statusCode: 500,
      requestId,
      error: 'VERIFICATION_SERVER_ERROR',
      message: err?.message || 'Lỗi máy chủ khi xử lý xác minh tài khoản.',
      endpoint,
      dbStatus: 'INTERNAL_ERROR',
      dbMessage: err?.message || null,
      authState,
    });
  }
}
