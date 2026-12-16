import {
  ref,
  onValue,
  set,
  remove,
  onDisconnect,
} from 'firebase/database';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, rtdb } from './config';
import type { TypingUserState } from '@/src/types/tami';

const TYPING_THROTTLE_MS = 2_300;
const TYPING_STALE_MS = 4_500;

const lastTypingWriteMap = new Map<string, number>();

/**
 * Emits an ephemeral typing signal (`{ uid, name, updatedAtMs }`) ONLY.
 * Never transmits typed draft text to RTDB or Firestore.
 */
export async function sendTypingSignal(
  conversationId: string,
  uid: string,
  displayName: string,
  isTyping: boolean
): Promise<void> {
  if (!conversationId || conversationId.startsWith('conv-') || !uid || uid.startsWith('user-')) {
    return;
  }
  if (!auth.currentUser || auth.currentUser.uid !== uid) return;

  const key = `${conversationId}:${uid}`;
  const now = Date.now();

  if (!isTyping) {
    lastTypingWriteMap.delete(key);
    await clearTypingSignal(conversationId, uid);
    return;
  }

  const lastWrite = lastTypingWriteMap.get(key) || 0;
  if (now - lastWrite < TYPING_THROTTLE_MS) {
    return;
  }
  lastTypingWriteMap.set(key, now);

  const payload = {
    uid,
    name: (displayName || 'Thành viên').trim().slice(0, 80),
    updatedAtMs: now,
  };

  if (rtdb) {
    try {
      const rtdbRef = ref(rtdb, `typing/${conversationId}/${uid}`);
      await onDisconnect(rtdbRef).remove().catch(() => {});
      await set(rtdbRef, payload);
    } catch {
      // Fallback to Firestore below
    }
  }

  try {
    await setDoc(doc(db, 'conversations', conversationId, 'typing', uid), payload);
  } catch {
    // Non-fatal
  }
}

export async function clearTypingSignal(
  conversationId: string,
  uid: string
): Promise<void> {
  if (!conversationId || conversationId.startsWith('conv-') || !uid || uid.startsWith('user-')) {
    return;
  }
  lastTypingWriteMap.delete(`${conversationId}:${uid}`);

  if (rtdb) {
    try {
      await remove(ref(rtdb, `typing/${conversationId}/${uid}`));
    } catch {
      // Ignore RTDB if unavailable
    }
  }

  try {
    await deleteDoc(doc(db, 'conversations', conversationId, 'typing', uid));
  } catch {
    // Non-fatal
  }
}

/**
 * Subscribes to active typers in a conversation, filtering out self and auto-expiring
 * signals older than `TYPING_STALE_MS`.
 */
export function subscribeConversationTyping(
  conversationId: string,
  currentUid: string,
  onTypingUsers: (users: TypingUserState[]) => void
): Unsubscribe {
  if (!conversationId || conversationId.startsWith('conv-') || !currentUid) {
    onTypingUsers([]);
    return () => {};
  }

  let fsMap: Record<string, TypingUserState> = {};
  let rtdbMap: Record<string, TypingUserState> = {};
  let expiryInterval: number | null = null;

  const emitFresh = () => {
    const now = Date.now();
    const merged: Record<string, TypingUserState> = { ...fsMap };
    for (const [uid, entry] of Object.entries(rtdbMap)) {
      if (!merged[uid] || entry.updatedAtMs > merged[uid].updatedAtMs) {
        merged[uid] = entry;
      }
    }
    const fresh = Object.values(merged)
      .filter(
        (u) =>
          u.uid &&
          u.uid !== currentUid &&
          typeof u.updatedAtMs === 'number' &&
          now - u.updatedAtMs < TYPING_STALE_MS
      )
      .sort((a, b) => a.updatedAtMs - b.updatedAtMs);

    onTypingUsers(fresh);

    if (fresh.length > 0 && expiryInterval === null) {
      expiryInterval = window.setInterval(emitFresh, 900);
    } else if (fresh.length === 0 && expiryInterval !== null) {
      window.clearInterval(expiryInterval);
      expiryInterval = null;
    }
  };

  let unsubRtdb: (() => void) | null = null;
  if (rtdb) {
    try {
      unsubRtdb = onValue(
        ref(rtdb, `typing/${conversationId}`),
        (snap) => {
          const raw = snap.val() || {};
          const next: Record<string, TypingUserState> = {};
          for (const [uid, v] of Object.entries<any>(raw)) {
            if (v && typeof v.updatedAtMs === 'number') {
              next[uid] = {
                uid,
                name: String(v.name || 'Thành viên'),
                updatedAtMs: v.updatedAtMs,
              };
            }
          }
          rtdbMap = next;
          emitFresh();
        },
        () => {}
      );
    } catch {
      // Ignore RTDB error
    }
  }

  const unsubFs = onSnapshot(
    collection(db, 'conversations', conversationId, 'typing'),
    (snap) => {
      const next: Record<string, TypingUserState> = {};
      for (const d of snap.docs) {
        const data = d.data();
        if (typeof data.updatedAtMs === 'number') {
          next[d.id] = {
            uid: String(data.uid || d.id),
            name: String(data.name || 'Thành viên'),
            updatedAtMs: data.updatedAtMs,
          };
        }
      }
      fsMap = next;
      emitFresh();
    },
    () => {
      fsMap = {};
      emitFresh();
    }
  );

  return () => {
    if (expiryInterval !== null) window.clearInterval(expiryInterval);
    if (unsubRtdb) unsubRtdb();
    unsubFs();
  };
}
