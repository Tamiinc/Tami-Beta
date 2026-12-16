/* Tami Chat Service Worker Push Handler (Imported by Workbox & fallback in dev) */

const TAMI_IDB_NAME = 'tami_device_db';
const TAMI_IDB_STORE = 'device_state';

function openTamiIdb() {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(TAMI_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(TAMI_IDB_STORE)) {
          db.createObjectStore(TAMI_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readIdbValue(key) {
  const db = await openTamiIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(TAMI_IDB_STORE, 'readonly');
      const req = tx.objectStore(TAMI_IDB_STORE).get(key);
      req.onsuccess = () => {
        db.close();
        resolve(req.result || null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function writeIdbValue(key, value) {
  const db = await openTamiIdb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(TAMI_IDB_STORE, 'readwrite');
      tx.objectStore(TAMI_IDB_STORE).put(value, key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function handleRemoteLocationPingPush(payload) {
  const meta = (await readIdbValue('device_meta')) || {};
  const lastLoc = (await readIdbValue('last_location')) || null;

  if (payload.targetDeviceId && meta.deviceId && payload.targetDeviceId !== meta.deviceId) {
    return;
  }

  // Wake any open window clients to perform fresh high-accuracy GPS capture immediately
  const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clientsList) {
    client.postMessage({
      type: 'TAMI_SW_LOCATION_PING',
      targetDeviceId: payload.targetDeviceId || meta.deviceId || '',
      requestedAtMs: payload.requestedAtMs || Date.now(),
    });
  }

  // Even when all tabs are closed, report last known GPS & online wake ping using signed swToken
  if (meta.uid && meta.deviceId && meta.swToken) {
    try {
      await fetch('/api/devices/sw-location', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-tami-sw-token': String(meta.swToken),
        },
        body: JSON.stringify({
          uid: meta.uid,
          deviceId: meta.deviceId,
          swToken: meta.swToken,
          ...(lastLoc && typeof lastLoc.lat === 'number' && typeof lastLoc.lng === 'number'
            ? {
                lat: lastLoc.lat,
                lng: lastLoc.lng,
                accuracy: lastLoc.accuracy,
                address: lastLoc.address,
              }
            : {}),
        }),
      });
    } catch {
      // Non-fatal network error while sleeping
    }
  }

  await self.registration.showNotification(payload.title || 'Tami Định vị', {
    body: payload.body || 'Thiết bị đang được định vị theo yêu cầu từ chủ sở hữu.',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: 'tami-device-ping',
    silent: true,
    data: {
      type: 'TAMI_DEVICE_LOCATION_PING',
      url: '/#/location',
    },
  });
}

async function handleRemoteDeviceLockPush(payload) {
  const meta = (await readIdbValue('device_meta')) || {};
  if (payload.targetDeviceId && meta.deviceId && payload.targetDeviceId !== meta.deviceId) {
    return;
  }

  const nextStatus = String(payload.status || 'lost');
  if (nextStatus === 'active') {
    await writeIdbValue('lock_tombstone', null);
  } else {
    await writeIdbValue('lock_tombstone', {
      deviceId: payload.deviceId || meta.deviceId || '',
      uid: payload.uid || meta.uid || '',
      status: nextStatus,
      lostMessage: payload.lostMessage || '',
      lockedByUid: payload.lockedByUid || null,
      lockedByDeviceId: payload.lockedByDeviceId || null,
      lockedByDeviceName: payload.lockedByDeviceName || null,
      lockedAtMs: payload.lockedAtMs || Date.now(),
      updatedAtMs: payload.updatedAtMs || Date.now(),
    });
  }

  const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clientsList) {
    client.postMessage({
      type: 'TAMI_SW_DEVICE_STATUS',
      status: nextStatus,
      lostMessage: payload.lostMessage || '',
      lockedByUid: payload.lockedByUid || null,
      lockedByDeviceId: payload.lockedByDeviceId || null,
      lockedByDeviceName: payload.lockedByDeviceName || null,
      updatedAtMs: payload.updatedAtMs || Date.now(),
    });
  }

  await self.registration.showNotification(
    nextStatus === 'active' ? 'Thiết bị đã được mở khóa' : 'Thiết bị này đã bị mất',
    {
      body:
        nextStatus === 'active'
          ? payload.body || 'Chủ sở hữu đã mở khóa thiết bị.'
          : payload.lostMessage || payload.body || 'Thiết bị này đã bị mất',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: 'tami-device-lock',
      renotify: true,
      requireInteraction: nextStatus !== 'active',
      data: {
        type: 'TAMI_DEVICE_LOCK_EVENT',
        status: nextStatus,
        url: '/#/location',
      },
    }
  );
}

async function handleRemotePlaySoundPush(payload) {
  const meta = (await readIdbValue('device_meta')) || {};
  if (payload.targetDeviceId && meta.deviceId && payload.targetDeviceId !== meta.deviceId) {
    return;
  }

  const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clientsList) {
    client.postMessage({
      type: 'TAMI_SW_PLAY_SOUND',
      targetDeviceId: payload.targetDeviceId || meta.deviceId || '',
      alarmId: payload.alarmId || '',
      startedAtMs: payload.startedAtMs || Date.now(),
      endsAtMs: payload.endsAtMs || Date.now() + 5 * 60 * 1000,
      triggeredByDeviceName: payload.triggeredByDeviceName || null,
    });
  }

  await self.registration.showNotification(
    payload.title || 'Đang tìm thiết bị · Phát chuông tối đa',
    {
      body:
        payload.body ||
        'Âm thanh chờ cuộc gọi đang được phát từ xa ở mức to nhất trong 5 phút.',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: 'tami-device-alarm',
      renotify: true,
      requireInteraction: true,
      vibrate: [650, 250, 650, 250, 650],
      data: {
        type: 'TAMI_DEVICE_PLAY_SOUND',
        url: '/#/location?remoteAlarm=1',
      },
    }
  );
}

async function handleRemoteStopSoundPush(payload) {
  const meta = (await readIdbValue('device_meta')) || {};
  if (payload.targetDeviceId && meta.deviceId && payload.targetDeviceId !== meta.deviceId) {
    return;
  }
  const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clientsList) {
    client.postMessage({
      type: 'TAMI_SW_STOP_SOUND',
      targetDeviceId: payload.targetDeviceId || meta.deviceId || '',
    });
  }
  const existing = await self.registration.getNotifications({ tag: 'tami-device-alarm' });
  for (const notif of existing) {
    notif.close();
  }
}

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { body: event.data.text() };
  }

  if (payload && payload.type === 'TAMI_DEVICE_LOCATION_PING') {
    event.waitUntil(handleRemoteLocationPingPush(payload));
    return;
  }

  if (payload && payload.type === 'TAMI_DEVICE_LOCK_EVENT') {
    event.waitUntil(handleRemoteDeviceLockPush(payload));
    return;
  }

  if (payload && payload.type === 'TAMI_DEVICE_PLAY_SOUND') {
    event.waitUntil(handleRemotePlaySoundPush(payload));
    return;
  }

  if (payload && payload.type === 'TAMI_DEVICE_STOP_SOUND') {
    event.waitUntil(handleRemoteStopSoundPush(payload));
    return;
  }

  if (payload && payload.type === 'TAMI_INCOMING_CALL' && payload.callId) {
    const title = payload.isVideo
      ? 'Cuộc gọi Video đến · Tami Chat'
      : 'Cuộc gọi Thoại đến · Tami Chat';
    const body = `${payload.callerName || 'Thành viên Tami'} đang gọi cho bạn`;
    const callId = String(payload.callId);

    event.waitUntil(
      self.registration.showNotification(title, {
        body,
        icon: payload.callerAvatar || '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: `tami-call-${callId}`,
        renotify: true,
        requireInteraction: true,
        vibrate: [500, 250, 500, 250, 500],
        data: {
          type: 'TAMI_INCOMING_CALL',
          callId,
          callerId: payload.callerId || '',
          isVideo: Boolean(payload.isVideo),
          sentAtMs: payload.sentAtMs || Date.now(),
        },
        actions: [
          { action: 'accept', title: 'Chấp nhận' },
          { action: 'reject', title: 'Từ chối' },
        ],
      })
    );
    return;
  }

  const fallbackTitle = payload.title || 'Tami Chat';
  event.waitUntil(
    self.registration.showNotification(fallbackTitle, {
      body: payload.body || 'Bạn có thông báo mới trên Tami Chat',
      icon: payload.icon || '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: payload.tag || 'tami-general',
      data: payload.data || {},
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  const notif = event.notification;
  const data = (notif && notif.data) || {};
  const action = event.action || 'open';
  notif.close();

  if (data.type !== 'TAMI_INCOMING_CALL' || !data.callId) {
    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsList) => {
        for (const client of clientsList) {
          if ('focus' in client) return client.focus();
        }
        if (self.clients.openWindow) return self.clients.openWindow(data.url || '/');
        return undefined;
      })
    );
    return;
  }

  const callId = encodeURIComponent(String(data.callId));
  const targetUrl = `/#/calls?incomingCallId=${callId}&action=${encodeURIComponent(action)}`;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clientsList) => {
      for (const client of clientsList) {
        if (client.url && client.url.startsWith(self.location.origin)) {
          client.postMessage({
            type: 'TAMI_CALL_NOTIFICATION_ACTION',
            callId: String(data.callId),
            action,
          });
          if ('focus' in client) {
            return client.focus();
          }
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
