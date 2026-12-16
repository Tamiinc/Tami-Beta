import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { getFirestore, doc, getDocFromServer, type Firestore } from 'firebase/firestore';
import { getStorage, type FirebaseStorage } from 'firebase/storage';
import { getDatabase, type Database } from 'firebase/database';

export function normalizeStorageBucketName(
  rawBucket?: string | null,
  fallbackProjectId = 'tami-chat'
): string {
  const cleaned = (rawBucket || '')
    .trim()
    .replace(/^gs:\/\//i, '')
    .replace(/^https?:\/\/(firebasestorage\.googleapis\.com\/v0\/b|storage\.googleapis\.com)\//i, '')
    .split('/')[0]
    ?.trim();
  return cleaned || `${fallbackProjectId}.firebasestorage.app`;
}

const viteEnv: Record<string, string | undefined> =
  (typeof import.meta !== 'undefined' &&
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env) ||
  {};

const resolvedProjectId =
  (viteEnv.VITE_FIREBASE_PROJECT_ID || '').trim() || 'tami-chat';
const resolvedStorageBucket = normalizeStorageBucketName(
  viteEnv.VITE_FIREBASE_STORAGE_BUCKET,
  resolvedProjectId
);

/**
 * Official Firebase Web Configuration for project `tami-chat`
 */
export const firebaseConfig = {
  apiKey: (viteEnv.VITE_FIREBASE_API_KEY || '').trim() || "AIzaSyCnS_NhnDv_MY5LCFv0nQQQemu7_tf9cMU",
  authDomain: (viteEnv.VITE_FIREBASE_AUTH_DOMAIN || '').trim() || `${resolvedProjectId}.firebaseapp.com`,
  projectId: resolvedProjectId,
  storageBucket: resolvedStorageBucket,
  messagingSenderId: (viteEnv.VITE_FIREBASE_MESSAGING_SENDER_ID || '').trim() || "3381462731",
  appId: (viteEnv.VITE_FIREBASE_APP_ID || '').trim() || "1:3381462731:web:f063941a85716842657d4e",
  databaseURL: (viteEnv.VITE_FIREBASE_DATABASE_URL || '').trim() || `https://${resolvedProjectId}-default-rtdb.firebaseio.com`,
} as const;

// Singleton initialization: initialize Firebase App exactly once
export const app: FirebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth: Auth = getAuth(app);
export const db: Firestore = getFirestore(app);
export const storage: FirebaseStorage = getStorage(app);
storage.maxUploadRetryTime = 600000; // 10 minutes retry window for large files up to 1 GB
storage.maxOperationRetryTime = 120000;

const bucketStorageCache = new Map<string, FirebaseStorage>();
bucketStorageCache.set(firebaseConfig.storageBucket, storage);

export function getCandidateStorageBuckets(): string[] {
  const candidates = [
    firebaseConfig.storageBucket,
    `${firebaseConfig.projectId}.firebasestorage.app`,
    `${firebaseConfig.projectId}.appspot.com`,
  ];
  return Array.from(new Set(candidates.map((b) => normalizeStorageBucketName(b, firebaseConfig.projectId))));
}

export function getStorageForBucket(bucketName: string): FirebaseStorage {
  const normalized = normalizeStorageBucketName(bucketName, firebaseConfig.projectId);
  const existing = bucketStorageCache.get(normalized);
  if (existing) return existing;
  const instance = getStorage(app, `gs://${normalized}`);
  instance.maxUploadRetryTime = 600000;
  instance.maxOperationRetryTime = 120000;
  bucketStorageCache.set(normalized, instance);
  return instance;
}

let rtdbInstance: Database | null = null;
try {
  rtdbInstance = getDatabase(app);
} catch (err) {
  console.warn('[Firebase RTDB Init Warning]:', err);
}
export const rtdb: Database | null = rtdbInstance;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('[Firebase Firestore Error]:', JSON.stringify(errInfo, null, 2));
  throw new Error(JSON.stringify(errInfo));
}

/**
 * Validates connectivity to Cloud Firestore at application startup.
 */
export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    console.info('[Firebase] Firestore connected successfully to project:', firebaseConfig.projectId);
    return true;
  } catch (error) {
    if (error instanceof Error) {
      if (error.message.includes('the client is offline')) {
        console.warn('[Firebase] Client is offline or Firestore database not yet provisioned in project.');
      } else if (error.message.includes('permission-denied') || error.message.includes('PERMISSION_DENIED')) {
        console.info('[Firebase] Connected to Firestore project (rules enforced).');
        return true;
      } else {
        console.info('[Firebase] Firestore test ping completed:', error.message);
      }
    }
    return false;
  }
}
