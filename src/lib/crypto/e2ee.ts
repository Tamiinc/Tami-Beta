import { doc, setDoc, updateDoc, getDocs, collection, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase/config';

/**
 * Tami Chat E2EE Cryptographic Engine (Web Crypto API)
 * - Identity / Device Keys: ECDH P-256 (private key stays ONLY in device storage, NEVER in Firestore)
 * - Message & Media Cipher: AES-GCM 256-bit
 * - Key Backup Cipher: PBKDF2-SHA256 + AES-GCM 256-bit
 */

export interface EncryptedPayload {
  ciphertext: string; // base64
  iv: string; // base64 initialization vector (12 bytes)
  keyId: string;
}

export interface DeviceIdentity {
  deviceId: string;
  deviceName: string;
  publicKeyJwk: JsonWebKey;
  fingerprint: string;
  createdAt: number;
}

export interface RemoteDeviceInfo {
  deviceId: string;
  deviceName: string;
  publicKeyJwk: JsonWebKey;
  fingerprint: string;
  verified?: boolean;
  updatedAt?: number;
}

const STORAGE_PRIVATE_JWK_PREFIX = 'tami_e2ee_priv_jwk_v2_';
const STORAGE_PUBLIC_JWK_PREFIX = 'tami_e2ee_pub_jwk_v2_';
const STORAGE_DEVICE_ID_KEY = 'tami_e2ee_device_id_v2';
const STORAGE_CONV_KEYS_PREFIX = 'tami_e2ee_conv_keys_v2_';
const STORAGE_VERIFIED_FINGERPRINTS_PREFIX = 'tami_e2ee_verified_fp_v2_';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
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

function detectDeviceName(): string {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS Safari / PWA';
  if (/Android/i.test(ua)) return 'Android Browser / PWA';
  if (/Edg/i.test(ua)) return 'Microsoft Edge Desktop';
  if (/Chrome/i.test(ua)) return 'Google Chrome Desktop';
  if (/Firefox/i.test(ua)) return 'Mozilla Firefox Desktop';
  if (/Safari/i.test(ua)) return 'macOS Safari';
  return 'Web Device';
}

export function getOrCreateDeviceId(): string {
  let id = localStorage.getItem(STORAGE_DEVICE_ID_KEY);
  if (!id) {
    id = `dev-${crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(STORAGE_DEVICE_ID_KEY, id);
  }
  return id;
}

export async function generateFingerprintFromJwk(publicKeyJwk: JsonWebKey): Promise<string> {
  const canonical = JSON.stringify({
    crv: publicKeyJwk.crv,
    kty: publicKeyJwk.kty,
    x: publicKeyJwk.x,
    y: publicKeyJwk.y,
  });
  const hashBuffer = await window.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonical)
  );
  const hex = Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return hex.slice(0, 32).match(/.{1,4}/g)?.join(' ') || hex;
}

/**
 * Ensures the current browser/device has an ECDH P-256 identity keypair.
 * Private key stays exclusively on this device; public key is registered to Firestore.
 */
export async function ensureDeviceIdentity(uid: string): Promise<DeviceIdentity> {
  const deviceId = getOrCreateDeviceId();
  const privKeyStorage = `${STORAGE_PRIVATE_JWK_PREFIX}${uid}`;
  const pubKeyStorage = `${STORAGE_PUBLIC_JWK_PREFIX}${uid}`;

  let publicKeyJwk: JsonWebKey | null = null;
  let privateKeyJwk: JsonWebKey | null = null;

  try {
    const rawPriv = localStorage.getItem(privKeyStorage);
    const rawPub = localStorage.getItem(pubKeyStorage);
    if (rawPriv && rawPub) {
      privateKeyJwk = JSON.parse(rawPriv);
      publicKeyJwk = JSON.parse(rawPub);
    }
  } catch {
    privateKeyJwk = null;
    publicKeyJwk = null;
  }

  if (!privateKeyJwk || !publicKeyJwk) {
    const keyPair = await window.crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveKey', 'deriveBits']
    );
    publicKeyJwk = await window.crypto.subtle.exportKey('jwk', keyPair.publicKey);
    privateKeyJwk = await window.crypto.subtle.exportKey('jwk', keyPair.privateKey);
    localStorage.setItem(privKeyStorage, JSON.stringify(privateKeyJwk));
    localStorage.setItem(pubKeyStorage, JSON.stringify(publicKeyJwk));
  }

  const fingerprint = await generateFingerprintFromJwk(publicKeyJwk);
  const deviceName = detectDeviceName();

  // Publish public key ONLY to Firestore (never private key)
  try {
    await updateDoc(doc(db, 'users', uid), {
      publicKeyJwk,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
    await updateDoc(doc(db, 'public_profiles', uid), {
      publicKeyJwk,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
    await setDoc(
      doc(db, 'users', uid, 'devices', deviceId),
      {
        deviceId,
        deviceName,
        publicKeyJwk,
        fingerprint,
        updatedAt: Date.now(),
      },
      { merge: true }
    );
  } catch {
    // Non-fatal if offline or rules pending
  }

  return {
    deviceId,
    deviceName,
    publicKeyJwk,
    fingerprint,
    createdAt: Date.now(),
  };
}

export async function getUserDevices(uid: string): Promise<RemoteDeviceInfo[]> {
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'devices'));
    return snap.docs.map((d) => d.data() as RemoteDeviceInfo);
  } catch {
    return [];
  }
}

export function isFingerprintVerified(uid: string, peerId: string, fingerprint: string): boolean {
  try {
    const raw = localStorage.getItem(`${STORAGE_VERIFIED_FINGERPRINTS_PREFIX}${uid}`);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    return map[peerId] === fingerprint;
  } catch {
    return false;
  }
}

export function markFingerprintVerified(uid: string, peerId: string, fingerprint: string): void {
  try {
    const key = `${STORAGE_VERIFIED_FINGERPRINTS_PREFIX}${uid}`;
    const raw = localStorage.getItem(key);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    map[peerId] = fingerprint;
    localStorage.setItem(key, JSON.stringify(map));
  } catch {
    // Ignore storage error
  }
}

/**
 * Derives a deterministic AES-GCM 256 shared key via ECDH P-256 between
 * the local user's private ECDH key and the peer user's public ECDH key.
 */
export async function deriveSharedE2EEKey(
  localUid: string,
  peerPublicKeyJwk: JsonWebKey
): Promise<CryptoKey> {
  const rawPriv = localStorage.getItem(`${STORAGE_PRIVATE_JWK_PREFIX}${localUid}`);
  if (!rawPriv) {
    throw new Error('E2EE_LOCAL_PRIVATE_KEY_MISSING');
  }
  const localPrivJwk = JSON.parse(rawPriv) as JsonWebKey;

  const localPrivateKey = await window.crypto.subtle.importKey(
    'jwk',
    localPrivJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveKey']
  );

  const peerPublicKey = await window.crypto.subtle.importKey(
    'jwk',
    peerPublicKeyJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  return window.crypto.subtle.deriveKey(
    { name: 'ECDH', public: peerPublicKey },
    localPrivateKey,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

/**
 * Wraps a group/conversation AES-GCM key for a specific recipient device using ECDH.
 */
export async function wrapConversationKeyForDevice(
  localUid: string,
  targetPublicKeyJwk: JsonWebKey,
  conversationKey: CryptoKey
): Promise<EncryptedPayload> {
  const wrappingKey = await deriveSharedE2EEKey(localUid, targetPublicKeyJwk);
  const rawConvKey = await exportKey(conversationKey);
  return encryptMessage(rawConvKey, wrappingKey, 'wrap-v2');
}

export async function unwrapConversationKeyFromDevice(
  localUid: string,
  senderPublicKeyJwk: JsonWebKey,
  wrappedPayload: EncryptedPayload
): Promise<CryptoKey> {
  const wrappingKey = await deriveSharedE2EEKey(localUid, senderPublicKeyJwk);
  const rawConvKey = await decryptMessage(wrappedPayload, wrappingKey);
  return importKey(rawConvKey);
}

export async function saveLocalConversationKey(
  uid: string,
  conversationId: string,
  key: CryptoKey
): Promise<void> {
  const raw = await exportKey(key);
  const storeKey = `${STORAGE_CONV_KEYS_PREFIX}${uid}`;
  const existing = JSON.parse(localStorage.getItem(storeKey) || '{}') as Record<string, string>;
  existing[conversationId] = raw;
  localStorage.setItem(storeKey, JSON.stringify(existing));
}

export async function loadLocalConversationKey(
  uid: string,
  conversationId: string
): Promise<CryptoKey | null> {
  try {
    const storeKey = `${STORAGE_CONV_KEYS_PREFIX}${uid}`;
    const existing = JSON.parse(localStorage.getItem(storeKey) || '{}') as Record<string, string>;
    const raw = existing[conversationId];
    if (!raw) return null;
    return await importKey(raw);
  } catch {
    return null;
  }
}

/**
 * Exports encrypted device identity backup protected by user passphrase (PBKDF2 -> AES-GCM).
 */
export async function exportEncryptedIdentityBackup(uid: string, passphrase: string): Promise<string> {
  const priv = localStorage.getItem(`${STORAGE_PRIVATE_JWK_PREFIX}${uid}`);
  const pub = localStorage.getItem(`${STORAGE_PUBLIC_JWK_PREFIX}${uid}`);
  const convs = localStorage.getItem(`${STORAGE_CONV_KEYS_PREFIX}${uid}`) || '{}';
  if (!priv || !pub) throw new Error('Chưa có khóa E2EE trên thiết bị này.');

  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const aesKey = await window.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );

  const bundle = JSON.stringify({ priv, pub, convs });
  const ciphertext = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    new TextEncoder().encode(bundle)
  );

  return JSON.stringify({
    v: 2,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
  });
}

export async function importEncryptedIdentityBackup(
  uid: string,
  backupJson: string,
  passphrase: string
): Promise<DeviceIdentity> {
  const parsed = JSON.parse(backupJson);
  const salt = base64ToBytes(parsed.salt);
  const iv = base64ToBytes(parsed.iv);
  const ciphertext = base64ToBytes(parsed.ciphertext);

  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const aesKey = await window.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations: 150000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );

  const decrypted = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    aesKey,
    ciphertext as unknown as BufferSource
  );
  const bundle = JSON.parse(new TextDecoder().decode(decrypted));
  localStorage.setItem(`${STORAGE_PRIVATE_JWK_PREFIX}${uid}`, bundle.priv);
  localStorage.setItem(`${STORAGE_PUBLIC_JWK_PREFIX}${uid}`, bundle.pub);
  localStorage.setItem(`${STORAGE_CONV_KEYS_PREFIX}${uid}`, bundle.convs || '{}');
  return await ensureDeviceIdentity(uid);
}

export async function generateConversationKey(): Promise<CryptoKey> {
  return window.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

export async function exportKey(key: CryptoKey): Promise<string> {
  const exported = await window.crypto.subtle.exportKey('raw', key);
  return bytesToBase64(new Uint8Array(exported));
}

export async function importKey(rawKeyBase64: string): Promise<CryptoKey> {
  const bytes = base64ToBytes(rawKeyBase64);
  return window.crypto.subtle.importKey(
    'raw',
    bytes as unknown as BufferSource,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

export async function encryptMessage(
  plainText: string,
  key: CryptoKey,
  keyId = 'v2'
): Promise<EncryptedPayload> {
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plainText);
  const ciphertextBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );

  return {
    ciphertext: bytesToBase64(new Uint8Array(ciphertextBuffer)),
    iv: bytesToBase64(iv),
    keyId,
  };
}

export async function decryptMessage(payload: EncryptedPayload, key: CryptoKey): Promise<string> {
  const bytes = base64ToBytes(payload.ciphertext);
  const iv = base64ToBytes(payload.iv);

  const decryptedBuffer = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    bytes as unknown as BufferSource
  );

  return new TextDecoder().decode(decryptedBuffer);
}

export async function encryptBytes(
  buffer: ArrayBuffer,
  key: CryptoKey
): Promise<{ encryptedBytes: Uint8Array; iv: string }> {
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encryptedBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    buffer
  );
  return {
    encryptedBytes: new Uint8Array(encryptedBuffer),
    iv: bytesToBase64(iv),
  };
}

export async function decryptBytes(
  encryptedBuffer: ArrayBuffer,
  ivBase64: string,
  key: CryptoKey
): Promise<ArrayBuffer> {
  const iv = base64ToBytes(ivBase64);
  return window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as unknown as BufferSource },
    key,
    encryptedBuffer
  );
}

export async function generateDeviceFingerprint(key: CryptoKey): Promise<string> {
  const exported = await window.crypto.subtle.exportKey('raw', key);
  const hashBuffer = await window.crypto.subtle.digest('SHA-256', exported);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hex = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return hex.slice(0, 32).match(/.{1,4}/g)?.join(' ') || hex;
}
