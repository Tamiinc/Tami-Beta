import crypto from 'crypto';
import { encodeBase64Url } from './firebaseServer.js';

export const TOTP_PERIOD_SEC = 30;
export const TOTP_DIGITS = 6;
export const TOTP_ALGORITHM = 'SHA1';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const EPHEMERAL_2FA_KEY_SEED = crypto.randomBytes(32).toString('hex');

export interface RecoveryCodeRecord {
  id: string;
  hash: string;
  salt: string;
  usedAtMs: number | null;
}

export interface TwoFactorSessionClaims {
  v: 1;
  uid: string;
  deviceId: string;
  sessionId: string;
  authTimeSec: number;
  generation: number;
  iatMs: number;
  expMs: number;
}

function decodeBase64UrlToBuffer(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

function getMaster2faKey(purpose: string): Buffer {
  const seed =
    process.env.TWO_FACTOR_ENCRYPTION_SECRET?.trim() ||
    process.env.OTP_HMAC_SECRET?.trim() ||
    process.env.VERIFICATION_SIGNING_SECRET?.trim() ||
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() ||
    EPHEMERAL_2FA_KEY_SEED;
  return crypto.createHash('sha256').update(`${seed}:${purpose}`).digest();
}

export function encodeBase32(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(base32: string): Buffer {
  const cleaned = (base32 || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(byteLength = 20): { raw: Buffer; base32: string } {
  const raw = crypto.randomBytes(byteLength);
  return {
    raw,
    base32: encodeBase32(raw),
  };
}

export function maskTotpSecret(secretBase32: string): string {
  const clean = (secretBase32 || '').trim();
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

export function generateTotpAtCounter(
  secretBase32: string,
  counter: number,
  digits = TOTP_DIGITS
): string {
  const key = decodeBase32(secretBase32);
  const counterBuf = Buffer.alloc(8);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  counterBuf.writeUInt32BE(high, 0);
  counterBuf.writeUInt32BE(low, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const codeInt =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  const mod = 10 ** digits;
  return String(codeInt % mod).padStart(digits, '0');
}

export function generateTotp(
  secretBase32: string,
  nowMs = Date.now(),
  digits = TOTP_DIGITS,
  periodSec = TOTP_PERIOD_SEC
): string {
  const counter = Math.floor(nowMs / 1000 / periodSec);
  return generateTotpAtCounter(secretBase32, counter, digits);
}

export function verifyTotpCode(params: {
  secretBase32: string;
  code: string;
  nowMs?: number;
  lastUsedStep?: number | null;
  windowSteps?: number;
  digits?: number;
  periodSec?: number;
}): {
  valid: boolean;
  matchedStep?: number;
  reason?: 'INVALID_FORMAT' | 'REPLAY_DETECTED' | 'INVALID_CODE';
} {
  const digits = params.digits ?? TOTP_DIGITS;
  const periodSec = params.periodSec ?? TOTP_PERIOD_SEC;
  const windowSteps = params.windowSteps ?? 1;
  const nowMs = params.nowMs ?? Date.now();
  const cleanCode = (params.code || '').replace(/\s+/g, '').trim();

  if (!new RegExp(`^\\d{${digits}}$`).test(cleanCode)) {
    return { valid: false, reason: 'INVALID_FORMAT' };
  }

  const currentStep = Math.floor(nowMs / 1000 / periodSec);
  const providedBuf = Buffer.from(cleanCode, 'utf8');

  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const candidateStep = currentStep + delta;
    if (candidateStep < 0) continue;
    const expected = generateTotpAtCounter(params.secretBase32, candidateStep, digits);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      if (typeof params.lastUsedStep === 'number' && candidateStep <= params.lastUsedStep) {
        return {
          valid: false,
          matchedStep: candidateStep,
          reason: 'REPLAY_DETECTED',
        };
      }
      return {
        valid: true,
        matchedStep: candidateStep,
      };
    }
  }

  return { valid: false, reason: 'INVALID_CODE' };
}

export function encryptTotpSecret(plaintextSecret: string): string {
  const key = getMaster2faKey('tami-2fa-aes256gcm-v1');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintextSecret, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${encodeBase64Url(iv)}:${encodeBase64Url(authTag)}:${encodeBase64Url(encrypted)}`;
}

export function decryptTotpSecret(encryptedPayload: string): string {
  const parts = (encryptedPayload || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('INVALID_ENCRYPTED_TOTP_PAYLOAD');
  }
  const key = getMaster2faKey('tami-2fa-aes256gcm-v1');
  const iv = decodeBase64UrlToBuffer(parts[1]);
  const authTag = decodeBase64UrlToBuffer(parts[2]);
  const ciphertext = decodeBase64UrlToBuffer(parts[3]);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function buildOtpAuthUri(params: {
  issuer: string;
  accountLabel: string;
  secretBase32: string;
  digits?: number;
  period?: number;
  algorithm?: string;
}): string {
  const issuer = params.issuer || 'Tami Chat';
  const label = params.accountLabel || 'user@tami.chat';
  const digits = params.digits ?? TOTP_DIGITS;
  const period = params.period ?? TOTP_PERIOD_SEC;
  const algorithm = params.algorithm || TOTP_ALGORITHM;
  const pathLabel = encodeURIComponent(`${issuer}:${label}`);
  const qs = new URLSearchParams({
    secret: params.secretBase32,
    issuer,
    algorithm,
    digits: String(digits),
    period: String(period),
  });
  return `otpauth://totp/${pathLabel}?${qs.toString()}`;
}

function normalizeRecoveryCodeInput(code: string): string {
  return (code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function hashRecoveryCodeValue(uid: string, salt: string, normalizedCode: string): string {
  const key = getMaster2faKey('tami-2fa-recovery-hmac-v1');
  return crypto.createHmac('sha256', key).update(`${uid}:${salt}:${normalizedCode}`).digest('hex');
}

function randomRecoveryCode(): string {
  const bytes = crypto.randomBytes(12);
  let chars = '';
  for (let i = 0; i < 12; i++) {
    chars += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
  }
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function generateRecoveryCodesBatch(
  uid: string,
  count = 10
): { plaintextCodes: string[]; hashedRecords: RecoveryCodeRecord[] } {
  const seen = new Set<string>();
  const plaintextCodes: string[] = [];
  const hashedRecords: RecoveryCodeRecord[] = [];

  while (plaintextCodes.length < count) {
    const code = randomRecoveryCode();
    if (seen.has(code)) continue;
    seen.add(code);
    const normalized = normalizeRecoveryCodeInput(code);
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = hashRecoveryCodeValue(uid, salt, normalized);
    plaintextCodes.push(code);
    hashedRecords.push({
      id: crypto.randomUUID(),
      hash,
      salt,
      usedAtMs: null,
    });
  }

  return { plaintextCodes, hashedRecords };
}

export function verifyHashedRecoveryCode(params: {
  uid: string;
  inputCode: string;
  records: RecoveryCodeRecord[];
}): RecoveryCodeRecord | null {
  const normalized = normalizeRecoveryCodeInput(params.inputCode);
  if (normalized.length < 8) return null;

  for (const rec of params.records) {
    if (rec.usedAtMs !== null && rec.usedAtMs !== undefined) continue;
    const candidateHash = hashRecoveryCodeValue(params.uid, rec.salt, normalized);
    const bufA = Buffer.from(candidateHash, 'hex');
    const bufB = Buffer.from(rec.hash, 'hex');
    if (bufA.length > 0 && bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB)) {
      return rec;
    }
  }
  return null;
}

export function signTwoFactorSessionToken(claims: TwoFactorSessionClaims): string {
  const payloadB64 = encodeBase64Url(JSON.stringify(claims));
  const key = getMaster2faKey('tami-2fa-session-hmac-v1');
  const sig = encodeBase64Url(crypto.createHmac('sha256', key).update(payloadB64).digest());
  return `TAMI2FA1.${payloadB64}.${sig}`;
}

export function verifyTwoFactorSessionToken(
  token: string,
  nowMs = Date.now()
):
  | { ok: true; claims: TwoFactorSessionClaims }
  | { ok: false; reason: 'INVALID_FORMAT' | 'INVALID_SIGNATURE' | 'EXPIRED' } {
  const cleaned = (token || '').trim();
  const parts = cleaned.split('.');
  if (parts.length !== 3 || parts[0] !== 'TAMI2FA1') {
    return { ok: false, reason: 'INVALID_FORMAT' };
  }
  const [, payloadB64, sigB64] = parts;
  const key = getMaster2faKey('tami-2fa-session-hmac-v1');
  const expectedSig = encodeBase64Url(crypto.createHmac('sha256', key).update(payloadB64).digest());

  const bufA = Buffer.from(sigB64, 'utf8');
  const bufB = Buffer.from(expectedSig, 'utf8');
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return { ok: false, reason: 'INVALID_SIGNATURE' };
  }

  try {
    const parsed = JSON.parse(decodeBase64UrlToBuffer(payloadB64).toString('utf8')) as Partial<
      TwoFactorSessionClaims
    >;
    if (
      parsed.v !== 1 ||
      typeof parsed.uid !== 'string' ||
      !parsed.uid ||
      typeof parsed.deviceId !== 'string' ||
      !parsed.deviceId ||
      typeof parsed.sessionId !== 'string' ||
      !parsed.sessionId ||
      typeof parsed.generation !== 'number' ||
      typeof parsed.expMs !== 'number'
    ) {
      return { ok: false, reason: 'INVALID_FORMAT' };
    }
    if (nowMs > parsed.expMs) {
      return { ok: false, reason: 'EXPIRED' };
    }
    return { ok: true, claims: parsed as TwoFactorSessionClaims };
  } catch {
    return { ok: false, reason: 'INVALID_FORMAT' };
  }
}
