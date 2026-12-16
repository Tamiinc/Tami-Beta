import { firestoreGetDoc } from './firebaseServer.js';

export type ProfileOperatorRole = 'owner' | 'admin' | 'editor';

export function sanitizeSafeHttpUrl(raw: unknown, maxLen = 500): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLen) return undefined;
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export async function getProfileOperatorPermission(params: {
  actorUid: string;
  targetProfileId: string;
  dbToken: string | null;
}): Promise<{ authorized: boolean; role: ProfileOperatorRole | null; profileData: Record<string, any> | null }> {
  const { actorUid, targetProfileId, dbToken } = params;
  if (!actorUid || !targetProfileId) {
    return { authorized: false, role: null, profileData: null };
  }

  // Read public_profiles first (readable by any authenticated user even without service account key)
  const pubSnap = await firestoreGetDoc(
    `public_profiles/${encodeURIComponent(targetProfileId)}`,
    dbToken
  ).catch(() => ({ exists: false, id: targetProfileId, data: null, updateTime: null }));

  let profileData = pubSnap.data;
  if (actorUid === targetProfileId) {
    if (!profileData) {
      const privSnap = await firestoreGetDoc(
        `users/${encodeURIComponent(targetProfileId)}`,
        dbToken
      ).catch(() => ({ exists: false, id: targetProfileId, data: null, updateTime: null }));
      profileData = privSnap.data;
    }
    return { authorized: true, role: 'owner', profileData };
  }

  if (!profileData) {
    return { authorized: false, role: null, profileData: null };
  }

  const adminUids: string[] = Array.isArray(profileData.businessAdminUids)
    ? profileData.businessAdminUids.map((x: unknown) => String(x || ''))
    : [];
  const adminsList: Array<{ uid?: unknown; role?: unknown }> = Array.isArray(profileData.businessAdmins)
    ? profileData.businessAdmins
    : [];

  if (adminUids.includes(actorUid)) {
    const matched = adminsList.find((a) => String(a?.uid || '') === actorUid);
    const rawRole = String(matched?.role || 'editor');
    const role: ProfileOperatorRole =
      rawRole === 'owner' || rawRole === 'admin' || rawRole === 'editor' ? rawRole : 'editor';
    return { authorized: true, role, profileData };
  }

  const matchedAdmin = adminsList.find((a) => String(a?.uid || '') === actorUid);
  if (matchedAdmin) {
    const rawRole = String(matchedAdmin.role || 'editor');
    const role: ProfileOperatorRole =
      rawRole === 'owner' || rawRole === 'admin' || rawRole === 'editor' ? rawRole : 'editor';
    return { authorized: true, role, profileData };
  }

  return { authorized: false, role: null, profileData };
}

export async function checkViewerRelationship(params: {
  viewerUid: string | null;
  authorId: string;
  dbToken: string | null;
}): Promise<{ isFollower: boolean; isMutualFriend: boolean }> {
  const { viewerUid, authorId, dbToken } = params;
  if (!viewerUid || !authorId || viewerUid === authorId) {
    return { isFollower: false, isMutualFriend: false };
  }

  const [viewerFollowsSnap, authorFollowsSnap] = await Promise.all([
    firestoreGetDoc(`follows/${encodeURIComponent(`${viewerUid}_${authorId}`)}`, dbToken).catch(() => ({
      exists: false,
    })),
    firestoreGetDoc(`follows/${encodeURIComponent(`${authorId}_${viewerUid}`)}`, dbToken).catch(() => ({
      exists: false,
    })),
  ]);

  const isFollower = Boolean(viewerFollowsSnap.exists);
  const authorFollowsViewer = Boolean(authorFollowsSnap.exists);
  return {
    isFollower,
    isMutualFriend: isFollower && authorFollowsViewer,
  };
}
