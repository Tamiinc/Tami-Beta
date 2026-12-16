import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '@/src/lib/firebase/config';

export interface ChatLockSecurityConfig {
  hasPin: boolean;
  pinHash?: string;
  pinSalt?: string;
  webAuthnEnabled: boolean;
  webAuthnCredentialId?: string;
  updatedAtMs?: number;
}

const PRIVATE_SETTINGS_SUBCOLLECTION = 'private_settings';
const SECURITY_DOC_ID = 'security';
const PBKDF2_ITERATIONS = 120000;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function deriveSaltedPinHash(
  pin: string,
  saltB64?: string
): Promise<{ pinHash: string; pinSalt: string }> {
  const cleanPin = pin.trim();
  const saltBytes = saltB64
    ? base64ToBytes(saltB64)
    : crypto.getRandomValues(new Uint8Array(16));

  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(cleanPin),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return {
    pinHash: bytesToBase64(new Uint8Array(derivedBits)),
    pinSalt: bytesToBase64(saltBytes),
  };
}

export async function verifySaltedPin(
  pin: string,
  config: ChatLockSecurityConfig | null
): Promise<boolean> {
  if (!config?.hasPin || !config.pinHash || !config.pinSalt) return false;
  const { pinHash } = await deriveSaltedPinHash(pin, config.pinSalt);
  return constantTimeEqual(pinHash, config.pinHash);
}

export async function loadUserChatSecurityConfig(
  uid: string
): Promise<ChatLockSecurityConfig | null> {
  if (!uid || uid.startsWith('user-')) return null;
  try {
    const snap = await getDoc(doc(db, 'users', uid, PRIVATE_SETTINGS_SUBCOLLECTION, SECURITY_DOC_ID));
    if (!snap.exists()) {
      return { hasPin: false, webAuthnEnabled: false };
    }
    const data = snap.data();
    return {
      hasPin: Boolean(data.pinHash && data.pinSalt),
      pinHash: data.pinHash || undefined,
      pinSalt: data.pinSalt || undefined,
      webAuthnEnabled: Boolean(data.webAuthnEnabled && data.webAuthnCredentialId),
      webAuthnCredentialId: data.webAuthnCredentialId || undefined,
      updatedAtMs: data.updatedAtMs || undefined,
    };
  } catch {
    return null;
  }
}

export async function saveUserChatLockPin(
  uid: string,
  pin: string,
  existing?: ChatLockSecurityConfig | null
): Promise<ChatLockSecurityConfig> {
  const { pinHash, pinSalt } = await deriveSaltedPinHash(pin);
  const now = Date.now();
  const next: ChatLockSecurityConfig = {
    hasPin: true,
    pinHash,
    pinSalt,
    webAuthnEnabled: Boolean(existing?.webAuthnEnabled && existing?.webAuthnCredentialId),
    webAuthnCredentialId: existing?.webAuthnCredentialId,
    updatedAtMs: now,
  };

  await setDoc(
    doc(db, 'users', uid, PRIVATE_SETTINGS_SUBCOLLECTION, SECURITY_DOC_ID),
    {
      pinHash,
      pinSalt,
      algorithm: 'PBKDF2-SHA256',
      webAuthnEnabled: next.webAuthnEnabled,
      webAuthnCredentialId: next.webAuthnCredentialId || null,
      updatedAtMs: now,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  return next;
}

export async function isPlatformBiometricSupported(): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    typeof window.PublicKeyCredential === 'undefined' ||
    !navigator.credentials
  ) {
    return false;
  }
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/**
 * Registers a real platform WebAuthn passkey/biometric credential bound to this device & user.
 */
export async function registerChatLockBiometric(
  uid: string,
  displayName: string,
  existing?: ChatLockSecurityConfig | null
): Promise<ChatLockSecurityConfig> {
  const supported = await isPlatformBiometricSupported();
  if (!supported) {
    throw new Error('Thiết bị hoặc trình duyệt chưa hỗ trợ xác thực sinh trắc học WebAuthn.');
  }

  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userIdBytes = new TextEncoder().encode(uid.slice(0, 64));

  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: {
        name: 'Tami Chat',
      },
      user: {
        id: userIdBytes,
        name: uid,
        displayName: displayName || 'Thành viên Tami Chat',
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred',
      },
      timeout: 60000,
    },
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error('Không nhận được phản hồi xác thực từ thiết bị.');
  }

  const credentialId = bytesToBase64(new Uint8Array(credential.rawId));
  const now = Date.now();
  await setDoc(
    doc(db, 'users', uid, PRIVATE_SETTINGS_SUBCOLLECTION, SECURITY_DOC_ID),
    {
      webAuthnEnabled: true,
      webAuthnCredentialId: credentialId,
      updatedAtMs: now,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  return {
    hasPin: Boolean(existing?.hasPin),
    pinHash: existing?.pinHash,
    pinSalt: existing?.pinSalt,
    webAuthnEnabled: true,
    webAuthnCredentialId: credentialId,
    updatedAtMs: now,
  };
}

/**
 * Prompts real device biometric/screen-lock verification via WebAuthn `navigator.credentials.get`.
 */
export async function verifyChatLockBiometric(credentialId: string): Promise<boolean> {
  if (
    typeof window === 'undefined' ||
    typeof window.PublicKeyCredential === 'undefined' ||
    !navigator.credentials
  ) {
    throw new Error('Trình duyệt không hỗ trợ xác thực sinh trắc học.');
  }

  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const rawId = base64ToBytes(credentialId);

  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge,
      allowCredentials: [
        {
          id: rawId.buffer as ArrayBuffer,
          type: 'public-key',
        },
      ],
      userVerification: 'required',
      timeout: 60000,
    },
  });

  return Boolean(assertion);
}
