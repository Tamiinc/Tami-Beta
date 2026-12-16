import { useEffect, useState } from 'react';
import {
  ref,
  onValue,
  set,
  onDisconnect,
  serverTimestamp as rtdbTimestamp,
} from 'firebase/database';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  setDoc,
  where,
  serverTimestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, rtdb } from './config';
import type { LanguageCode, PresencePrivacy } from '@/src/types/tami';

export type PresenceStatusType = 'online' | 'busy' | 'offline' | 'unknown';

export interface UserPresenceState {
  status: PresenceStatusType;
  isOnline: boolean;
  inCall: boolean;
  lastSeen: number | null;
  showLastSeen: boolean;
  presencePrivacy: PresencePrivacy;
  reason?: 'blocked' | 'hidden' | 'unavailable';
}

export interface PresenceViewerContext {
  currentUid?: string | null;
  isBlocked?: boolean;
  isFollower?: boolean;
}

const PRESENCE_COLLECTION = 'presence';
const BLOCKS_COLLECTION = 'blocks';
const HEARTBEAT_INTERVAL_MS = 25_000;
const PRESENCE_STALE_MS = 65_000;

let currentInCallFlag = false;

function normalizePresencePrivacy(
  privacyOrShow: PresencePrivacy | boolean | undefined,
  legacyShowLastSeen?: boolean
): PresencePrivacy {
  if (privacyOrShow === 'everyone' || privacyOrShow === 'followers' || privacyOrShow === 'nobody') {
    return privacyOrShow;
  }
  if (privacyOrShow === false || legacyShowLastSeen === false) {
    return 'nobody';
  }
  return 'everyone';
}

function unknownPresenceState(
  reason: 'blocked' | 'hidden' | 'unavailable',
  privacy: PresencePrivacy = 'nobody'
): UserPresenceState {
  return {
    status: 'unknown',
    isOnline: false,
    inCall: false,
    lastSeen: null,
    showLastSeen: false,
    presencePrivacy: privacy,
    reason,
  };
}

/**
 * Blocks a target user cleanly (`blocks/{blockerId}_{blockedId}`).
 * Bidirectional hiding stops presence, calls, and direct messaging signals.
 */
export async function blockUser(blockerId: string, blockedId: string): Promise<void> {
  await auth.authStateReady();
  const effectiveBlocker = auth.currentUser?.uid || blockerId;
  if (!effectiveBlocker || !blockedId || effectiveBlocker === blockedId) return;
  const blockId = `${effectiveBlocker}_${blockedId}`;
  await setDoc(doc(db, BLOCKS_COLLECTION, blockId), {
    blockerId: effectiveBlocker,
    blockedId,
    createdAtMs: Date.now(),
  });
}

export async function unblockUser(blockerId: string, blockedId: string): Promise<void> {
  await auth.authStateReady();
  const effectiveBlocker = auth.currentUser?.uid || blockerId;
  if (!effectiveBlocker || !blockedId) return;
  const blockId = `${effectiveBlocker}_${blockedId}`;
  await deleteDoc(doc(db, BLOCKS_COLLECTION, blockId));
}

export function subscribeMyBlockedIds(
  uid: string,
  onChange: (blockedIds: string[]) => void
): Unsubscribe {
  if (!uid || uid.startsWith('user-')) {
    onChange([]);
    return () => {};
  }
  const q = query(collection(db, BLOCKS_COLLECTION), where('blockerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const ids = snap.docs
        .map((d) => String(d.data().blockedId || ''))
        .filter(Boolean);
      onChange(Array.from(new Set(ids)));
    },
    () => onChange([])
  );
}

export function subscribeBlockedByOthersIds(
  uid: string,
  onChange: (blockedByIds: string[]) => void
): Unsubscribe {
  if (!uid || uid.startsWith('user-')) {
    onChange([]);
    return () => {};
  }
  const q = query(collection(db, BLOCKS_COLLECTION), where('blockedId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const ids = snap.docs
        .map((d) => String(d.data().blockerId || ''))
        .filter(Boolean);
      onChange(Array.from(new Set(ids)));
    },
    () => onChange([])
  );
}

export function subscribeMutualBlock(
  uidA: string,
  uidB: string,
  onChange: (isBlocked: boolean) => void
): Unsubscribe {
  if (!uidA || !uidB || uidA === uidB || uidA.startsWith('user-') || uidB.startsWith('user-')) {
    onChange(false);
    return () => {};
  }
  let aBlocksB = false;
  let bBlocksA = false;
  const emit = () => onChange(aBlocksB || bBlocksA);

  const unsub1 = onSnapshot(
    doc(db, BLOCKS_COLLECTION, `${uidA}_${uidB}`),
    (snap) => {
      aBlocksB = snap.exists();
      emit();
    },
    () => {
      aBlocksB = false;
      emit();
    }
  );
  const unsub2 = onSnapshot(
    doc(db, BLOCKS_COLLECTION, `${uidB}_${uidA}`),
    (snap) => {
      bBlocksA = snap.exists();
      emit();
    },
    () => {
      bBlocksA = false;
      emit();
    }
  );

  return () => {
    unsub1();
    unsub2();
  };
}

/**
 * Explicitly marks the user offline in Firestore & RTDB BEFORE Firebase signOut() runs
 * so auth credentials are still valid during the write.
 */
export async function markUserOffline(
  uid: string,
  privacyOrShow: PresencePrivacy | boolean = 'everyone'
): Promise<void> {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) return;
  const presencePrivacy = normalizePresencePrivacy(privacyOrShow);
  const showLastSeen = presencePrivacy !== 'nobody';
  currentInCallFlag = false;
  try {
    await setDoc(
      doc(db, PRESENCE_COLLECTION, uid),
      {
        uid,
        isOnline: false,
        inCall: false,
        lastSeen: Date.now(),
        showLastSeen,
        presencePrivacy,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch {
    // Non-fatal
  }
  if (rtdb) {
    try {
      await set(ref(rtdb, `status/${uid}`), {
        state: 'offline',
        inCall: false,
        lastChanged: rtdbTimestamp(),
        showLastSeen,
        presencePrivacy,
      });
    } catch {
      // Ignore RTDB if unprovisioned
    }
  }
}

/**
 * Updates the current user's `inCall` busy flag while preserving online presence & privacy tier.
 */
export async function updatePresenceInCall(
  uid: string,
  inCall: boolean,
  privacyOrShow: PresencePrivacy | boolean = 'everyone'
): Promise<void> {
  currentInCallFlag = inCall;
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) return;
  const presencePrivacy = normalizePresencePrivacy(privacyOrShow);
  const showLastSeen = presencePrivacy !== 'nobody';
  const onlineNow = typeof navigator !== 'undefined' ? navigator.onLine : true;
  try {
    await setDoc(
      doc(db, PRESENCE_COLLECTION, uid),
      {
        uid,
        isOnline: onlineNow,
        inCall,
        lastSeen: Date.now(),
        showLastSeen,
        presencePrivacy,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch {
    // Non-fatal
  }
  if (rtdb) {
    try {
      await set(ref(rtdb, `status/${uid}`), {
        state: onlineNow ? 'online' : 'offline',
        inCall,
        lastChanged: rtdbTimestamp(),
        showLastSeen,
        presencePrivacy,
      });
    } catch {
      // Ignore RTDB if unprovisioned
    }
  }
}

/**
 * Starts real-time online/offline presence tracking for the authenticated user.
 * Uses Firebase Realtime Database `.info/connected` + `onDisconnect()` when available,
 * paired with Firestore `presence/{uid}` heartbeat so presence stays accurate across clients.
 */
export function startPresenceTracking(
  uid: string,
  privacyOrShow: PresencePrivacy | boolean
): () => void {
  if (!uid) return () => {};
  const presencePrivacy = normalizePresencePrivacy(privacyOrShow);
  const showLastSeen = presencePrivacy !== 'nobody';

  const fsPresenceRef = doc(db, PRESENCE_COLLECTION, uid);
  let rtdbUnsub: (() => void) | null = null;

  const writeFirestorePresence = async (isOnline: boolean) => {
    if (!auth.currentUser || auth.currentUser.uid !== uid) return;
    const effectiveOnline = isOnline && (typeof navigator === 'undefined' || navigator.onLine);
    try {
      await setDoc(
        fsPresenceRef,
        {
          uid,
          isOnline: effectiveOnline,
          inCall: effectiveOnline ? currentInCallFlag : false,
          lastSeen: Date.now(),
          showLastSeen,
          presencePrivacy,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch {
      // Non-fatal if rules haven't been deployed yet or user just signed out
    }
  };

  void writeFirestorePresence(true);

  if (rtdb) {
    try {
      const connectedRef = ref(rtdb, '.info/connected');
      const userStatusRef = ref(rtdb, `status/${uid}`);

      rtdbUnsub = onValue(connectedRef, (snap) => {
        if (snap.val() === false) {
          return;
        }
        onDisconnect(userStatusRef)
          .set({
            state: 'offline',
            inCall: false,
            lastChanged: rtdbTimestamp(),
            showLastSeen,
            presencePrivacy,
          })
          .then(() => {
            void set(userStatusRef, {
              state: 'online',
              inCall: currentInCallFlag,
              lastChanged: rtdbTimestamp(),
              showLastSeen,
              presencePrivacy,
            });
          })
          .catch(() => {
            // RTDB might not be provisioned yet; Firestore fallback remains active
          });
      });
    } catch {
      // Fallback to Firestore presence
    }
  }

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      void writeFirestorePresence(true);
    }
  };

  const onOnline = () => {
    void writeFirestorePresence(true);
  };

  const onOffline = () => {
    void writeFirestorePresence(false);
  };

  const onUnload = () => {
    void writeFirestorePresence(false);
  };

  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  window.addEventListener('pagehide', onUnload);
  window.addEventListener('beforeunload', onUnload);

  const heartbeat = window.setInterval(() => {
    if (typeof navigator === 'undefined' || navigator.onLine) {
      void writeFirestorePresence(true);
    }
  }, HEARTBEAT_INTERVAL_MS);

  return () => {
    window.clearInterval(heartbeat);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    window.removeEventListener('pagehide', onUnload);
    window.removeEventListener('beforeunload', onUnload);
    if (rtdbUnsub) rtdbUnsub();
    void writeFirestorePresence(false);
  };
}

/**
 * Subscribes to another user's (or own) real-time presence state with strict enforcement of:
 * 1. Mutual blocking (`unknown`, reason `blocked`, never leaking `lastSeen`).
 * 2. Three-tier privacy (`everyone` / `followers` / `nobody`), emitting `unknown` when hidden.
 * 3. Heartbeat staleness (`PRESENCE_STALE_MS = 65s`) + RTDB disconnect.
 */
export function subscribeUserPresence(
  targetUid: string,
  onChange: (presence: UserPresenceState) => void,
  viewerContext?: PresenceViewerContext
): Unsubscribe {
  if (!targetUid || targetUid.startsWith('conv-') || targetUid.startsWith('user-')) {
    onChange(unknownPresenceState('unavailable', 'nobody'));
    return () => {};
  }

  if (viewerContext?.isBlocked) {
    onChange(unknownPresenceState('blocked', 'nobody'));
    return () => {};
  }

  const currentUid = viewerContext?.currentUid ?? auth.currentUser?.uid ?? null;
  const isSelf = Boolean(currentUid && currentUid === targetUid);

  let dynamicBlocked = false;
  let rtdbState: {
    isOnline: boolean;
    inCall: boolean;
    lastSeen: number | null;
    showLastSeen: boolean;
    presencePrivacy: PresencePrivacy;
  } | null = null;
  let fsState: {
    isOnline: boolean;
    inCall: boolean;
    lastSeen: number | null;
    showLastSeen: boolean;
    presencePrivacy: PresencePrivacy;
    exists: boolean;
    accountUnavailable?: boolean;
  } | null = null;
  let staleTimer: number | null = null;

  const sanitizeForViewer = (raw: {
    isOnline: boolean;
    inCall: boolean;
    lastSeen: number | null;
    showLastSeen: boolean;
    presencePrivacy: PresencePrivacy;
  }): UserPresenceState => {
    if (dynamicBlocked || viewerContext?.isBlocked) {
      return unknownPresenceState('blocked', 'nobody');
    }
    const privacy = normalizePresencePrivacy(raw.presencePrivacy, raw.showLastSeen);
    if (!isSelf) {
      if (privacy === 'nobody') {
        return unknownPresenceState('hidden', 'nobody');
      }
      if (privacy === 'followers' && !viewerContext?.isFollower) {
        return unknownPresenceState('hidden', 'followers');
      }
    }
    const isOnline = raw.isOnline;
    const inCall = isOnline ? raw.inCall : false;
    const status: PresenceStatusType = isOnline ? (inCall ? 'busy' : 'online') : 'offline';
    return {
      status,
      isOnline,
      inCall,
      lastSeen: raw.lastSeen,
      showLastSeen: true,
      presencePrivacy: privacy,
    };
  };

  const emitCombined = () => {
    if (dynamicBlocked || viewerContext?.isBlocked) {
      onChange(unknownPresenceState('blocked', 'nobody'));
      return;
    }
    if (fsState?.accountUnavailable) {
      onChange(unknownPresenceState('unavailable', 'nobody'));
      return;
    }
    if (fsState && !fsState.exists && !rtdbState) {
      onChange(unknownPresenceState('unavailable', 'everyone'));
      return;
    }
    if (rtdbState && fsState) {
      const isOnline = rtdbState.isOnline && fsState.isOnline;
      onChange(
        sanitizeForViewer({
          isOnline,
          inCall: isOnline ? rtdbState.inCall || fsState.inCall : false,
          lastSeen: fsState.lastSeen ?? rtdbState.lastSeen,
          showLastSeen: fsState.showLastSeen,
          presencePrivacy: fsState.presencePrivacy,
        })
      );
      return;
    }
    if (fsState) {
      onChange(sanitizeForViewer(fsState));
      return;
    }
    if (rtdbState) {
      onChange(sanitizeForViewer(rtdbState));
    }
  };

  let unsubBlock: (() => void) | null = null;
  if (viewerContext?.isBlocked === undefined && currentUid && !isSelf) {
    unsubBlock = subscribeMutualBlock(currentUid, targetUid, (blocked) => {
      dynamicBlocked = blocked;
      emitCombined();
    });
  }

  let unsubRtdb: (() => void) | null = null;
  if (rtdb) {
    try {
      const statusRef = ref(rtdb, `status/${targetUid}`);
      unsubRtdb = onValue(
        statusRef,
        (snap) => {
          const val = snap.val();
          if (val) {
            const privacy = normalizePresencePrivacy(val.presencePrivacy, val.showLastSeen);
            rtdbState = {
              isOnline: val.state === 'online',
              inCall: Boolean(val.inCall),
              lastSeen: typeof val.lastChanged === 'number' ? val.lastChanged : null,
              showLastSeen: privacy !== 'nobody',
              presencePrivacy: privacy,
            };
            emitCombined();
          }
        },
        () => {
          // Ignore RTDB permission/unprovisioned errors; Firestore listener handles presence
        }
      );
    } catch {
      // Ignore
    }
  }

  const scheduleStaleCheck = (
    lastSeen: number | null,
    showLastSeen: boolean,
    presencePrivacy: PresencePrivacy
  ) => {
    if (staleTimer !== null) {
      window.clearTimeout(staleTimer);
      staleTimer = null;
    }
    if (!lastSeen) return;
    const remaining = PRESENCE_STALE_MS - (Date.now() - lastSeen);
    if (remaining <= 0) return;
    staleTimer = window.setTimeout(() => {
      fsState = {
        exists: true,
        isOnline: false,
        inCall: false,
        lastSeen,
        showLastSeen,
        presencePrivacy,
      };
      emitCombined();
    }, remaining + 250);
  };

  const unsubFs = onSnapshot(
    doc(db, PRESENCE_COLLECTION, targetUid),
    (snap) => {
      if (!snap.exists()) {
        fsState = {
          exists: false,
          isOnline: false,
          inCall: false,
          lastSeen: null,
          showLastSeen: true,
          presencePrivacy: 'everyone',
        };
        emitCombined();
        return;
      }
      const data = snap.data();
      if (data.account_status && data.account_status !== 'active') {
        if (staleTimer !== null) {
          window.clearTimeout(staleTimer);
          staleTimer = null;
        }
        fsState = {
          exists: false,
          isOnline: false,
          inCall: false,
          lastSeen: null,
          showLastSeen: false,
          presencePrivacy: 'nobody',
          accountUnavailable: true,
        };
        emitCombined();
        return;
      }
      const lastSeen = typeof data.lastSeen === 'number' ? data.lastSeen : null;
      const isFresh = lastSeen ? Date.now() - lastSeen < PRESENCE_STALE_MS : false;
      const online = Boolean(data.isOnline) && isFresh;
      const privacy = normalizePresencePrivacy(data.presencePrivacy, data.showLastSeen);
      const showLastSeen = privacy !== 'nobody';
      fsState = {
        exists: true,
        isOnline: online,
        inCall: online ? Boolean(data.inCall) : false,
        lastSeen,
        showLastSeen,
        presencePrivacy: privacy,
        accountUnavailable: false,
      };
      if (online && lastSeen) {
        scheduleStaleCheck(lastSeen, showLastSeen, privacy);
      } else if (staleTimer !== null) {
        window.clearTimeout(staleTimer);
        staleTimer = null;
      }
      emitCombined();
    },
    () => {
      fsState = {
        exists: false,
        isOnline: false,
        inCall: false,
        lastSeen: null,
        showLastSeen: false,
        presencePrivacy: 'nobody',
      };
      onChange(unknownPresenceState('unavailable', 'nobody'));
    }
  );

  return () => {
    if (staleTimer !== null) window.clearTimeout(staleTimer);
    if (unsubBlock) unsubBlock();
    if (unsubRtdb) unsubRtdb();
    unsubFs();
  };
}

/**
 * Reusable React hook for subscribing to a user's privacy-aware live presence state.
 */
export function useUserPresence(
  targetUid?: string | null,
  enabled = true,
  viewerContext?: PresenceViewerContext
): UserPresenceState {
  const [presence, setPresence] = useState<UserPresenceState>(() =>
    unknownPresenceState('unavailable', 'everyone')
  );

  const currentUid = viewerContext?.currentUid ?? null;
  const isBlocked = viewerContext?.isBlocked;
  const isFollower = viewerContext?.isFollower;

  useEffect(() => {
    if (!enabled || !targetUid) {
      setPresence(unknownPresenceState('unavailable', 'everyone'));
      return;
    }
    return subscribeUserPresence(targetUid, setPresence, {
      currentUid,
      isBlocked,
      isFollower,
    });
  }, [targetUid, enabled, currentUid, isBlocked, isFollower]);

  return presence;
}

export function formatLastSeenLabel(
  presence: UserPresenceState,
  language: LanguageCode
): string {
  if (
    presence.status === 'unknown' ||
    presence.showLastSeen === false ||
    presence.presencePrivacy === 'nobody'
  ) {
    return '';
  }
  if (presence.status === 'busy' || (presence.isOnline && presence.inCall)) {
    return language === 'vi' ? 'Đang bận trong cuộc gọi' : 'Busy in a call';
  }
  if (presence.status === 'online' || presence.isOnline) {
    return language === 'vi' ? 'Đang hoạt động' : 'Active now';
  }
  if (!presence.lastSeen) {
    return language === 'vi' ? 'Ngoại tuyến' : 'Offline';
  }

  const diffMin = Math.max(1, Math.floor((Date.now() - presence.lastSeen) / 60000));
  if (diffMin < 60) {
    return language === 'vi'
      ? `Hoạt động ${diffMin} phút trước`
      : `Active ${diffMin}m ago`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return language === 'vi'
      ? `Hoạt động ${diffHours} giờ trước`
      : `Active ${diffHours}h ago`;
  }
  const dateLabel = new Date(presence.lastSeen).toLocaleDateString(
    language === 'vi' ? 'vi-VN' : 'en-US',
    { day: '2-digit', month: '2-digit' }
  );
  return language === 'vi' ? `Hoạt động ${dateLabel}` : `Active ${dateLabel}`;
}
