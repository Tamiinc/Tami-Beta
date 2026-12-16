import crypto from 'crypto';

export const FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID?.trim() ||
  process.env.VITE_FIREBASE_PROJECT_ID?.trim() ||
  'tami-chat';
const rawBucket =
  process.env.FIREBASE_STORAGE_BUCKET?.trim() ||
  process.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() ||
  `${FIREBASE_PROJECT_ID}.firebasestorage.app`;
export const FIREBASE_STORAGE_BUCKET =
  rawBucket.replace(/^gs:\/\//i, '').split('/')[0]?.trim() ||
  `${FIREBASE_PROJECT_ID}.firebasestorage.app`;

export function getCandidateServerBuckets(): string[] {
  return Array.from(
    new Set([
      FIREBASE_STORAGE_BUCKET,
      `${FIREBASE_PROJECT_ID}.firebasestorage.app`,
      `${FIREBASE_PROJECT_ID}.appspot.com`,
    ])
  );
}

export const INITIAL_ADMIN_EMAIL = 'quochiep756@gmail.com';
export const DEFAULT_ADMIN_EMAILS = ['quochiep756@gmail.com', 'tami.inc.os@gmail.com'];

const CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

export const FIRESTORE_DOCUMENTS_PREFIX = `projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
  FIREBASE_PROJECT_ID
)}/databases/(default)/documents`;

let cachedCerts: Record<string, string> = {};
let certsExpireAt = 0;

// Ephemeral fallback signing key in memory when VERIFICATION_SIGNING_SECRET is omitted in dev
const EPHEMERAL_SIGNING_SECRET = crypto.randomBytes(32);

let cachedServiceToken: { token: string; expiresAtMs: number } | null = null;

export interface VerifiedFirebaseUser {
  uid: string;
  name?: string;
  email?: string;
  emailVerified: boolean;
  authTime?: number;
  iat?: number;
}

export class TokenAuthError extends Error {
  status: number;
  constructor(code: string, status = 401) {
    super(code);
    this.name = 'TokenAuthError';
    this.status = status;
  }
}

export class FirestoreRestError extends Error {
  httpStatus: number;
  operation: string;
  docPath: string;
  dbStatus: string;
  dbMessage: string;
  timestamp: string;

  constructor(params: {
    httpStatus: number;
    operation: string;
    docPath: string;
    rawBody: string;
  }) {
    let dbStatus = `HTTP_${params.httpStatus}`;
    let dbMessage = params.rawBody.slice(0, 320);
    try {
      const parsed = JSON.parse(params.rawBody);
      if (parsed?.error?.status) dbStatus = String(parsed.error.status);
      if (parsed?.error?.message) dbMessage = String(parsed.error.message);
    } catch {
      // Keep rawBody fallback
    }
    super(`FIRESTORE_${params.operation.toUpperCase()}_FAILED_${params.httpStatus} (${dbStatus}): ${dbMessage}`);
    this.name = 'FirestoreRestError';
    this.httpStatus = params.httpStatus;
    this.operation = params.operation;
    this.docPath = params.docPath;
    this.dbStatus = dbStatus;
    this.dbMessage = dbMessage;
    this.timestamp = new Date().toISOString();
  }
}

export function getRequestHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string {
  const raw = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0] || '';
  return typeof raw === 'string' ? raw : '';
}

export function extractBearerToken(
  headers: Record<string, string | string[] | undefined>
): string | null {
  const authHeader = getRequestHeader(headers, 'authorization').trim();
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  return token || null;
}

export function createRequestId(): string {
  return crypto.randomUUID();
}

const REDACTED_KEYS = new Set([
  'authorization',
  'token',
  'idtoken',
  'accesstoken',
  'apikey',
  'secret',
  'password',
  'privatekey',
  'private_key',
  'base64',
  'imagebase64',
  'encryptedpayload',
  'credential',
  'activation_code',
  'activationcode',
  'qrtoken',
  'qr_payload',
  'qrpayload',
  'qrdataurl',
  'qrsvg',
  'otp',
  'otp_hash',
  'otpcode',
  'otpsalt',
  'otp_salt',
]);

export function sanitizeLogValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.startsWith('Bearer ')) return 'Bearer [REDACTED]';
    if (value.startsWith('data:') && value.length > 80) return `${value.slice(0, 48)}...[REDACTED]`;
    if (value.length > 320) return `${value.slice(0, 240)}...(${value.length} chars)`;
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 12).map((item) => sanitizeLogValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(k.toLowerCase())) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeLogValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export function logServerEvent(
  event: string,
  details: Record<string, unknown> = {}
): void {
  console.info(
    JSON.stringify({
      level: 'info',
      event,
      ts: new Date().toISOString(),
      ...(sanitizeLogValue(details) as Record<string, unknown>),
    })
  );
}

export function logServerError(
  event: string,
  err: unknown,
  details: Record<string, unknown> = {}
): void {
  const message = err instanceof Error ? err.message : String(err || 'UNKNOWN_ERROR');
  console.error(
    JSON.stringify({
      level: 'error',
      event,
      ts: new Date().toISOString(),
      error: sanitizeLogValue(message),
      ...(sanitizeLogValue(details) as Record<string, unknown>),
    })
  );
}

function decodeBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

export function encodeBase64Url(input: string | Buffer): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function getFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && now < certsExpireAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }

  const res = await fetch(CERTS_URL);
  if (!res.ok) {
    throw new TokenAuthError('AUTH_CERTS_FETCH_FAILED', 503);
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;

  cachedCerts = (await res.json()) as Record<string, string>;
  certsExpireAt = now + maxAgeMs;
  return cachedCerts;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new TokenAuthError('INVALID_TOKEN_FORMAT');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  let header: any;
  let payload: any;
  try {
    header = JSON.parse(decodeBase64Url(headerB64).toString('utf8'));
    payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf8'));
  } catch {
    throw new TokenAuthError('INVALID_TOKEN_ENCODING');
  }

  if (
    !header ||
    header.alg !== 'RS256' ||
    typeof header.kid !== 'string' ||
    !header.kid ||
    (header.typ !== undefined && header.typ !== 'JWT')
  ) {
    throw new TokenAuthError('UNSUPPORTED_TOKEN_HEADER');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload?.exp !== 'number' || payload.exp <= nowSec) {
    throw new TokenAuthError('TOKEN_EXPIRED');
  }
  if (typeof payload?.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new TokenAuthError('TOKEN_IAT_INVALID');
  }
  if (payload.exp - payload.iat > 86400) {
    throw new TokenAuthError('TOKEN_TTL_EXCESSIVE');
  }
  if (typeof payload?.auth_time === 'number' && payload.auth_time > nowSec + 300) {
    throw new TokenAuthError('TOKEN_AUTH_TIME_INVALID');
  }
  if (payload?.aud !== FIREBASE_PROJECT_ID) {
    throw new TokenAuthError('TOKEN_AUDIENCE_MISMATCH');
  }
  if (payload?.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new TokenAuthError('TOKEN_ISSUER_MISMATCH');
  }
  if (typeof payload?.sub !== 'string' || !payload.sub || payload.sub.length > 128) {
    throw new TokenAuthError('TOKEN_UID_INVALID');
  }

  let certs = await getFirebasePublicCerts(false);
  let cert = certs[header.kid];
  if (!cert) {
    certs = await getFirebasePublicCerts(true);
    cert = certs[header.kid];
  }
  if (!cert) {
    throw new TokenAuthError('TOKEN_CERT_NOT_FOUND');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const signature = decodeBase64Url(signatureB64);
  if (!verifier.verify(cert, signature)) {
    throw new TokenAuthError('TOKEN_SIGNATURE_INVALID');
  }

  return {
    uid: payload.sub,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    emailVerified: payload.email_verified === true,
    authTime: typeof payload.auth_time === 'number' ? payload.auth_time : undefined,
    iat: typeof payload.iat === 'number' ? payload.iat : undefined,
  };
}

export async function requireAuthenticatedCaller(
  headers: Record<string, string | string[] | undefined>
): Promise<{ user: VerifiedFirebaseUser; idToken: string }> {
  const idToken = extractBearerToken(headers);
  if (!idToken) {
    throw new TokenAuthError('MISSING_AUTH_TOKEN', 401);
  }
  const user = await verifyFirebaseIdToken(idToken);
  return { user, idToken };
}

export function isAdminCaller(user: VerifiedFirebaseUser): boolean {
  if (!user.email || !user.emailVerified) return false;
  const normalized = user.email.trim().toLowerCase();
  const configuredExtras = (process.env.TAMI_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return DEFAULT_ADMIN_EMAILS.includes(normalized) || configuredExtras.includes(normalized);
}

// HMAC Signing for proprietary Tami Verification QR Tokens
function getSigningKey(): Buffer {
  const configured = process.env.VERIFICATION_SIGNING_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured, 'utf8').digest();
  }
  return EPHEMERAL_SIGNING_SECRET;
}

export interface SignedQrClaims {
  v: 1;
  jti: string;
  uid: string;
  type: 'personal' | 'business';
  iat: number;
  exp: number;
}

export function signQrVerificationToken(claims: SignedQrClaims): string {
  const payloadStr = JSON.stringify(claims);
  const payloadB64 = encodeBase64Url(payloadStr);
  const sig = crypto.createHmac('sha256', getSigningKey()).update(payloadB64).digest();
  const sigB64 = encodeBase64Url(sig);
  return `TAMIQR1.${payloadB64}.${sigB64}`;
}

export function verifyQrVerificationToken(tokenString: string):
  | { ok: true; claims: SignedQrClaims }
  | { ok: false; code: 'INVALID_QR_FORMAT' | 'INVALID_QR_SIGNATURE' | 'QR_EXPIRED' } {
  const cleaned = tokenString.trim();
  const parts = cleaned.split('.');
  if (parts.length !== 3 || parts[0] !== 'TAMIQR1') {
    return { ok: false, code: 'INVALID_QR_FORMAT' };
  }

  const [, payloadB64, sigB64] = parts;
  const expectedSig = encodeBase64Url(
    crypto.createHmac('sha256', getSigningKey()).update(payloadB64).digest()
  );

  const bufProvided = Buffer.from(sigB64, 'utf8');
  const bufExpected = Buffer.from(expectedSig, 'utf8');
  if (bufProvided.length !== bufExpected.length || !crypto.timingSafeEqual(bufProvided, bufExpected)) {
    return { ok: false, code: 'INVALID_QR_SIGNATURE' };
  }

  try {
    const parsed = JSON.parse(decodeBase64Url(payloadB64).toString('utf8')) as Partial<SignedQrClaims>;
    if (
      parsed.v !== 1 ||
      typeof parsed.jti !== 'string' ||
      !parsed.jti ||
      typeof parsed.uid !== 'string' ||
      !parsed.uid ||
      (parsed.type !== 'personal' && parsed.type !== 'business') ||
      typeof parsed.exp !== 'number' ||
      typeof parsed.iat !== 'number'
    ) {
      return { ok: false, code: 'INVALID_QR_FORMAT' };
    }
    if (Date.now() > parsed.exp) {
      return { ok: false, code: 'QR_EXPIRED' };
    }
    return { ok: true, claims: parsed as SignedQrClaims };
  } catch {
    return { ok: false, code: 'INVALID_QR_FORMAT' };
  }
}

export function createVerificationProofHash(input: {
  uid: string;
  jti: string;
  type: 'personal' | 'business';
  timestampMs: number;
}): string {
  return encodeBase64Url(
    crypto
      .createHmac('sha256', getSigningKey())
      .update(`${input.uid}:${input.jti}:${input.type}:${input.timestampMs}`)
      .digest()
  );
}

// Optional Service Account OAuth2 token (used automatically when FIREBASE_SERVICE_ACCOUNT_JSON is provided)
export function getServiceAccountCredentials(): {
  project_id?: string;
  client_email: string;
  private_key: string;
} | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;

  let jsonStr = raw;
  if (!raw.startsWith('{')) {
    try {
      const decoded = Buffer.from(raw, 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) jsonStr = decoded;
    } catch {
      return null;
    }
  }

  let creds: { project_id?: string; client_email?: string; private_key?: string };
  try {
    creds = JSON.parse(jsonStr);
  } catch {
    return null;
  }

  if (!creds.client_email || !creds.private_key) return null;
  return {
    project_id: creds.project_id,
    client_email: creds.client_email,
    private_key: creds.private_key.replace(/\\n/g, '\n'),
  };
}

export async function getOptionalServiceAccountToken(): Promise<string | null> {
  const creds = getServiceAccountCredentials();
  if (!creds) return null;

  if (cachedServiceToken && Date.now() < cachedServiceToken.expiresAtMs - 60_000) {
    return cachedServiceToken.token;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const header = encodeBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = encodeBase64Url(
    JSON.stringify({
      iss: creds.client_email,
      scope:
        'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/devstorage.read_write https://www.googleapis.com/auth/identitytoolkit',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claimSet}`);
  signer.end();
  const sig = encodeBase64Url(signer.sign(creds.private_key));

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claimSet}.${sig}`,
    }).toString(),
  });

  if (!tokenRes.ok) return null;
  const json = (await tokenRes.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  if (!json.access_token) return null;

  cachedServiceToken = {
    token: json.access_token,
    expiresAtMs: Date.now() + (json.expires_in || 3500) * 1000,
  };
  return json.access_token;
}

export async function resolveFirestoreBearerToken(callerIdToken?: string): Promise<string | null> {
  const serviceToken = await getOptionalServiceAccountToken().catch(() => null);
  if (serviceToken) return serviceToken;
  return callerIdToken || null;
}

export async function revokeUserRefreshTokensServer(
  uid: string
): Promise<{ ok: boolean; reason?: string }> {
  const serviceToken = await getOptionalServiceAccountToken().catch(() => null);
  if (!serviceToken) return { ok: false, reason: 'SERVICE_ACCOUNT_NOT_CONFIGURED' };
  const validSince = Math.floor(Date.now() / 1000);
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
        FIREBASE_PROJECT_ID
      )}/accounts:update`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${serviceToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ localId: uid, validSince }),
      }
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { ok: false, reason: `HTTP_${res.status}:${txt.slice(0, 120)}` };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, reason: err?.message || 'IDENTITY_TOOLKIT_ERROR' };
  }
}

export async function deleteFirebaseAuthUserServer(
  uid: string
): Promise<{ ok: boolean; reason?: string }> {
  const serviceToken = await getOptionalServiceAccountToken().catch(() => null);
  if (!serviceToken) return { ok: false, reason: 'SERVICE_ACCOUNT_NOT_CONFIGURED' };
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
        FIREBASE_PROJECT_ID
      )}/accounts:delete`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${serviceToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ localId: uid }),
      }
    );
    if (res.status === 400) {
      const txt = await res.text().catch(() => '');
      if (txt.includes('USER_NOT_FOUND')) return { ok: true };
      return { ok: false, reason: `HTTP_400:${txt.slice(0, 120)}` };
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { ok: false, reason: `HTTP_${res.status}:${txt.slice(0, 120)}` };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, reason: err?.message || 'IDENTITY_TOOLKIT_ERROR' };
  }
}

export async function getAuthAccountLookupServer(
  uid: string
): Promise<{ email?: string; emailVerified: boolean; disabled: boolean } | null> {
  const serviceToken = await getOptionalServiceAccountToken().catch(() => null);
  if (!serviceToken) return null;
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
        FIREBASE_PROJECT_ID
      )}/accounts:lookup`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${serviceToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ localId: [uid] }),
      }
    );
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as { users?: Array<Record<string, any>> } | null;
    const u = json?.users?.[0];
    if (!u) return null;
    return {
      email: typeof u.email === 'string' ? u.email : undefined,
      emailVerified: u.emailVerified === true,
      disabled: u.disabled === true,
    };
  } catch {
    return null;
  }
}

export async function assertActiveAccountServer(
  uid: string,
  dbToken: string | null,
  caller?: VerifiedFirebaseUser
): Promise<{ accountStatus: string; userData: Record<string, any> | null }> {
  if (!uid || !dbToken) return { accountStatus: 'active', userData: null };
  let snap;
  try {
    snap = await firestoreGetDoc(`users/${encodeURIComponent(uid)}`, dbToken);
  } catch {
    return { accountStatus: 'active', userData: null };
  }
  if (!snap.exists || !snap.data) {
    return { accountStatus: 'active', userData: null };
  }
  const data = snap.data;
  const revokedAtMs =
    typeof data.sessionRevokedAtMs === 'number' ? data.sessionRevokedAtMs : null;
  if (
    revokedAtMs &&
    typeof caller?.authTime === 'number' &&
    caller.authTime * 1000 < revokedAtMs - 1000
  ) {
    throw new TokenAuthError('SESSION_REVOKED', 401);
  }
  const status = String(data.account_status || 'active');
  if (status !== 'active') {
    throw new TokenAuthError(`ACCOUNT_${status.toUpperCase()}`, 403);
  }
  return { accountStatus: status, userData: data };
}

// Firestore REST Value Encoding / Decoding Helpers
export function toFirestoreValue(val: unknown): Record<string, unknown> {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function fromFirestoreValue(val: any): unknown {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val) return null;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    const arr = Array.isArray(val.arrayValue?.values) ? val.arrayValue.values : [];
    return arr.map((item: any) => fromFirestoreValue(item));
  }
  if ('mapValue' in val) {
    const fields = val.mapValue?.fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return null;
}

export function fromFirestoreDocument(doc: any): { id: string; data: Record<string, any> } | null {
  if (!doc || typeof doc.name !== 'string') return null;
  const parts = doc.name.split('/');
  const id = parts[parts.length - 1] || '';
  const data: Record<string, any> = {};
  const fields = doc.fields || {};
  for (const [k, v] of Object.entries(fields)) {
    data[k] = fromFirestoreValue(v);
  }
  return { id, data };
}

export function encodeFirestoreFields(obj: Record<string, unknown>): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return fields;
}

export async function firestoreGetDoc(
  docPath: string,
  authToken?: string | null
): Promise<{ exists: boolean; id: string; data: Record<string, any> | null; updateTime: string | null }> {
  const res = await fetch(`${FIRESTORE_BASE}/${docPath}`, {
    headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
  });
  if (res.status === 404) {
    return { exists: false, id: docPath.split('/').pop() || '', data: null, updateTime: null };
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new FirestoreRestError({
      httpStatus: res.status,
      operation: 'get',
      docPath,
      rawBody: txt,
    });
  }
  const json = await res.json();
  const parsed = fromFirestoreDocument(json);
  return {
    exists: Boolean(parsed),
    id: parsed?.id || docPath.split('/').pop() || '',
    data: parsed?.data || null,
    updateTime: typeof json?.updateTime === 'string' ? json.updateTime : null,
  };
}

export async function firestoreSetDoc(
  docPath: string,
  data: Record<string, unknown>,
  authToken?: string | null,
  updateMaskPaths?: string[],
  precondition?: { exists?: boolean; updateTime?: string }
): Promise<{ id: string; data: Record<string, any>; updateTime: string | null }> {
  const params = new URLSearchParams();
  if (updateMaskPaths && updateMaskPaths.length > 0) {
    for (const fieldPath of updateMaskPaths) {
      params.append('updateMask.fieldPaths', fieldPath);
    }
  }
  if (precondition?.exists !== undefined) {
    params.set('currentDocument.exists', String(precondition.exists));
  }
  if (precondition?.updateTime) {
    params.set('currentDocument.updateTime', precondition.updateTime);
  }
  const qs = params.toString() ? `?${params.toString()}` : '';
  const res = await fetch(`${FIRESTORE_BASE}/${docPath}${qs}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    },
    body: JSON.stringify({ fields: encodeFirestoreFields(data) }),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new FirestoreRestError({
      httpStatus: res.status,
      operation: 'write',
      docPath,
      rawBody: txt,
    });
  }
  const json = await res.json();
  const parsed = fromFirestoreDocument(json);
  return {
    id: parsed?.id || docPath.split('/').pop() || '',
    data: parsed?.data || (data as Record<string, any>),
    updateTime: typeof json?.updateTime === 'string' ? json.updateTime : null,
  };
}

export async function firestoreCreateDoc(
  collectionPath: string,
  data: Record<string, unknown>,
  authToken?: string | null,
  documentId?: string
): Promise<{ id: string; data: Record<string, any>; updateTime: string | null }> {
  const qs = documentId ? `?documentId=${encodeURIComponent(documentId)}` : '';
  const res = await fetch(`${FIRESTORE_BASE}/${collectionPath}${qs}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    },
    body: JSON.stringify({ fields: encodeFirestoreFields(data) }),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new FirestoreRestError({
      httpStatus: res.status,
      operation: 'create',
      docPath: documentId ? `${collectionPath}/${documentId}` : collectionPath,
      rawBody: txt,
    });
  }
  const json = await res.json();
  const parsed = fromFirestoreDocument(json);
  return {
    id: parsed?.id || documentId || '',
    data: parsed?.data || (data as Record<string, any>),
    updateTime: typeof json?.updateTime === 'string' ? json.updateTime : null,
  };
}

export interface FirestoreCommitWriteItem {
  docPath: string;
  data: Record<string, unknown>;
  updateMaskPaths?: string[];
  currentDocument?: { exists?: boolean; updateTime?: string };
}

/**
 * Executes an atomic multi-document commit in Firestore REST API with preconditions
 * (`currentDocument.exists` / `currentDocument.updateTime`) to prevent duplicates and concurrent race conditions.
 */
export async function firestoreCommitWrites(
  writes: FirestoreCommitWriteItem[],
  authToken?: string | null
): Promise<Array<{ updateTime: string | null }>> {
  const formattedWrites = writes.map((w) => {
    const cleanPath = w.docPath.replace(/^\/+/, '');
    const entry: Record<string, unknown> = {
      update: {
        name: `${FIRESTORE_DOCUMENTS_PREFIX}/${cleanPath}`,
        fields: encodeFirestoreFields(w.data),
      },
    };
    if (w.updateMaskPaths && w.updateMaskPaths.length > 0) {
      entry.updateMask = { fieldPaths: w.updateMaskPaths };
    }
    if (w.currentDocument) {
      entry.currentDocument = w.currentDocument;
    }
    return entry;
  });

  const res = await fetch(`${FIRESTORE_BASE}:commit`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    },
    body: JSON.stringify({ writes: formattedWrites }),
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new FirestoreRestError({
      httpStatus: res.status,
      operation: 'commit',
      docPath: writes.map((w) => w.docPath).join(','),
      rawBody: txt,
    });
  }

  const json = (await res.json().catch(() => ({}))) as {
    writeResults?: Array<{ updateTime?: string }>;
  };
  return (json.writeResults || []).map((r) => ({
    updateTime: typeof r?.updateTime === 'string' ? r.updateTime : null,
  }));
}

export async function firestoreDeleteDoc(
  docPath: string,
  authToken?: string | null
): Promise<void> {
  const res = await fetch(`${FIRESTORE_BASE}/${docPath}`, {
    method: 'DELETE',
    headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
  });
  if (!res.ok && res.status !== 404) {
    const txt = await res.text().catch(() => '');
    throw new FirestoreRestError({
      httpStatus: res.status,
      operation: 'delete',
      docPath,
      rawBody: txt,
    });
  }
}

export async function firestoreRunQuery(
  structuredQuery: Record<string, unknown>,
  authToken?: string | null,
  parentPath = ''
): Promise<Array<{ id: string; data: Record<string, any>; updateTime: string | null }>> {
  const target = parentPath
    ? `${FIRESTORE_BASE}/${parentPath}:runQuery`
    : `${FIRESTORE_BASE}:runQuery`;
  const res = await fetch(target, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    },
    body: JSON.stringify({ structuredQuery }),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new FirestoreRestError({
      httpStatus: res.status,
      operation: 'query',
      docPath: parentPath || 'root',
      rawBody: txt,
    });
  }
  const rows = (await res.json()) as Array<{ document?: any }>;
  const out: Array<{ id: string; data: Record<string, any>; updateTime: string | null }> = [];
  for (const r of rows) {
    if (r.document) {
      const parsed = fromFirestoreDocument(r.document);
      if (parsed) {
        out.push({
          ...parsed,
          updateTime: typeof r.document.updateTime === 'string' ? r.document.updateTime : null,
        });
      }
    }
  }
  return out;
}

export async function deleteStorageObjectOptional(
  storagePath: string,
  bucketOverride?: string
): Promise<boolean> {
  if (!storagePath || storagePath.includes('..') || storagePath.startsWith('/')) return false;
  const serviceToken = await getOptionalServiceAccountToken().catch(() => null);
  if (!serviceToken) return false;
  const targetBucket = (bucketOverride || FIREBASE_STORAGE_BUCKET)
    .trim()
    .replace(/^gs:\/\//i, '')
    .split('/')[0];
  try {
    const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
      targetBucket
    )}/o/${encodeURIComponent(storagePath)}`;
    const res = await fetch(url, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${serviceToken}` },
    });
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}

export const NO_STORE_JSON_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  Pragma: 'no-cache',
};

export function createJsonResponse(
  statusCode: number,
  payload: Record<string, unknown>,
  extraHeaders: Record<string, string> = {}
) {
  return {
    statusCode,
    headers: {
      ...NO_STORE_JSON_HEADERS,
      ...extraHeaders,
    },
    body: JSON.stringify(payload),
  };
}
