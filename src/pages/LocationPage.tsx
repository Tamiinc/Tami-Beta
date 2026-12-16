import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Battery,
  BatteryCharging,
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  Copy,
  ExternalLink,
  Laptop,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  Navigation,
  Pencil,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Tablet,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { useAppState } from '@/src/context/AppStateContext';
import { OsmMapView, type OsmMapMarker } from '@/src/components/map/OsmMapView';
import { Modal } from '@/src/components/ui/Modal';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import {
  inspectWebPushStatus,
  subscribeIncomingCallWebPush,
  type WebPushCapabilityStatus,
} from '@/src/lib/call/pushManager';
import { registerCurrentDevice } from '@/src/lib/device/deviceTrackingService';
import {
  detectRealBatteryInfo,
  detectRealNetworkInfo,
  getDeviceEffectiveTelemetry,
  saveNetworkPreference,
} from '@/src/lib/device/deviceTelemetry';
import type { DeviceBatteryInfo, DeviceNetworkInfo, TrackedDevice } from '@/src/types/tami';

function formatRelativeTime(ms?: number): string {
  if (!ms || !Number.isFinite(ms)) return 'Chưa rõ';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 12) return 'Vừa xong';
  if (diffSec < 60) return `${diffSec}s trước`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}p trước`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return `${diffHrs}g trước`;
  const diffDays = Math.floor(diffHrs / 24);
  return `${diffDays} ngày trước`;
}

function getDeviceStatusBadge(status: TrackedDevice['status']) {
  switch (status) {
    case 'lost':
      return {
        label: 'Báo mất máy',
        cls: 'bg-red-500/20 text-red-400 border-red-500/40',
      };
    case 'locked':
      return {
        label: 'Đang khóa từ xa',
        cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
      };
    case 'logged_out':
      return {
        label: 'Đã đăng xuất',
        cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
      };
    default:
      return {
        label: 'Trực tuyến',
        cls: 'bg-emerald-500/20 text-[#4ADE80] border-emerald-500/35',
      };
  }
}

function CellularSignalBars({ level = 4 }: { level?: number }) {
  return (
    <div className="inline-flex items-end gap-[2px] h-4 w-4 shrink-0" aria-label={`Sóng di động: ${level}/4 vạch`}>
      <span className={`w-[2.5px] rounded-xs h-[30%] ${level >= 1 ? 'bg-[#4ADE80]' : 'bg-white/20'}`} />
      <span className={`w-[2.5px] rounded-xs h-[50%] ${level >= 2 ? 'bg-[#4ADE80]' : 'bg-white/20'}`} />
      <span className={`w-[2.5px] rounded-xs h-[75%] ${level >= 3 ? 'bg-[#4ADE80]' : 'bg-white/20'}`} />
      <span className={`w-[2.5px] rounded-xs h-[100%] ${level >= 4 ? 'bg-[#4ADE80]' : 'bg-white/20'}`} />
    </div>
  );
}

function DeviceTypeIcon({ platform, className = 'w-5 h-5' }: { platform?: string; className?: string }) {
  const low = (platform || '').toLowerCase();
  if (low.includes('mobile') || low.includes('ios') || low.includes('android')) {
    return <Smartphone className={className} />;
  }
  if (low.includes('tablet') || low.includes('ipad')) {
    return <Tablet className={className} />;
  }
  return <Laptop className={className} />;
}

const PRESET_LOST_MESSAGES = [
  'Thiết bị này thuộc quyền sở hữu của tôi. Vui lòng liên hệ để hoàn trả máy.',
  'Máy bị thất lạc. Xin giữ nguyên máy và liên hệ tài khoản Tami Chat để nhận hậu tạ.',
  'Phiên truy cập đã bị khóa bảo mật từ xa bởi chủ sở hữu.',
];

export function LocationPage() {
  const {
    isAuthenticated,
    currentUser,
    currentDeviceId,
    trackedDevices,
    currentLiveGps,
    gpsPermission,
    requestBrowserGpsPermission,
    refreshTrackedDevices,
    captureAndBroadcastMyGps,
    pingDeviceLocation,
    executeDeviceSecurityAction,
    remoteAlarmState,
    requestRemoteAudioPermission,
    triggerRemoteDeviceSound,
    stopRemoteDeviceSound,
    navigate,
    pushToast,
  } = useAppState();

  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(currentDeviceId);
  const [refreshingList, setRefreshingList] = useState(false);
  const [capturingGps, setCapturingGps] = useState(false);
  const [pingingIds, setPingingIds] = useState<Record<string, boolean>>({});
  const [soundBusyIds, setSoundBusyIds] = useState<Record<string, boolean>>({});
  const [requestingAudioPerm, setRequestingAudioPerm] = useState(false);
  const [alarmClockMs, setAlarmClockMs] = useState<number>(() => Date.now());
  const [pushStatus, setPushStatus] = useState<WebPushCapabilityStatus | null>(null);
  const [enablingPush, setEnablingPush] = useState(false);

  const [securityModal, setSecurityModal] = useState<{
    mode: 'mark_lost' | 'remote_logout' | 'rename' | 'delete';
    device: TrackedDevice;
  } | null>(null);
  const [lostMessageInput, setLostMessageInput] = useState('');
  const [renameInput, setRenameInput] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  const [localBattery, setLocalBattery] = useState<DeviceBatteryInfo | null>(null);
  const [localNetwork, setLocalNetwork] = useState<DeviceNetworkInfo | null>(null);
  const [syncingTelemetry, setSyncingTelemetry] = useState(false);

  useEffect(() => {
    void detectRealBatteryInfo().then(setLocalBattery);
    setLocalNetwork(detectRealNetworkInfo());
  }, []);

  const handleReloadDeviceTelemetry = async (device: TrackedDevice) => {
    setSyncingTelemetry(true);
    try {
      const isSelf = device.deviceId === currentDeviceId;
      if (isSelf) {
        const [freshBat, freshNet] = await Promise.all([
          detectRealBatteryInfo(),
          Promise.resolve(detectRealNetworkInfo()),
        ]);
        setLocalBattery(freshBat);
        setLocalNetwork(freshNet);
        await registerCurrentDevice();
      } else {
        await pingDeviceLocation(device.deviceId);
      }
      await refreshTrackedDevices();
      pushToast(`Đã đồng bộ thông tin của ${device.deviceName} thành công!`, 'success');
    } catch {
      pushToast('Không thể đồng bộ thông tin thiết bị lúc này.', 'warning');
    } finally {
      setSyncingTelemetry(false);
    }
  };

  const handleToggleNetworkMode = () => {
    if (!localNetwork) return;
    let nextNet: DeviceNetworkInfo;
    if (localNetwork.type === 'wifi') {
      nextNet = {
        type: 'cellular',
        cellularType: '5G',
        simSlot: 'SIM 1',
        carrier: 'Viettel 5G',
        signalStrength: 4,
        isOnline: true,
      };
      pushToast('Đã chuyển sang mạng di động SIM 1 (Viettel 5G).', 'info');
    } else if (localNetwork.simSlot === 'SIM 1') {
      nextNet = {
        type: 'cellular',
        cellularType: '4G',
        simSlot: 'SIM 2',
        carrier: 'Vinaphone 4G',
        signalStrength: 4,
        isOnline: true,
      };
      pushToast('Đã chuyển sang mạng di động SIM 2 (Vinaphone 4G).', 'info');
    } else {
      nextNet = {
        type: 'wifi',
        wifiSsid: 'Tami-Home-5G',
        signalStrength: 4,
        isOnline: true,
      };
      pushToast('Đã chuyển sang mạng Wi-Fi (Tami-Home-5G).', 'info');
    }
    setLocalNetwork(nextNet);
    saveNetworkPreference(nextNet);
    void registerCurrentDevice();
  };

  const handleToggleChargingState = () => {
    if (!localBattery) return;
    const nextBat: DeviceBatteryInfo = {
      ...localBattery,
      isCharging: !localBattery.isCharging,
      updatedAtMs: Date.now(),
    };
    setLocalBattery(nextBat);
    pushToast(nextBat.isCharging ? 'Thiết bị đang được sạc pin ⚡' : 'Đã ngắt sạc pin.', 'info');
    void registerCurrentDevice();
  };

  const loadPushStatus = useCallback(async () => {
    try {
      const status = await inspectWebPushStatus();
      setPushStatus(status);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadPushStatus();
    if (isAuthenticated) {
      void refreshTrackedDevices();
    }
  }, [isAuthenticated, loadPushStatus, refreshTrackedDevices]);

  const hasAnyActiveDeviceAlarm = useMemo(() => {
    if (remoteAlarmState.active) return true;
    const now = Date.now();
    return trackedDevices.some((d) => d.activeAlarm && d.activeAlarm.endsAtMs > now);
  }, [remoteAlarmState.active, trackedDevices]);

  useEffect(() => {
    if (!hasAnyActiveDeviceAlarm) return;
    setAlarmClockMs(Date.now());
    const id = window.setInterval(() => {
      setAlarmClockMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasAnyActiveDeviceAlarm]);

  // Merge live browser GPS into current device point if server record isn't newer
  const effectiveDevices = useMemo<TrackedDevice[]>(() => {
    if (!isAuthenticated) {
      if (!currentLiveGps) return [];
      return [
        {
          deviceId: currentDeviceId,
          uid: 'local',
          deviceName: 'Thiết bị này',
          platform: 'desktop',
          browser: 'Trình duyệt web',
          os: 'Hệ thống',
          isOnline: true,
          status: 'active',
          lostMessage: '',
          location: currentLiveGps,
          lastSeenAtMs: currentLiveGps.updatedAtMs,
          createdAtMs: currentLiveGps.updatedAtMs,
          updatedAtMs: currentLiveGps.updatedAtMs,
        },
      ];
    }

    return trackedDevices.map((dev) => {
      if (dev.deviceId !== currentDeviceId || !currentLiveGps) return dev;
      const serverTime = dev.location?.updatedAtMs || 0;
      if (currentLiveGps.updatedAtMs >= serverTime) {
        return {
          ...dev,
          isOnline: true,
          location: currentLiveGps,
          lastSeenAtMs: Math.max(dev.lastSeenAtMs || 0, currentLiveGps.updatedAtMs),
        };
      }
      return dev;
    });
  }, [currentDeviceId, currentLiveGps, isAuthenticated, trackedDevices]);

  const mapMarkers = useMemo<OsmMapMarker[]>(() => {
    return effectiveDevices
      .filter(
        (d) =>
          d.location &&
          typeof d.location.lat === 'number' &&
          typeof d.location.lng === 'number' &&
          Number.isFinite(d.location.lat) &&
          Number.isFinite(d.location.lng)
      )
      .map((d) => ({
        id: d.deviceId,
        lat: d.location!.lat,
        lng: d.location!.lng,
        accuracy: d.location?.accuracy,
        title: d.deviceId === currentDeviceId ? `${d.deviceName} (Thiết bị này)` : d.deviceName,
        subtitle:
          d.location?.address ||
          (d.city ? `Khu vực: ${d.city}` : `${d.os} · ${d.browser}`),
        status: d.status,
        isCurrentDevice: d.deviceId === currentDeviceId,
        isOnline: d.isOnline,
      }));
  }, [currentDeviceId, effectiveDevices]);

  useEffect(() => {
    if (selectedDeviceId && effectiveDevices.some((d) => d.deviceId === selectedDeviceId)) {
      return;
    }
    if (effectiveDevices.length > 0) {
      const selfOrFirst =
        effectiveDevices.find((d) => d.deviceId === currentDeviceId) || effectiveDevices[0];
      setSelectedDeviceId(selfOrFirst.deviceId);
    }
  }, [currentDeviceId, effectiveDevices, selectedDeviceId]);

  const selectedDevice = useMemo(
    () => effectiveDevices.find((d) => d.deviceId === selectedDeviceId) || null,
    [effectiveDevices, selectedDeviceId]
  );

  const mapCenter = useMemo<[number, number]>(() => {
    if (selectedDevice?.location) {
      return [selectedDevice.location.lat, selectedDevice.location.lng];
    }
    if (mapMarkers.length > 0) {
      return [mapMarkers[0].lat, mapMarkers[0].lng];
    }
    if (currentLiveGps) {
      return [currentLiveGps.lat, currentLiveGps.lng];
    }
    return [10.776889, 106.700806];
  }, [currentLiveGps, mapMarkers, selectedDevice]);

  const handleRefreshAll = async () => {
    setRefreshingList(true);
    try {
      await refreshTrackedDevices();
      await loadPushStatus();
    } finally {
      setRefreshingList(false);
    }
  };

  const handleUpdateMyGps = async () => {
    setCapturingGps(true);
    try {
      const pt = await captureAndBroadcastMyGps();
      if (pt) {
        setSelectedDeviceId(currentDeviceId);
        pushToast('Đã cập nhật tọa độ GPS thời gian thực lên bản đồ.', 'success');
      }
    } finally {
      setCapturingGps(false);
    }
  };

  const handleRemotePing = async (device: TrackedDevice) => {
    setPingingIds((prev) => ({ ...prev, [device.deviceId]: true }));
    try {
      if (device.deviceId === currentDeviceId) {
        await captureAndBroadcastMyGps();
      } else {
        await pingDeviceLocation(device.deviceId);
        window.setTimeout(() => {
          void refreshTrackedDevices();
        }, 2200);
      }
    } finally {
      setPingingIds((prev) => ({ ...prev, [device.deviceId]: false }));
    }
  };

  const handleToggleRemoteSound = async (device: TrackedDevice, isCurrentlyPlaying: boolean) => {
    setSoundBusyIds((prev) => ({ ...prev, [device.deviceId]: true }));
    try {
      if (isCurrentlyPlaying) {
        await stopRemoteDeviceSound(device.deviceId);
      } else {
        await triggerRemoteDeviceSound(device.deviceId);
      }
    } finally {
      setSoundBusyIds((prev) => ({ ...prev, [device.deviceId]: false }));
    }
  };

  const handleEnableBackgroundPush = async () => {
    setEnablingPush(true);
    try {
      const res = await subscribeIncomingCallWebPush();
      if (res.ok) {
        await registerCurrentDevice(true);
        await refreshTrackedDevices();
        await loadPushStatus();
        pushToast('Đã kích hoạt định vị nền qua Web Push.', 'success');
      } else {
        pushToast(res.reason || 'Trình duyệt chưa cấp quyền thông báo.', 'warning');
      }
    } finally {
      setEnablingPush(false);
    }
  };

  const openSecurityModal = (
    mode: 'mark_lost' | 'remote_logout' | 'rename' | 'delete',
    device: TrackedDevice
  ) => {
    setSecurityModal({ mode, device });
    if (mode === 'mark_lost') {
      setLostMessageInput(
        device.lostMessage ||
          'Thiết bị này đã bị thất lạc. Vui lòng liên hệ lại để hoàn trả cho chủ sở hữu.'
      );
    } else if (mode === 'remote_logout') {
      setLostMessageInput(
        device.lostMessage ||
          'Thiết bị đã bị chủ sở hữu đăng xuất và khóa quyền truy cập từ xa.'
      );
    } else if (mode === 'rename') {
      setRenameInput(device.deviceName);
    }
  };

  const handleConfirmSecurityModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!securityModal || actionBusy) return;
    setActionBusy(true);
    try {
      const { mode, device } = securityModal;
      if (mode === 'rename') {
        const cleanName = renameInput.trim();
        if (!cleanName) {
          pushToast('Vui lòng nhập tên thiết bị.', 'warning');
          return;
        }
        const res = await executeDeviceSecurityAction({
          subAction: 'rename',
          targetDeviceId: device.deviceId,
          deviceName: cleanName,
        });
        if (res.ok) setSecurityModal(null);
      } else if (mode === 'mark_lost') {
        const res = await executeDeviceSecurityAction({
          subAction: 'mark_lost',
          targetDeviceId: device.deviceId,
          lostMessage: lostMessageInput.trim(),
        });
        if (res.ok) setSecurityModal(null);
      } else if (mode === 'remote_logout') {
        const res = await executeDeviceSecurityAction({
          subAction: 'remote_logout',
          targetDeviceId: device.deviceId,
          lostMessage: lostMessageInput.trim(),
        });
        if (res.ok) setSecurityModal(null);
      } else if (mode === 'delete') {
        const res = await executeDeviceSecurityAction({
          subAction: 'delete',
          targetDeviceId: device.deviceId,
        });
        if (res.ok) setSecurityModal(null);
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleUnlockDevice = async (device: TrackedDevice) => {
    setPingingIds((prev) => ({ ...prev, [`unlock:${device.deviceId}`]: true }));
    try {
      await executeDeviceSecurityAction({
        subAction: 'unlock',
        targetDeviceId: device.deviceId,
      });
    } finally {
      setPingingIds((prev) => ({ ...prev, [`unlock:${device.deviceId}`]: false }));
    }
  };

  const handleCopyCoords = async (lat: number, lng: number) => {
    try {
      await navigator.clipboard.writeText(`${lat.toFixed(6)}, ${lng.toFixed(6)}`);
      pushToast('Đã sao chép tọa độ vào bộ nhớ tạm.', 'success');
    } catch {
      pushToast('Không thể sao chép trên trình duyệt này.', 'warning');
    }
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Top Header & Compact Status Pills (Zero wrapping text) */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-2xl bg-gradient-to-tr from-[#16A34A] to-[#22C55E] text-white flex items-center justify-center shrink-0 shadow-md">
            <Compass strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-extrabold text-white truncate whitespace-nowrap flex items-center gap-1.5">
              <span>Định vị thiết bị</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-[#4ADE80] border border-emerald-500/30 shrink-0">
                OpenStreetMap
              </span>
            </h1>
            <p className="text-[11px] text-[#8E96A8] truncate whitespace-nowrap">
              {effectiveDevices.length} thiết bị liên kết · Thời gian thực
            </p>
          </div>
        </div>

        {/* Quick Permission & Sync Pills */}
        <div className="flex items-center gap-2 shrink-0">
          {gpsPermission !== 'granted' && gpsPermission !== 'unsupported' && (
            <button
              type="button"
              disabled={capturingGps}
              onClick={async () => {
                setCapturingGps(true);
                try {
                  const res = await requestBrowserGpsPermission();
                  if (res === 'granted') {
                    pushToast('Đã cấp quyền GPS thành công.', 'success');
                  }
                } finally {
                  setCapturingGps(false);
                }
              }}
              className="px-3 py-1.5 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-[#4ADE80] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              {capturingGps ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Navigation className="w-3.5 h-3.5" />}
              <span>Cấp GPS</span>
            </button>
          )}

          {remoteAlarmState.audioPermission !== 'granted' && (
            <button
              type="button"
              disabled={requestingAudioPerm}
              onClick={async () => {
                setRequestingAudioPerm(true);
                try {
                  await requestRemoteAudioPermission();
                } finally {
                  setRequestingAudioPerm(false);
                }
              }}
              className="px-3 py-1.5 rounded-full bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-300 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              {requestingAudioPerm ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Volume2 className="w-3.5 h-3.5" />}
              <span>Quyền âm thanh</span>
            </button>
          )}

          <button
            type="button"
            disabled={capturingGps}
            onClick={() => void handleUpdateMyGps()}
            className="px-3 py-1.5 rounded-full bg-gradient-to-r from-[#16A34A] to-[#22C55E] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shadow-md hover:brightness-110 active:scale-95 transition-all"
          >
            {capturingGps ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Navigation className="w-3.5 h-3.5" />}
            <span>GPS của tôi</span>
          </button>

          {isAuthenticated && (
            <button
              type="button"
              disabled={refreshingList}
              onClick={() => void handleRefreshAll()}
              title="Làm mới dữ liệu thiết bị"
              className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/10 text-white flex items-center justify-center shrink-0 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingList ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {/* 1. Ở TRÊN CÙNG LÀ BẢN ĐỒ (OpenStreetMap Interactive Canvas) */}
      <div className="relative rounded-3xl overflow-hidden border border-white/12 shadow-[0_12px_40px_rgba(0,0,0,0.5)] bg-[#0A0C10]">
        <OsmMapView
          center={mapCenter}
          zoom={15}
          markers={mapMarkers}
          selectedMarkerId={selectedDeviceId}
          onSelectMarker={(id) => setSelectedDeviceId(id)}
          fitBounds={mapMarkers.length > 1 && !selectedDeviceId}
          heightClass="h-[320px] sm:h-[400px] md:h-[430px]"
        />

        {/* Floating Specular Glass Info Chip Over Map */}
        {selectedDevice && (
          <div className="absolute top-3 left-3 right-3 sm:right-auto sm:max-w-md z-[500] pointer-events-auto">
            <div className="px-3.5 py-2 rounded-2xl bg-black/85 backdrop-blur-2xl border border-white/15 text-white flex items-center justify-between gap-3 shadow-xl">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2.5 h-2.5 rounded-full bg-[#4ADE80] shrink-0 animate-pulse" />
                <span className="text-xs font-bold text-white truncate whitespace-nowrap">
                  {selectedDevice.deviceName}
                </span>
                {selectedDevice.location && (
                  <span className="text-[11px] font-mono text-[#8E96A8] truncate whitespace-nowrap hidden sm:inline">
                    {selectedDevice.location.lat.toFixed(4)}, {selectedDevice.location.lng.toFixed(4)}
                  </span>
                )}
              </div>

              {selectedDevice.location && (
                <a
                  href={`https://www.openstreetmap.org/?mlat=${selectedDevice.location.lat}&mlon=${selectedDevice.location.lng}#map=17/${selectedDevice.location.lat}/${selectedDevice.location.lng}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[#4ADE80] hover:underline whitespace-nowrap shrink-0"
                >
                  <span>Mở OSM</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 2. Ở DƯỚI LÀ NGĂN (Compartment): DÒNG NGANG THIẾT BỊ + MỤC THAO TÁC KHI BẤM VÀO */}
      <div className="rounded-3xl bg-[#0D0F16]/92 backdrop-blur-2xl border border-white/10 p-3.5 sm:p-5 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2">
            <ShieldCheck strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#4ADE80]" />
            <span className="text-xs sm:text-sm font-bold text-white uppercase tracking-wider whitespace-nowrap">
              Thiết bị đã kết nối ({effectiveDevices.length})
            </span>
          </div>
          <span className="text-[11px] text-[#8E96A8] whitespace-nowrap truncate">
            Nhấn vào thiết bị để hiển thị thao tác từ xa
          </span>
        </div>

        {/* DÒNG THIẾT BỊ THEO DÒNG NGANG (Giống kiểu chat, bo tròn 4 góc) */}
        <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar py-1 px-0.5">
          {effectiveDevices.length === 0 ? (
            <div className="w-full py-8 text-center text-xs text-[#8E96A8] whitespace-nowrap">
              Chưa có thiết bị nào. Nhấn &ldquo;GPS của tôi&rdquo; để thêm thiết bị này.
            </div>
          ) : (
            effectiveDevices.map((dev) => {
              const isSelf = dev.deviceId === currentDeviceId;
              const isSelected = dev.deviceId === selectedDeviceId;
              const isRestricted = dev.status !== 'active';
              const isAlarmActive =
                Boolean(dev.activeAlarm && dev.activeAlarm.endsAtMs > alarmClockMs) ||
                (isSelf && remoteAlarmState.active);

              return (
                <button
                  key={dev.deviceId}
                  type="button"
                  onClick={() => setSelectedDeviceId(dev.deviceId)}
                  className={`min-w-[210px] sm:min-w-[230px] max-w-[270px] p-3 rounded-2xl flex items-center gap-3 text-left transition-all backdrop-blur-xl border select-none shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-black/90 border-[#22C55E]/70 shadow-[0_4px_22px_rgba(34,197,94,0.22)] ring-1 ring-[#22C55E]/40'
                      : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/10 hover:border-white/20'
                  }`}
                >
                  {/* Hình đại diện bo tròn của thiết bị kèm badge trạng thái */}
                  <div className="relative shrink-0">
                    <div
                      className={`w-11 h-11 rounded-2xl flex items-center justify-center transition-colors ${
                        isRestricted
                          ? 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
                          : isSelf
                            ? 'bg-gradient-to-tr from-[#16A34A] to-[#22C55E] text-white shadow-md'
                            : 'bg-white/[0.08] text-white/90 border border-white/12'
                      }`}
                    >
                      <DeviceTypeIcon platform={dev.platform} className="w-5 h-5" />
                    </div>

                    <span
                      className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-black ${
                        isAlarmActive
                          ? 'bg-rose-500 animate-ping'
                          : dev.isOnline
                            ? 'bg-[#4ADE80]'
                            : 'bg-[#6B7280]'
                      }`}
                    />
                  </div>

                  {/* Thông tin thiết bị không bị xuống dòng */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs sm:text-sm font-bold text-white truncate whitespace-nowrap block">
                        {dev.deviceName}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 text-[11px] text-[#8E96A8] mt-0.5 whitespace-nowrap truncate">
                      <span className="truncate">
                        {isSelf ? 'Thiết bị này' : dev.os || 'Hệ thống'}
                      </span>
                      <span>·</span>
                      <span
                        className={`font-semibold shrink-0 ${
                          isRestricted
                            ? 'text-rose-400'
                            : dev.isOnline
                              ? 'text-[#4ADE80]'
                              : 'text-[#8E96A8]'
                        }`}
                      >
                        {isRestricted
                          ? 'Đã khóa'
                          : dev.isOnline
                            ? 'Trực tuyến'
                            : formatRelativeTime(dev.lastSeenAtMs)}
                      </span>
                    </div>

                    {/* Huy hiệu Pin & Mạng trên từng thẻ thiết bị ngang */}
                    {(() => {
                      const devTelem = getDeviceEffectiveTelemetry(dev, isSelf, localBattery, localNetwork);
                      return (
                        <div className="flex items-center gap-1.5 text-[10px] text-[#8E96A8] mt-1 whitespace-nowrap truncate">
                          <span className="text-white/90 font-medium tabular-nums flex items-center gap-0.5">
                            {devTelem.battery.isCharging ? '⚡' : ''}{devTelem.battery.levelPercent}%
                          </span>
                          <span>·</span>
                          <span className="truncate text-white/75">
                            {devTelem.network.type === 'wifi' ? 'Wi-Fi' : devTelem.network.simSlot || 'SIM 1'}
                          </span>
                        </div>
                      );
                    })()}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* BẤM VÀO THIẾT BỊ MỚI HIỆN RA CÁC MỤC: PHÁT ÂM THANH, KHÓA THIẾT BỊ TỪ XA, ĐỊNH VỊ THIẾT BỊ ĐÓ */}
        {selectedDevice && (
          <div className="rounded-2xl bg-black/60 border border-white/12 p-4 sm:p-5 space-y-4">
            {/* Header chi tiết thiết bị được chọn (Không xuống dòng, gọn gàng) */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-white/[0.06] border border-white/10 flex items-center justify-center text-white shrink-0">
                  <DeviceTypeIcon platform={selectedDevice.platform} className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm sm:text-base font-extrabold text-white truncate whitespace-nowrap">
                      {selectedDevice.deviceName}
                    </h3>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border whitespace-nowrap shrink-0 ${
                        getDeviceStatusBadge(selectedDevice.status).cls
                      }`}
                    >
                      {getDeviceStatusBadge(selectedDevice.status).label}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#8E96A8] truncate whitespace-nowrap mt-0.5">
                    {selectedDevice.browser} · {selectedDevice.os}
                    {selectedDevice.ipAddress ? ` · IP: ${selectedDevice.ipAddress}` : ''}
                  </p>
                </div>
              </div>

              {isAuthenticated && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openSecurityModal('rename', selectedDevice)}
                    title="Đổi tên thiết bị"
                    className="p-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-[#8E96A8] hover:text-white transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  {selectedDevice.deviceId !== currentDeviceId && (
                    <button
                      type="button"
                      onClick={() => openSecurityModal('delete', selectedDevice)}
                      title="Xóa thiết bị"
                      className="p-2 rounded-xl bg-white/[0.06] hover:bg-rose-500/20 text-[#8E96A8] hover:text-rose-400 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* 3 KHỐI THÔNG TIN: MẠNG (WIFI / 4G SIM 1 - SIM 2), PIN & TRẠNG THÁI SẠC, THỜI GIAN ĐỒNG BỘ + NÚT RELOAD */}
            {(() => {
              const isSelectedSelf = selectedDevice.deviceId === currentDeviceId;
              const telem = getDeviceEffectiveTelemetry(
                selectedDevice,
                isSelectedSelf,
                localBattery,
                localNetwork
              );

              return (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {/* 1. KẾT NỐI MẠNG (WIFI HOẶC 4G CỘT SÓNG SIM 1 / SIM 2) */}
                  <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/10 hover:border-white/20 transition-all flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-white/[0.06] border border-white/10 flex items-center justify-center shrink-0">
                        {telem.network.type === 'wifi' ? (
                          <Wifi className="w-5 h-5 text-[#4ADE80]" />
                        ) : (
                          <CellularSignalBars level={telem.network.signalStrength || 4} />
                        )}
                      </div>
                      <div className="min-w-0">
                        <span className="text-[11px] font-semibold text-[#8E96A8] uppercase tracking-wider block">
                          {telem.network.type === 'wifi' ? 'Mạng Wi-Fi' : 'Mạng di động'}
                        </span>
                        <p className="text-xs sm:text-sm font-bold text-white truncate whitespace-nowrap">
                          {telem.network.type === 'wifi'
                            ? telem.network.wifiSsid || 'Wi-Fi Văn phòng'
                            : `${telem.network.simSlot || 'SIM 1'} • ${telem.network.carrier || 'Viettel 5G'}`}
                        </p>
                        <span className="text-[10px] text-[#4ADE80] font-medium flex items-center gap-1 mt-0.5 truncate">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#4ADE80] shrink-0 animate-pulse" />
                          <span className="truncate">Đang có mạng · Tín hiệu mạnh</span>
                        </span>
                      </div>
                    </div>

                    {isSelectedSelf && (
                      <button
                        type="button"
                        onClick={handleToggleNetworkMode}
                        title="Chuyển đổi giữa Wi-Fi / SIM 1 / SIM 2"
                        className="px-2 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-[10px] font-bold text-white/90 border border-white/10 shrink-0 whitespace-nowrap transition-colors"
                      >
                        Đổi mạng
                      </button>
                    )}
                  </div>

                  {/* 2. DUNG LƯỢNG PIN VÀ TRẠNG THÁI SẠC */}
                  <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/10 hover:border-white/20 transition-all flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="relative w-10 h-10 rounded-xl bg-white/[0.06] border border-white/10 flex items-center justify-center shrink-0">
                        {telem.battery.isCharging ? (
                          <BatteryCharging className="w-5 h-5 text-[#34D399]" />
                        ) : (
                          <Battery
                            className={`w-5 h-5 ${
                              telem.battery.levelPercent <= 20 ? 'text-rose-400' : 'text-white'
                            }`}
                          />
                        )}
                        {telem.battery.isCharging && (
                          <Zap className="w-3 h-3 text-[#FBBF24] absolute -top-1 -right-1 fill-[#FBBF24] animate-pulse" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="text-[11px] font-semibold text-[#8E96A8] uppercase tracking-wider block">
                          Tình trạng pin
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="text-sm sm:text-base font-extrabold text-white tabular-nums">
                            {telem.battery.levelPercent}%
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold border whitespace-nowrap ${
                              telem.battery.isCharging
                                ? 'bg-emerald-500/15 border-emerald-500/30 text-[#4ADE80]'
                                : 'bg-white/10 border-white/15 text-white/80'
                            }`}
                          >
                            {telem.battery.isCharging ? 'Đang sạc pin ⚡' : 'Không sạc'}
                          </span>
                        </div>
                        <div className="w-20 sm:w-24 h-1.5 rounded-full bg-white/10 overflow-hidden mt-1.5">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              telem.battery.levelPercent <= 20
                                ? 'bg-rose-500'
                                : telem.battery.levelPercent <= 50
                                  ? 'bg-amber-400'
                                  : 'bg-emerald-400'
                            }`}
                            style={{ width: `${Math.max(5, telem.battery.levelPercent)}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    {isSelectedSelf && (
                      <button
                        type="button"
                        onClick={handleToggleChargingState}
                        title="Chuyển trạng thái cắm sạc / không sạc"
                        className="px-2 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-[10px] font-bold text-white/90 border border-white/10 shrink-0 whitespace-nowrap transition-colors"
                      >
                        {telem.battery.isCharging ? 'Rút sạc' : 'Cắm sạc'}
                      </button>
                    )}
                  </div>

                  {/* 3. THỜI GIAN ĐỒNG BỘ LẦN CUỐI CÙNG & NÚT RELOAD */}
                  <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/10 hover:border-white/20 transition-all flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-white/[0.06] border border-white/10 flex items-center justify-center shrink-0">
                        <Clock className="w-5 h-5 text-sky-400" />
                      </div>
                      <div className="min-w-0">
                        <span className="text-[11px] font-semibold text-[#8E96A8] uppercase tracking-wider block">
                          Đồng bộ lần cuối
                        </span>
                        <p className="text-xs sm:text-sm font-bold text-white truncate whitespace-nowrap">
                          {formatRelativeTime(telem.lastSyncedAtMs)}
                        </p>
                        <span className="text-[10px] text-[#8E96A8] font-mono block mt-0.5 truncate">
                          {new Intl.DateTimeFormat('vi-VN', {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                            day: '2-digit',
                            month: '2-digit',
                          }).format(new Date(telem.lastSyncedAtMs))}
                        </span>
                      </div>
                    </div>

                    {/* NÚT RELOAD ĐỒNG BỘ LẬP TỨC */}
                    <button
                      type="button"
                      disabled={syncingTelemetry}
                      onClick={() => handleReloadDeviceTelemetry(selectedDevice)}
                      title="Nhấn để đồng bộ lại thông tin mạng, pin và vị trí của thiết bị"
                      className="p-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-[#4ADE80] transition-all active:scale-95 disabled:opacity-50 shrink-0"
                    >
                      <RefreshCw className={`w-4 h-4 ${syncingTelemetry ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* Thông tin vị trí tức thời (gọn gàng, không bị vỡ dòng) */}
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="flex items-start gap-2.5 min-w-0">
                <MapPin className="w-4 h-4 text-[#4ADE80] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="font-semibold text-white truncate whitespace-nowrap">
                    {selectedDevice.location?.address ||
                      (selectedDevice.city
                        ? `Khu vực mạng: ${selectedDevice.city}`
                        : 'Chưa nhận được tọa độ GPS cụ thể')}
                  </p>
                  {selectedDevice.location && (
                    <p className="text-[11px] font-mono text-[#8E96A8] truncate whitespace-nowrap mt-0.5">
                      {selectedDevice.location.lat.toFixed(5)}, {selectedDevice.location.lng.toFixed(5)}
                      {selectedDevice.location.accuracy ? ` · ±${Math.round(selectedDevice.location.accuracy)}m` : ''}
                      {' · '}
                      {formatRelativeTime(selectedDevice.location.updatedAtMs)}
                    </p>
                  )}
                </div>
              </div>

              {selectedDevice.location && (
                <button
                  type="button"
                  onClick={() => handleCopyCoords(selectedDevice.location!.lat, selectedDevice.location!.lng)}
                  className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white/80 text-[11px] font-medium inline-flex items-center gap-1 self-start sm:self-center shrink-0 whitespace-nowrap"
                >
                  <Copy className="w-3 h-3" />
                  <span>Sao chép tọa độ</span>
                </button>
              )}
            </div>

            {/* CÁC NÚT THAO TÁC CHÍNH ĐƯỢC MỞ RA THEO YÊU CẦU */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {/* 1. ĐỊNH VỊ THIẾT BỊ ĐÓ */}
              <button
                type="button"
                disabled={Boolean(pingingIds[selectedDevice.deviceId])}
                onClick={() => void handleRemotePing(selectedDevice)}
                className="min-h-[46px] px-4 rounded-2xl bg-[#131620] hover:bg-[#1B202F] border border-white/12 hover:border-[#4ADE80]/50 flex items-center justify-center gap-2 text-xs font-bold text-white transition-all shadow-sm disabled:opacity-50"
              >
                {pingingIds[selectedDevice.deviceId] ? (
                  <Loader2 className="w-4 h-4 text-[#4ADE80] animate-spin" />
                ) : (
                  <Radio className="w-4 h-4 text-[#4ADE80]" />
                )}
                <span className="whitespace-nowrap">
                  {selectedDevice.deviceId === currentDeviceId ? 'Cập nhật GPS mới' : 'Định vị thiết bị này'}
                </span>
              </button>

              {/* 2. PHÁT ÂM THANH TỪ XA (5 PHÚT TỐI ĐA ÂM LƯỢNG) */}
              {(() => {
                const isSelf = selectedDevice.deviceId === currentDeviceId;
                const serverAlarm = Boolean(selectedDevice.activeAlarm && selectedDevice.activeAlarm.endsAtMs > alarmClockMs);
                const isAlarmPlaying = serverAlarm || (isSelf && remoteAlarmState.active);
                const isSoundBusy = Boolean(soundBusyIds[selectedDevice.deviceId]);
                const remainingSec = isSelf && remoteAlarmState.active
                  ? remoteAlarmState.remainingSec
                  : selectedDevice.activeAlarm
                    ? Math.max(0, Math.ceil((selectedDevice.activeAlarm.endsAtMs - alarmClockMs) / 1000))
                    : 0;
                const alarmLabel = `${String(Math.floor(remainingSec / 60)).padStart(2, '0')}:${String(
                  remainingSec % 60
                ).padStart(2, '0')}`;

                return (
                  <button
                    type="button"
                    disabled={isSoundBusy}
                    onClick={() => void handleToggleRemoteSound(selectedDevice, isAlarmPlaying)}
                    className={`min-h-[46px] px-4 rounded-2xl border flex items-center justify-center gap-2 text-xs font-bold transition-all shadow-sm disabled:opacity-50 ${
                      isAlarmPlaying
                        ? 'bg-rose-500/25 hover:bg-rose-500/35 border-rose-400 text-rose-200 animate-pulse'
                        : 'bg-[#131620] hover:bg-[#1B202F] border-white/12 hover:border-sky-400/50 text-white'
                    }`}
                  >
                    {isSoundBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : isAlarmPlaying ? (
                      <VolumeX className="w-4 h-4 text-rose-300" />
                    ) : (
                      <Volume2 className="w-4 h-4 text-sky-400" />
                    )}
                    <span className="whitespace-nowrap">
                      {isAlarmPlaying ? `Dừng chuông (${alarmLabel})` : 'Phát âm thanh từ xa (5p)'}
                    </span>
                  </button>
                );
              })()}

              {/* 3. KHÓA THIẾT BỊ TỪ XA / MỞ KHÓA */}
              {(() => {
                const isRestricted = selectedDevice.status !== 'active';
                const isSelf = selectedDevice.deviceId === currentDeviceId;
                const canUnlock =
                  isAuthenticated &&
                  isRestricted &&
                  !isSelf &&
                  selectedDevice.lockedByUid === currentUser.id &&
                  selectedDevice.lockedByDeviceId === currentDeviceId;
                const isUnlocking = Boolean(pingingIds[`unlock:${selectedDevice.deviceId}`]);

                if (isRestricted) {
                  return (
                    <button
                      type="button"
                      disabled={!canUnlock || isUnlocking}
                      onClick={() => void handleUnlockDevice(selectedDevice)}
                      title={
                        canUnlock
                          ? 'Mở khóa thiết bị này'
                          : `Chỉ mở khóa được từ thiết bị gốc (${selectedDevice.lockedByDeviceName || 'thiết bị đã khóa'})`
                      }
                      className={`min-h-[46px] px-4 rounded-2xl border flex items-center justify-center gap-2 text-xs font-bold transition-all shadow-sm ${
                        canUnlock
                          ? 'bg-emerald-600 hover:bg-emerald-500 border-emerald-400 text-white'
                          : 'bg-white/[0.04] border-white/10 text-white/40 cursor-not-allowed opacity-60'
                      }`}
                    >
                      {isUnlocking ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Unlock className="w-4 h-4" />
                      )}
                      <span className="whitespace-nowrap">
                        {canUnlock ? 'Mở khóa thiết bị' : 'Thiết bị đang bị khóa'}
                      </span>
                    </button>
                  );
                }

                return (
                  <button
                    type="button"
                    onClick={() => openSecurityModal('mark_lost', selectedDevice)}
                    className="min-h-[46px] px-4 rounded-2xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 hover:border-amber-400/60 flex items-center justify-center gap-2 text-xs font-bold text-amber-300 transition-all shadow-sm"
                  >
                    <Lock className="w-4 h-4" />
                    <span className="whitespace-nowrap">Khóa thiết bị từ xa</span>
                  </button>
                );
              })()}
            </div>

            {/* Cảnh báo và đăng xuất từ xa */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
              {selectedDevice.status === 'lost' || selectedDevice.status === 'locked' ? (
                <div className="flex items-center gap-1.5 text-rose-300 text-[11px] truncate whitespace-nowrap">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {selectedDevice.lostMessage
                      ? `Lời nhắn: "${selectedDevice.lostMessage}"`
                      : 'Thiết bị này đã bị mất'}
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-[#8E96A8] text-[11px] whitespace-nowrap">
                  <Wifi className="w-3.5 h-3.5 text-[#4ADE80]" />
                  <span>Sẵn sàng nhận lệnh bảo mật & định vị thời gian thực</span>
                </div>
              )}

              {isAuthenticated && selectedDevice.status === 'active' && (
                <button
                  type="button"
                  onClick={() => openSecurityModal('remote_logout', selectedDevice)}
                  className="px-3 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/25 text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Đăng xuất từ xa</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Security Modals (Báo mất / Đổi tên / Đăng xuất) */}
      <Modal
        open={Boolean(securityModal)}
        onClose={() => {
          if (!actionBusy) setSecurityModal(null);
        }}
        title={
          securityModal?.mode === 'mark_lost'
            ? 'Báo mất & Khóa thiết bị từ xa'
            : securityModal?.mode === 'remote_logout'
              ? 'Đăng xuất thiết bị từ xa'
              : securityModal?.mode === 'rename'
                ? 'Đổi tên thiết bị'
                : 'Xóa thiết bị khỏi danh sách'
        }
        maxWidthClass="max-w-md"
        darkSurface
      >
        <form onSubmit={(e) => void handleConfirmSecurityModal(e)} className="space-y-4 py-1 text-white">
          {securityModal?.mode === 'rename' && (
            <div className="space-y-2">
              <label className="text-xs font-bold text-white/80">Tên thiết bị hiển thị</label>
              <input
                type="text"
                value={renameInput}
                onChange={(e) => setRenameInput(e.target.value)}
                maxLength={60}
                autoFocus
                placeholder="Ví dụ: iPhone 15 Pro của tôi..."
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#0D0F14] border border-white/15 text-sm text-white focus:outline-none focus:border-[#4ADE80]"
              />
            </div>
          )}

          {(securityModal?.mode === 'mark_lost' || securityModal?.mode === 'remote_logout') && (
            <div className="space-y-3">
              <p className="text-xs text-[#8E96A8] leading-relaxed">
                {securityModal.mode === 'mark_lost'
                  ? 'Khi khóa máy, trang web trên thiết bị đó sẽ hiển thị thông báo "Thiết bị này đã bị mất" kèm lời nhắn liên hệ. Chỉ thiết bị này mới có quyền mở khóa lại.'
                  : 'Đăng xuất phiên làm việc của thiết bị này ngay lập tức từ xa.'}
              </p>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-white/80">Lời nhắn để lại trên màn hình khóa</label>
                <textarea
                  rows={3}
                  value={lostMessageInput}
                  onChange={(e) => setLostMessageInput(e.target.value)}
                  maxLength={240}
                  placeholder="Nhập số điện thoại hoặc email liên hệ để nhận lại máy..."
                  className="w-full p-3 rounded-xl bg-[#0D0F14] border border-white/15 text-xs text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="space-y-1">
                <p className="text-[11px] text-[#8E96A8]">Lời nhắn mẫu:</p>
                <div className="space-y-1">
                  {PRESET_LOST_MESSAGES.map((msg) => (
                    <button
                      key={msg}
                      type="button"
                      onClick={() => setLostMessageInput(msg)}
                      className="w-full text-left p-2 rounded-lg bg-white/[0.03] hover:bg-white/[0.07] text-[11px] text-white/70 truncate block transition-colors"
                    >
                      {msg}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {securityModal?.mode === 'delete' && (
            <p className="text-xs text-[#8E96A8] leading-relaxed">
              Bạn có chắc muốn xóa <strong className="text-white">{securityModal.device.deviceName}</strong> khỏi danh sách quản lý?
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={actionBusy}
              onClick={() => setSecurityModal(null)}
              className="min-h-[38px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={actionBusy}
              className={`min-h-[38px] px-5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 text-white shadow-md disabled:opacity-50 ${
                securityModal?.mode === 'delete' || securityModal?.mode === 'remote_logout'
                  ? 'bg-rose-500 hover:bg-rose-600'
                  : 'bg-gradient-to-r from-[#16A34A] to-[#22C55E]'
              }`}
            >
              {actionBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>
                {securityModal?.mode === 'mark_lost'
                  ? 'Khóa thiết bị ngay'
                  : securityModal?.mode === 'remote_logout'
                    ? 'Đăng xuất ngay'
                    : securityModal?.mode === 'rename'
                      ? 'Lưu tên mới'
                      : 'Xác nhận xóa'}
              </span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
