import crypto from 'crypto';
import * as webpushNamespace from 'web-push';

const webpush = ((webpushNamespace as any).default || webpushNamespace) as typeof import('web-push');
import {
  firestoreDeleteDoc,
  firestoreRunQuery,
  firestoreSetDoc,
  getOptionalServiceAccountToken,
  logServerError,
  logServerEvent,
} from './firebaseServer.js';

export interface IceServerEntry {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface IceConfigResult {
  iceServers: IceServerEntry[];
  turnConfigured: boolean;
  ttlSeconds: number;
  mode:
    | 'coturn_hmac'
    | 'turn_static'
    | 'cloudflare_turn'
    | 'metered_turn'
    | 'xirsys_turn'
    | 'stun_only';
  forceRelay?: boolean;
}

const DEFAULT_STUN_SERVERS: IceServerEntry[] = [
  {
    urls: [
      'stun:stun.l.google.com:19302',
      'stun:stun1.l.google.com:19302',
      'stun:stun.cloudflare.com:3478',
      'stun:stun.relay.metered.ca:80',
      'stun:stun.nextcloud.com:443',
      'stun:stun.voip.blackberry.com:3478',
    ],
  },
];

/**
 * Synchronous local TURN/STUN config builder (coturn HMAC-SHA1 or static TURN credentials).
 * NEVER embeds TURN secrets in client source code; always serves short-lived
 * credentials exclusively to authenticated call participants over HTTPS.
 */
export function buildIceConfigForUser(uid: string, ttlSeconds = 3600): IceConfigResult {
  const rawTurnUrls = (process.env.TURN_URLS || process.env.TURN_URL || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);

  const turnSecret = (process.env.TURN_SECRET || '').trim();
  const staticUser = (process.env.TURN_USERNAME || '').trim();
  const staticPass = (process.env.TURN_CREDENTIAL || process.env.TURN_PASSWORD || '').trim();
  const forceRelay = process.env.TURN_FORCE_RELAY === 'true';

  if (rawTurnUrls.length > 0 && turnSecret) {
    // coturn REST API ephemeral HMAC-SHA1 credentials (draft-uberti-behave-turn-rest-00)
    const expiryUnix = Math.floor(Date.now() / 1000) + Math.max(300, ttlSeconds);
    const username = `${expiryUnix}:${uid}`;
    const credential = crypto.createHmac('sha1', turnSecret).update(username).digest('base64');

    return {
      iceServers: [
        ...DEFAULT_STUN_SERVERS,
        {
          urls: rawTurnUrls,
          username,
          credential,
        },
      ],
      turnConfigured: true,
      ttlSeconds,
      mode: 'coturn_hmac',
      forceRelay,
    };
  }

  if (rawTurnUrls.length > 0 && staticUser && staticPass) {
    return {
      iceServers: [
        ...DEFAULT_STUN_SERVERS,
        {
          urls: rawTurnUrls,
          username: staticUser,
          credential: staticPass,
        },
      ],
      turnConfigured: true,
      ttlSeconds,
      mode: 'turn_static',
      forceRelay,
    };
  }

  return {
    iceServers: DEFAULT_STUN_SERVERS,
    turnConfigured: false,
    ttlSeconds,
    mode: 'stun_only',
    forceRelay: false,
  };
}

/**
 * Full async ICE/TURN resolver supporting:
 * 1) coturn HMAC-SHA1 (`TURN_URLS` + `TURN_SECRET`)
 * 2) Cloudflare Calls TURN (`CLOUDFLARE_TURN_KEY_ID` + `CLOUDFLARE_TURN_API_TOKEN`) — TLS/443 VPN/DNS/4G bypass
 * 3) Metered.ca Dynamic TURN (`METERED_DOMAIN` + `METERED_SECRET_KEY`)
 * 4) Xirsys Global TURN (`XIRSYS_IDENT` + `XIRSYS_SECRET` + `XIRSYS_CHANNEL`)
 * 5) Static TURN (`TURN_URLS` + `TURN_USERNAME` + `TURN_CREDENTIAL`)
 */
export async function resolveIceConfigForUser(uid: string, ttlSeconds = 3600): Promise<IceConfigResult> {
  const local = buildIceConfigForUser(uid, ttlSeconds);
  if (local.turnConfigured) {
    return local;
  }

  const forceRelay = process.env.TURN_FORCE_RELAY === 'true';

  // Cloudflare Calls TURN API (generates short-lived `turns:turn.cloudflare.com:443?transport=tcp` + UDP/TCP relays)
  const cfKeyId = (process.env.CLOUDFLARE_TURN_KEY_ID || '').trim();
  const cfToken = (process.env.CLOUDFLARE_TURN_API_TOKEN || '').trim();
  if (cfKeyId && cfToken) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfKeyId)}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ttl: Math.max(300, Math.min(86400, ttlSeconds)) }),
          signal: controller.signal,
        }
      );
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as any;
        const cfServers = Array.isArray(data?.iceServers)
          ? (data.iceServers as IceServerEntry[])
          : data?.iceServers && typeof data.iceServers === 'object'
            ? [data.iceServers as IceServerEntry]
            : [];
        if (cfServers.length > 0) {
          return {
            iceServers: [...DEFAULT_STUN_SERVERS, ...cfServers],
            turnConfigured: true,
            ttlSeconds,
            mode: 'cloudflare_turn',
            forceRelay,
          };
        }
      }
    } catch (err) {
      logServerError('cloudflare_turn_fetch_failed', err, { uid });
    }
  }

  // Metered.ca Dynamic TURN Credentials API
  const meteredDomain = (process.env.METERED_DOMAIN || '').trim();
  const meteredSecret = (process.env.METERED_SECRET_KEY || '').trim();
  if (meteredDomain && meteredSecret) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const cleanDomain = meteredDomain.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
      const res = await fetch(
        `https://${cleanDomain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredSecret)}`,
        { method: 'GET', signal: controller.signal }
      );
      clearTimeout(timer);
      if (res.ok) {
        const list = (await res.json().catch(() => null)) as IceServerEntry[] | null;
        if (Array.isArray(list) && list.length > 0) {
          const hasTurn = list.some((s) => {
            const u = Array.isArray(s.urls) ? s.urls.join(',') : String(s.urls || '');
            return u.includes('turn:') || u.includes('turns:');
          });
          if (hasTurn) {
            return {
              iceServers: [...DEFAULT_STUN_SERVERS, ...list],
              turnConfigured: true,
              ttlSeconds,
              mode: 'metered_turn',
              forceRelay,
            };
          }
        }
      }
    } catch (err) {
      logServerError('metered_turn_fetch_failed', err, { uid });
    }
  }

  // Xirsys Global Dynamic TURN API (global multi-region relays supporting UDP/TCP/TLS 443)
  const xirsysIdent = (process.env.XIRSYS_IDENT || '').trim();
  const xirsysSecret = (process.env.XIRSYS_SECRET || '').trim();
  const xirsysChannel = (process.env.XIRSYS_CHANNEL || '').trim();
  if (xirsysIdent && xirsysSecret && xirsysChannel) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const authHeader = Buffer.from(`${xirsysIdent}:${xirsysSecret}`).toString('base64');
      const res = await fetch(
        `https://global.xirsys.net/_turn/${encodeURIComponent(xirsysChannel)}`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Basic ${authHeader}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ format: 'urls' }),
          signal: controller.signal,
        }
      );
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as any;
        const rawIce = data?.v?.iceServers;
        const xirsysServers = Array.isArray(rawIce)
          ? (rawIce as IceServerEntry[])
          : rawIce && typeof rawIce === 'object'
            ? [rawIce as IceServerEntry]
            : [];
        if (xirsysServers.length > 0) {
          return {
            iceServers: [...DEFAULT_STUN_SERVERS, ...xirsysServers],
            turnConfigured: true,
            ttlSeconds,
            mode: 'xirsys_turn',
            forceRelay,
          };
        }
      }
    } catch (err) {
      logServerError('xirsys_turn_fetch_failed', err, { uid });
    }
  }

  return local;
}

let vapidInitializedKey: string | null = null;

export function getWebPushPublicKey(): string | null {
  const pub = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const priv = (process.env.VAPID_PRIVATE_KEY || '').trim();
  if (!pub || !priv) return null;
  return pub;
}

function ensureWebPushConfigured(): boolean {
  const pub = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const priv = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:tami.inc.os@gmail.com').trim();
  if (!pub || !priv) return false;

  const cacheKey = `${pub}:${priv}:${subject}`;
  if (vapidInitializedKey !== cacheKey) {
    webpush.setVapidDetails(subject, pub, priv);
    vapidInitializedKey = cacheKey;
  }
  return true;
}

export interface PushSubscriptionPayload {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
  platform?: string;
  deviceId?: string;
}

function makeSubDocId(uid: string, endpoint: string): string {
  const digest = crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 20);
  return `${uid}_${digest}`;
}

export async function saveUserPushSubscription(params: {
  uid: string;
  subscription: PushSubscriptionPayload;
  dbToken: string | null;
}): Promise<{ ok: boolean; docId: string }> {
  const { uid, subscription, dbToken } = params;
  const docId = makeSubDocId(uid, subscription.endpoint);
  await firestoreSetDoc(
    `push_subscriptions/${encodeURIComponent(docId)}`,
    {
      uid,
      endpoint: subscription.endpoint,
      keys: {
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
      },
      platform: (subscription.platform || 'web').slice(0, 40),
      ...(subscription.deviceId ? { deviceId: subscription.deviceId.slice(0, 120) } : {}),
      updatedAtMs: Date.now(),
    },
    dbToken
  );
  return { ok: true, docId };
}

export async function removeUserPushSubscription(params: {
  uid: string;
  endpoint: string;
  dbToken: string | null;
}): Promise<void> {
  const docId = makeSubDocId(params.uid, params.endpoint);
  await firestoreDeleteDoc(`push_subscriptions/${encodeURIComponent(docId)}`, params.dbToken);
}

export async function sendIncomingCallPushNotifications(params: {
  calleeId: string;
  callId: string;
  callerId: string;
  callerName: string;
  callerAvatar?: string;
  isVideo: boolean;
  dbToken: string | null;
}): Promise<{ configured: boolean; sentCount: number; failedCount: number }> {
  if (!ensureWebPushConfigured()) {
    return { configured: false, sentCount: 0, failedCount: 0 };
  }

  const token = (await getOptionalServiceAccountToken().catch(() => null)) || params.dbToken;
  if (!token) {
    return { configured: true, sentCount: 0, failedCount: 0 };
  }

  let rows: Array<{ id: string; data: Record<string, any> }> = [];
  try {
    rows = await firestoreRunQuery(
      {
        from: [{ collectionId: 'push_subscriptions' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'uid' },
            op: 'EQUAL',
            value: { stringValue: params.calleeId },
          },
        },
        limit: 12,
      },
      token
    );
  } catch (err) {
    logServerError('push_subscriptions_query_failed', err, { calleeId: params.calleeId });
    return { configured: true, sentCount: 0, failedCount: 0 };
  }

  if (rows.length === 0) {
    return { configured: true, sentCount: 0, failedCount: 0 };
  }

  const payload = JSON.stringify({
    type: 'incoming_call',
    callId: params.callId,
    callerId: params.callerId,
    callerName: params.callerName,
    callerAvatar: params.callerAvatar || null,
    isVideo: params.isVideo,
    title: params.isVideo
      ? 'Cuộc gọi Video đến · Tami Chat'
      : 'Cuộc gọi Thoại đến · Tami Chat',
    body: `${params.callerName} đang gọi cho bạn`,
    url: `/#/calls?incomingCallId=${encodeURIComponent(params.callId)}`,
    createdAtMs: Date.now(),
  });

  let sentCount = 0;
  let failedCount = 0;

  await Promise.all(
    rows.map(async (row) => {
      const endpoint = typeof row.data?.endpoint === 'string' ? row.data.endpoint : '';
      const p256dh = typeof row.data?.keys?.p256dh === 'string' ? row.data.keys.p256dh : '';
      const auth = typeof row.data?.keys?.auth === 'string' ? row.data.keys.auth : '';
      if (!endpoint || !p256dh || !auth) return;

      try {
        await webpush.sendNotification(
          {
            endpoint,
            keys: { p256dh, auth },
          },
          payload,
          {
            TTL: 45,
            urgency: 'high',
          }
        );
        sentCount += 1;
      } catch (err: any) {
        failedCount += 1;
        const statusCode = Number(err?.statusCode || 0);
        // Clean up expired or revoked browser push subscriptions
        if (statusCode === 404 || statusCode === 410) {
          void firestoreDeleteDoc(`push_subscriptions/${encodeURIComponent(row.id)}`, token).catch(
            () => {}
          );
        }
      }
    })
  );

  logServerEvent('incoming_call_push_dispatched', {
    callId: params.callId,
    calleeId: params.calleeId,
    sentCount,
    failedCount,
  });

  return { configured: true, sentCount, failedCount };
}

export async function sendDeviceRemotePush(params: {
  uid: string;
  targetDeviceId: string;
  payload: Record<string, unknown>;
  dbToken: string | null;
}): Promise<{ configured: boolean; sentCount: number; failedCount: number }> {
  if (!ensureWebPushConfigured()) {
    return { configured: false, sentCount: 0, failedCount: 0 };
  }

  const token = (await getOptionalServiceAccountToken().catch(() => null)) || params.dbToken;
  if (!token) {
    return { configured: true, sentCount: 0, failedCount: 0 };
  }

  let rows: Array<{ id: string; data: Record<string, any> }> = [];
  try {
    rows = await firestoreRunQuery(
      {
        from: [{ collectionId: 'push_subscriptions' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'uid' },
            op: 'EQUAL',
            value: { stringValue: params.uid },
          },
        },
        limit: 20,
      },
      token
    );
  } catch (err) {
    logServerError('device_push_subscriptions_query_failed', err, { uid: params.uid });
    return { configured: true, sentCount: 0, failedCount: 0 };
  }

  if (rows.length === 0) {
    return { configured: true, sentCount: 0, failedCount: 0 };
  }

  const exactMatches = rows.filter(
    (r) => typeof r.data?.deviceId === 'string' && r.data.deviceId === params.targetDeviceId
  );
  const targets = exactMatches.length > 0 ? exactMatches : rows;

  const body = JSON.stringify({
    ...params.payload,
    targetDeviceId: params.targetDeviceId,
    sentAtMs: Date.now(),
  });

  let sentCount = 0;
  let failedCount = 0;

  await Promise.all(
    targets.map(async (row) => {
      const endpoint = typeof row.data?.endpoint === 'string' ? row.data.endpoint : '';
      const p256dh = typeof row.data?.keys?.p256dh === 'string' ? row.data.keys.p256dh : '';
      const auth = typeof row.data?.keys?.auth === 'string' ? row.data.keys.auth : '';
      if (!endpoint || !p256dh || !auth) return;

      try {
        await webpush.sendNotification(
          { endpoint, keys: { p256dh, auth } },
          body,
          { TTL: 120, urgency: 'high' }
        );
        sentCount += 1;
      } catch (err: any) {
        failedCount += 1;
        const statusCode = Number(err?.statusCode || 0);
        if (statusCode === 404 || statusCode === 410) {
          void firestoreDeleteDoc(`push_subscriptions/${encodeURIComponent(row.id)}`, token).catch(
            () => {}
          );
        }
      }
    })
  );

  return { configured: true, sentCount, failedCount };
}
