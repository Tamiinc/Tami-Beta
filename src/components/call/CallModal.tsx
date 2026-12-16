import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Headphones,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MoreHorizontal,
  RefreshCw,
  Sparkles,
  Speaker,
  Users,
  VideoOff,
  Volume1,
  Volume2,
} from 'lucide-react';
import {
  Room,
  RoomEvent,
  Track,
  VideoPresets,
  type RemoteParticipant,
  type RemoteTrack,
} from 'livekit-client';
import { Avatar } from '@/src/components/ui/Avatar';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import { IOSToggleSwitch } from '@/src/components/ui/IOSToggleSwitch';
import { SolidPhoneSvgIcon, SolidVideoSvgIcon } from '@/src/components/ui/TamiIcons';
import {
  CALL_RING_TIMEOUT_MS,
  checkServerCallAvailability,
  fetchLiveKitToken,
  recordCallHistory,
  subscribeCallSession,
  updateCallStatus,
  type CallSession,
  type CallStatus,
} from '@/src/lib/firebase/callService';
import { sendFirestoreMessage } from '@/src/lib/firebase/chatService';
import { callSignalingClient } from '@/src/lib/call/signalingClient';
import {
  VIDEO_CALL_CONSTRAINTS,
  WebRtcCallSession,
  type WebRtcRouteKind,
} from '@/src/lib/call/webrtcManager';
import {
  isResolutionHd,
  startRoomNetworkMonitor,
  type CallNetworkHealth,
  type NetworkEvaluationResult,
} from '@/src/lib/call/networkMonitor';
import {
  callAudioManager,
  type AudioOutputCapabilityReport,
} from '@/src/lib/audio/callAudioManager';
import { useAppState } from '@/src/context/AppStateContext';
import { useLanguage } from '@/src/context/LanguageContext';

const RING_TIMEOUT_MS = CALL_RING_TIMEOUT_MS; // 120,000 ms (2 minutes)
const RING_TIMEOUT_SEC = Math.round(RING_TIMEOUT_MS / 1000);

type PipCorner = 'top-right' | 'bottom-right' | 'top-left' | 'bottom-left';
type CameraPermissionState = 'idle' | 'requesting' | 'granted' | 'denied' | 'unavailable';

export interface CallModalProps {
  call: CallSession;
  onClose: () => void;
  diagnosticOverride?: {
    status?: CallStatus;
    durationSec?: number;
    remainingRingSec?: number;
    networkHealth?: CallNetworkHealth;
    networkAffectedTarget?: 'remote' | 'local' | null;
    localCamActive?: boolean;
    remoteCamActive?: boolean;
    calleeOfflineHint?: boolean;
    skipSideEffects?: boolean;
  };
}

/**
 * Custom End-Call / Decline downward-facing handset icon WITHOUT any slash.
 */
function EndCallHandsetIcon({ className = 'w-8 h-8' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M22.58 14.37c-.65-.61-1.93-1.45-3.42-2.16-1.98-.94-4.53-1.46-7.16-1.46s-5.18.52-7.16 1.46c-1.49.71-2.77 1.55-3.42 2.16-.51.48-.68 1.24-.41 1.89l.77 1.85c.29.7 1.04 1.07 1.77.89l2.92-.73c.68-.17 1.15-.79 1.15-1.49v-1.96c1.38-.42 2.86-.64 4.38-.64s3 .22 4.38.64v1.96c0 .7.47 1.32 1.15 1.49l2.92.73c.73.18 1.48-.19 1.77-.89l.77-1.85c.27-.65.1-1.41-.41-1.89z" />
    </svg>
  );
}

interface CallPressButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'end';
}

function CallPressButton({
  variant = 'default',
  className = '',
  onKeyDown,
  onKeyUp,
  onBlur,
  children,
  ...props
}: CallPressButtonProps) {
  const [pressed, setPressed] = useState(false);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if ((e.key === ' ' || e.key === 'Enter') && !props.disabled) {
      setPressed(true);
    }
    onKeyDown?.(e);
  };

  const handleKeyUp = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === ' ' || e.key === 'Enter') {
      setPressed(false);
    }
    onKeyUp?.(e);
  };

  const handleBlur = (e: React.FocusEvent<HTMLButtonElement>) => {
    setPressed(false);
    onBlur?.(e);
  };

  return (
    <button
      {...props}
      data-pressed={pressed ? 'true' : undefined}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onBlur={handleBlur}
      className={`tami-call-btn ${variant === 'end' ? 'tami-call-btn-end' : ''} ${className}`}
    >
      {children}
    </button>
  );
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function CallModal({ call, onClose, diagnosticOverride }: CallModalProps) {
  const { currentUser, startCall, pushToast, resolveDisplayName } = useAppState();
  const { dict } = useLanguage();
  const isCaller = call.callerId === currentUser.id;
  const peerId = isCaller ? call.calleeId : call.callerId;
  const rawPeerName = isCaller ? call.calleeName : call.callerName;
  const peerName = resolveDisplayName(peerId, rawPeerName);
  const peerAvatar = isCaller ? call.calleeAvatar : call.callerAvatar;

  const [callState, setCallState] = useState<CallSession>(call);
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(!call.isVideo);
  const [speakerOn, setSpeakerOn] = useState(true);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraPermissionState, setCameraPermissionState] = useState<CameraPermissionState>(
    call.isVideo ? 'idle' : 'idle'
  );
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [screenSharing, setScreenSharing] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showParticipants, setShowParticipants] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [skinSmoothing, setSkinSmoothing] = useState(false);
  const [audioCapability, setAudioCapability] = useState<AudioOutputCapabilityReport>({
    sinkIdSupported:
      typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype,
    devices: [],
    hasDistinctOutputs: false,
    hasDedicatedEarpiece: false,
    limitationReason: null,
  });
  const [selectedAudioOutputId, setSelectedAudioOutputId] = useState<string>('default');
  const [outputNotice, setOutputNotice] = useState<string | null>(null);
  const [pipCorner, setPipCorner] = useState<PipCorner>('top-right');
  const [remoteParticipants, setRemoteParticipants] = useState<RemoteParticipant[]>([]);
  const [durationSec, setDurationSec] = useState(diagnosticOverride?.durationSec ?? 0);
  const [remainingRingSec, setRemainingRingSec] = useState(
    diagnosticOverride?.remainingRingSec ?? RING_TIMEOUT_SEC
  );
  const [calleeOfflineHint, setCalleeOfflineHint] = useState(
    diagnosticOverride?.calleeOfflineHint ?? false
  );
  const [acceptedOnOtherDevice, setAcceptedOnOtherDevice] = useState(false);
  const [networkState, setNetworkState] = useState<NetworkEvaluationResult>({
    health: diagnosticOverride?.networkHealth ?? 'good',
    affectedTarget: diagnosticOverride?.networkAffectedTarget ?? null,
    metrics: null,
  });
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [webrtcRemoteHasVideo, setWebrtcRemoteHasVideo] = useState(false);
  const [webrtcRoute, setWebrtcRoute] = useState<WebRtcRouteKind>('checking');
  const [remoteVideoResolution, setRemoteVideoResolution] = useState<{
    width: number;
    height: number;
  } | null>(null);

  const modalRootRef = useRef<HTMLDivElement | null>(null);
  const roomRef = useRef<Room | null>(null);
  const webrtcRef = useRef<WebRtcCallSession | null>(null);
  const networkCleanupRef = useRef<(() => void) | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const localPreviewStreamRef = useRef<MediaStream | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteMediaStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioContainerRef = useRef<HTMLDivElement | null>(null);
  const connectedStartedRef = useRef<number | null>(null);
  const ringStartedAtRef = useRef<number>(
    typeof call.createdAtMs === 'number'
      ? call.createdAtMs
      : typeof call.createdAt === 'number'
        ? call.createdAt
        : Date.now()
  );
  const hasConnectedMediaRef = useRef(false);
  const acceptedLocallyRef = useRef(call.status === 'accepted');
  const isTerminatedOrUnmountedRef = useRef(false);
  const historyRecordedRef = useRef(false);
  const callEventSentRef = useRef(false);
  const terminalCuePlayedRef = useRef(false);
  const micMutedRef = useRef(micMuted);
  const camOffRef = useRef(camOff);
  const facingModeRef = useRef(facingMode);
  const speakerOnRef = useRef(speakerOn);

  useEffect(() => {
    micMutedRef.current = micMuted;
  }, [micMuted]);

  useEffect(() => {
    camOffRef.current = camOff;
  }, [camOff]);

  useEffect(() => {
    facingModeRef.current = facingMode;
  }, [facingMode]);

  useEffect(() => {
    speakerOnRef.current = speakerOn;
  }, [speakerOn]);

  const status: CallStatus = diagnosticOverride?.status ?? callState.status;
  const latestStatusRef = useRef<CallStatus>(status);
  latestStatusRef.current = status;

  // Keep diagnostic override synced cleanly when mounted in verification harness
  useEffect(() => {
    if (!diagnosticOverride) return;
    if (typeof diagnosticOverride.durationSec === 'number') {
      setDurationSec(diagnosticOverride.durationSec);
    }
    if (typeof diagnosticOverride.remainingRingSec === 'number') {
      setRemainingRingSec(diagnosticOverride.remainingRingSec);
    }
    if (diagnosticOverride.networkHealth) {
      setNetworkState({
        health: diagnosticOverride.networkHealth,
        affectedTarget: diagnosticOverride.networkAffectedTarget ?? 'remote',
        metrics: null,
      });
    }
    if (typeof diagnosticOverride.calleeOfflineHint === 'boolean') {
      setCalleeOfflineHint(diagnosticOverride.calleeOfflineHint);
    }
  }, [
    diagnosticOverride?.status,
    diagnosticOverride?.durationSec,
    diagnosticOverride?.remainingRingSec,
    diagnosticOverride?.networkHealth,
    diagnosticOverride?.networkAffectedTarget,
    diagnosticOverride?.calleeOfflineHint,
  ]);

  const stopLocalPreviewStream = useCallback(() => {
    const stream = localPreviewStreamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      localPreviewStreamRef.current = null;
    }
    if (localVideoRef.current && localVideoRef.current.srcObject === stream) {
      localVideoRef.current.srcObject = null;
    }
  }, []);

  const clearRemoteAudioElements = useCallback(() => {
    if (!remoteAudioContainerRef.current) return;
    const audioEls = Array.from(remoteAudioContainerRef.current.querySelectorAll('audio'));
    audioEls.forEach((el) => {
      try {
        el.pause();
        el.srcObject = null;
        el.remove();
      } catch {
        // Ignore cleanup errors
      }
    });
  }, []);

  const disconnectRoomAndTracks = useCallback(() => {
    stopLocalPreviewStream();
    if (networkCleanupRef.current) {
      networkCleanupRef.current();
      networkCleanupRef.current = null;
    }
    if (webrtcRef.current) {
      try {
        webrtcRef.current.cleanup();
      } catch {}
      webrtcRef.current = null;
    }
    const activeRoom = roomRef.current;
    if (activeRoom) {
      try {
        activeRoom.localParticipant.getTrackPublications().forEach((pub) => {
          pub.track?.detach();
          pub.track?.stop();
        });
        activeRoom.disconnect();
      } catch {
        // Ignore cleanup errors
      }
      roomRef.current = null;
    }
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }
    clearRemoteAudioElements();
  }, [clearRemoteAudioElements, stopLocalPreviewStream]);

  const requestLocalCameraPreview = useCallback(
    async (mode: 'user' | 'environment'): Promise<MediaStream | null> => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraPermissionState('unavailable');
        setCameraError('Trình duyệt trên thiết bị này không hỗ trợ truy cập camera.');
        setCamOff(true);
        return null;
      }

      setCameraPermissionState('requesting');
      setCameraError(null);

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: mode },
              width: VIDEO_CALL_CONSTRAINTS.width,
              height: VIDEO_CALL_CONSTRAINTS.height,
              frameRate: VIDEO_CALL_CONSTRAINTS.frameRate,
            },
            audio: false,
          });
        } catch (primaryErr: any) {
          const primaryName = String(primaryErr?.name || '');
          if (
            primaryName === 'OverconstrainedError' ||
            primaryName === 'ConstraintNotSatisfiedError' ||
            primaryName === 'AbortError' ||
            primaryName === 'NotReadableError' ||
            primaryName === 'TrackStartError'
          ) {
            await new Promise((r) => window.setTimeout(r, 280));
            stream = await navigator.mediaDevices.getUserMedia({
              video: true,
              audio: false,
            });
          } else {
            throw primaryErr;
          }
        }

        if (isTerminatedOrUnmountedRef.current || camOffRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return null;
        }

        stopLocalPreviewStream();
        localPreviewStreamRef.current = stream;
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
          void localVideoRef.current.play().catch(() => {});
        }
        setCameraPermissionState('granted');
        setCameraError(null);
        return stream;
      } catch (err: any) {
        const name = String(err?.name || '');
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraPermissionState('denied');
          setCameraError(
            'Bạn chưa cấp quyền Camera. Hãy cho phép quyền camera trong trình duyệt rồi nhấn Thử lại.'
          );
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setCameraPermissionState('unavailable');
          setCameraError('Không tìm thấy thiết bị camera trên máy này.');
        } else {
          setCameraPermissionState('unavailable');
          setCameraError(
            'Không thể khởi động camera. Thiết bị có thể đang được dùng bởi ứng dụng hoặc tab khác.'
          );
        }
        setCamOff(true);
        return null;
      }
    },
    [stopLocalPreviewStream]
  );

  // Reset per-call state when call ID changes
  useEffect(() => {
    if (diagnosticOverride?.skipSideEffects) return;
    hasConnectedMediaRef.current = false;
    acceptedLocallyRef.current = call.status === 'accepted';
    isTerminatedOrUnmountedRef.current = false;
    historyRecordedRef.current = false;
    callEventSentRef.current = false;
    terminalCuePlayedRef.current = false;
    connectedStartedRef.current = null;
    ringStartedAtRef.current =
      typeof call.createdAtMs === 'number'
        ? call.createdAtMs
        : typeof call.createdAt === 'number'
          ? call.createdAt
          : Date.now();
    setRemainingRingSec(RING_TIMEOUT_SEC);
    setAcceptedOnOtherDevice(false);
    setCameraError(null);
    setErrorBanner(null);
    setWebrtcRemoteHasVideo(false);
    setWebrtcRoute('checking');
    setRemoteVideoResolution(null);
    setNetworkState({ health: 'good', affectedTarget: null, metrics: null });
    setCallState(call);
    setCamOff(!call.isVideo);

    void callSignalingClient.joinCall(call.id);
    if (!isCaller && call.status === 'accepted') {
      acceptedLocallyRef.current = true;
      void callSignalingClient.acceptCall(call.id);
      void updateCallStatus(call.id, 'connecting', { acceptedAtMs: Date.now() });
    }
  }, [call.id, call.isVideo, isCaller, diagnosticOverride?.skipSideEffects]);

  // Request camera permission explicitly BEFORE rendering video feed for video calls
  useEffect(() => {
    if (diagnosticOverride?.skipSideEffects) return;
    if (!call.isVideo || camOff) return;
    if (hasConnectedMediaRef.current || roomRef.current || webrtcRef.current) return;
    if (
      isCaller ||
      acceptedLocallyRef.current ||
      status === 'accepted' ||
      status === 'connecting' ||
      status === 'connected'
    ) {
      void requestLocalCameraPreview(facingModeRef.current);
    }
  }, [
    call.id,
    call.isVideo,
    camOff,
    isCaller,
    status,
    requestLocalCameraPreview,
    diagnosticOverride?.skipSideEffects,
  ]);

  // Authoritative server check for callee availability (NEVER guess unavailable from no-answer!)
  useEffect(() => {
    if (diagnosticOverride?.skipSideEffects || !isCaller || !peerId || call.isGroup) return;
    if (status !== 'initiating') return;

    let active = true;

    // Fast check: resolves immediately without waiting
    void (async () => {
      if (!active || isTerminatedOrUnmountedRef.current) return;
      const serverCheck = await checkServerCallAvailability(peerId);
      if (!active || isTerminatedOrUnmountedRef.current || !serverCheck) return;

      if (serverCheck.availability === 'busy') {
        setCalleeOfflineHint(false);
        await updateCallStatus(call.id, 'busy', { endedAtMs: Date.now() });
        return;
      }

      if (serverCheck.availability === 'unavailable') {
        setCalleeOfflineHint(true);
        if (latestStatusRef.current === 'initiating') {
          await updateCallStatus(call.id, 'unavailable');
        }
      } else if (serverCheck.availability === 'online') {
        setCalleeOfflineHint(false);
        if (latestStatusRef.current === 'initiating') {
          await updateCallStatus(call.id, 'ringing', { ringingAtMs: Date.now() });
        }
      }
    })();

    // Safety fallback: if handshake is still in `initiating` after 2000ms, default to ringing so caller is never stranded
    const fallbackTimer = window.setTimeout(async () => {
      if (!active || isTerminatedOrUnmountedRef.current) return;
      if (latestStatusRef.current === 'initiating') {
        setCalleeOfflineHint(false);
        await updateCallStatus(call.id, 'ringing', { ringingAtMs: Date.now() });
      }
    }, 2000);

    return () => {
      active = false;
      window.clearTimeout(fallbackTimer);
    };
  }, [
    isCaller,
    peerId,
    call.id,
    call.isGroup,
    status,
    diagnosticOverride?.skipSideEffects,
  ]);

  // Enumerate real audio output capabilities & listen for Bluetooth/headphone device changes
  const refreshAudioOutputs = useCallback(async () => {
    const report = await callAudioManager.inspectAudioOutputCapabilities();
    setAudioCapability(report);
    return report;
  }, []);

  useEffect(() => {
    void refreshAudioOutputs();
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!md?.addEventListener) return;
    const onDeviceChange = () => void refreshAudioOutputs();
    md.addEventListener('devicechange', onDeviceChange);
    return () => md.removeEventListener('devicechange', onDeviceChange);
  }, [refreshAudioOutputs]);

  // Apply speaker / earpiece routing consistently whenever toggle or device changes (NEVER muting)
  const syncAudioRouting = useCallback(
    async (nextSpeakerOn: boolean, deviceId?: string, showNoticeOnLimitation = false) => {
      const containerEls = remoteAudioContainerRef.current
        ? (Array.from(remoteAudioContainerRef.current.querySelectorAll('audio')) as HTMLAudioElement[])
        : [];
      const result = await callAudioManager.applyOutputRouting({
        speakerOn: nextSpeakerOn,
        preferredDeviceId: deviceId ?? selectedAudioOutputId,
        extraAudioElements: containerEls,
      });

      if (
        result.appliedSinkId &&
        roomRef.current &&
        typeof roomRef.current.switchActiveDevice === 'function'
      ) {
        await roomRef.current
          .switchActiveDevice('audiooutput', result.appliedSinkId, true)
          .catch(() => {});
      }

      if (result.limitationReason && !nextSpeakerOn) {
        setOutputNotice(result.limitationReason);
        if (showNoticeOnLimitation) {
          pushToast(result.limitationReason, 'info');
        }
      } else {
        setOutputNotice(null);
      }
      return result;
    },
    [pushToast, selectedAudioOutputId]
  );

  // Subscribe to real-time call status updates in Firestore AND instant Socket.IO events
  useEffect(() => {
    if (diagnosticOverride?.skipSideEffects) return;
    const unsubFirestore = subscribeCallSession(call.id, (updated) => {
      if (!updated) return;
      if (
        !isCaller &&
        !acceptedLocallyRef.current &&
        (updated.status === 'accepted' ||
          updated.status === 'connecting' ||
          updated.status === 'connected')
      ) {
        isTerminatedOrUnmountedRef.current = true;
        callAudioManager.stopAll();
        setAcceptedOnOtherDevice(true);
        setCallState(updated);
        window.setTimeout(() => {
          onClose();
        }, 1800);
        return;
      }
      setCallState((prev) => ({ ...prev, ...updated }));
    });

    const unsubRinging = callSignalingClient.on('call:ringing', (evt) => {
      if (evt.callId !== call.id) return;
      setCalleeOfflineHint(false);
      setCallState((prev) =>
        prev.status === 'initiating' || prev.status === 'unavailable'
          ? { ...prev, status: 'ringing', ringingAtMs: evt.ringingAtMs }
          : prev
      );
    });

    const unsubAccepted = callSignalingClient.on('call:accepted', (evt) => {
      if (evt.callId !== call.id) return;
      if (!isCaller && !acceptedLocallyRef.current) {
        isTerminatedOrUnmountedRef.current = true;
        callAudioManager.stopAll();
        setAcceptedOnOtherDevice(true);
        window.setTimeout(() => onClose(), 1800);
        return;
      }
      setCallState((prev) =>
        prev.status === 'connected'
          ? prev
          : { ...prev, status: 'connecting', acceptedAtMs: evt.acceptedAtMs }
      );
    });

    const unsubRejected = callSignalingClient.on('call:rejected', (evt) => {
      if (evt.callId !== call.id) return;
      setCallState((prev) => ({ ...prev, status: 'rejected', endedAtMs: evt.endedAtMs }));
    });

    const unsubCancelled = callSignalingClient.on('call:cancelled', (evt) => {
      if (evt.callId !== call.id) return;
      setCallState((prev) => ({ ...prev, status: 'missed', endedAtMs: evt.endedAtMs }));
    });

    const unsubEnded = callSignalingClient.on('call:ended', (evt) => {
      if (evt.callId !== call.id) return;
      setCallState((prev) => ({
        ...prev,
        status: evt.status || 'ended',
        endedAtMs: evt.endedAtMs,
        durationSeconds: evt.durationSeconds ?? prev.durationSeconds,
      }));
    });

    const unsubState = callSignalingClient.on('call:state', (evt) => {
      if (evt.callId !== call.id) return;
      setCallState((prev) => ({
        ...prev,
        status: evt.status,
        connectedAtMs: evt.connectedAtMs ?? prev.connectedAtMs,
        failureReason: evt.failureReason ?? prev.failureReason,
      }));
    });

    return () => {
      unsubFirestore();
      unsubRinging();
      unsubAccepted();
      unsubRejected();
      unsubCancelled();
      unsubEnded();
      unsubState();
    };
  }, [call.id, isCaller, onClose, diagnosticOverride?.skipSideEffects]);

  // Listen for autoplay block warnings from CallAudioManager
  useEffect(() => {
    if (diagnosticOverride?.skipSideEffects) return;
    callAudioManager.onAutoplayBlockedChange((blocked) => {
      setAutoplayBlocked(blocked);
    });
    return () => {
      callAudioManager.onAutoplayBlockedChange(null);
      callAudioManager.stopAll();
    };
  }, [diagnosticOverride?.skipSideEffects]);

  // Strict Call State Audio Matrix + 6 distinct status cues (zero overlap, immediate stop on transition)
  useEffect(() => {
    if (diagnosticOverride?.skipSideEffects) return;

    if (isCaller) {
      if (status === 'initiating' || status === 'ringing' || status === 'unavailable') {
        callAudioManager.playCallerWaitingChime();
        return;
      }
      if (status === 'busy' && !terminalCuePlayedRef.current) {
        terminalCuePlayedRef.current = true;
        callAudioManager.playBusyTone();
        return;
      }
      if (status === 'rejected' && !terminalCuePlayedRef.current) {
        terminalCuePlayedRef.current = true;
        callAudioManager.playRejectedTone();
        return;
      }
      if (status === 'missed' && !terminalCuePlayedRef.current) {
        terminalCuePlayedRef.current = true;
        callAudioManager.playMissedTone();
        return;
      }
      if (status === 'failed' && !terminalCuePlayedRef.current) {
        terminalCuePlayedRef.current = true;
        callAudioManager.playFailedTone();
        return;
      }
      if (status === 'ended' && !terminalCuePlayedRef.current) {
        terminalCuePlayedRef.current = true;
        callAudioManager.playEndedTone();
        return;
      }
      callAudioManager.stopAll();
      return;
    }

    // Callee side: ringtone + vibration loop while awaiting answer
    if (status === 'ringing' || status === 'initiating' || status === 'unavailable') {
      void callAudioManager.playIncomingRing();
      return;
    }
    if (status === 'ended' && !terminalCuePlayedRef.current) {
      terminalCuePlayedRef.current = true;
      callAudioManager.playEndedTone();
      return;
    }
    if (status === 'failed' && !terminalCuePlayedRef.current) {
      terminalCuePlayedRef.current = true;
      callAudioManager.playFailedTone();
      return;
    }

    callAudioManager.stopAll();
  }, [status, isCaller, diagnosticOverride?.skipSideEffects]);

  // 2-minute (120 seconds) unanswered timeout: automatically marks call as missed if peer never answers
  useEffect(() => {
    if (diagnosticOverride?.skipSideEffects) return;
    if (!isCaller || (status !== 'ringing' && status !== 'initiating' && status !== 'unavailable')) {
      return;
    }

    const remainingTotalMs = Math.max(
      0,
      RING_TIMEOUT_MS - (Date.now() - ringStartedAtRef.current)
    );
    const timeout = window.setTimeout(async () => {
      await updateCallStatus(call.id, 'missed', { endedAtMs: Date.now() });
    }, remainingTotalMs);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [isCaller, status, call.id, diagnosticOverride?.skipSideEffects]);

  // Real call duration counter ONLY after LiveKit Room is connected
  useEffect(() => {
    if (diagnosticOverride?.skipSideEffects) return;
    if (status !== 'connected' && status !== 'reconnecting') return;
    if (!connectedStartedRef.current) {
      connectedStartedRef.current = Date.now();
    }
    const interval = window.setInterval(() => {
      if (connectedStartedRef.current) {
        setDurationSec(Math.floor((Date.now() - connectedStartedRef.current) / 1000));
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [status, diagnosticOverride?.skipSideEffects]);

  // Attach highest-priority remote video (ScreenShare > Camera)
  const syncRemoteVideoStage = useCallback((participants: RemoteParticipant[]) => {
    const el = remoteVideoRef.current;
    if (!el) return;

    let selectedTrack: RemoteTrack | null = null;
    for (const p of participants) {
      const screenPub = Array.from(p.videoTrackPublications.values()).find(
        (pub) => pub.source === Track.Source.ScreenShare && pub.isSubscribed && pub.track && !pub.isMuted
      );
      if (screenPub?.track) {
        selectedTrack = screenPub.track as RemoteTrack;
        break;
      }
    }
    if (!selectedTrack) {
      for (const p of participants) {
        const camPub = Array.from(p.videoTrackPublications.values()).find(
          (pub) => pub.source === Track.Source.Camera && pub.isSubscribed && pub.track && !pub.isMuted
        );
        if (camPub?.track) {
          selectedTrack = camPub.track as RemoteTrack;
          break;
        }
      }
    }

    if (selectedTrack) {
      selectedTrack.attach(el);
    } else if (el.srcObject) {
      el.srcObject = null;
    }
  }, []);

  // Connect to Real WebRTC 1-1 Peer Engine OR LiveKit SFU (for group calls)
  useEffect(() => {
    if (diagnosticOverride?.skipSideEffects) return;
    if (!isCaller && !acceptedLocallyRef.current) return;
    if (
      (status !== 'accepted' && status !== 'connecting' && status !== 'connected') ||
      hasConnectedMediaRef.current ||
      isTerminatedOrUnmountedRef.current
    ) {
      return;
    }
    hasConnectedMediaRef.current = true;

    const useLiveKitSfu =
      callState.signalingMode === 'livekit' ||
      Boolean(call.isGroup && callState.signalingMode !== 'webrtc');

    if (!useLiveKitSfu) {
      // Native 1-1 WebRTC + Socket.IO + Firestore + TURN Engine
      // Hand off live preview stream directly to WebRtcCallSession so Windows webcam hardware is never stopped & re-locked mid-call
      const previewStream = localPreviewStreamRef.current;
      const hasLivePreview = Boolean(
        previewStream &&
          previewStream.getVideoTracks().some((t) => t.readyState === 'live')
      );
      if (hasLivePreview) {
        localPreviewStreamRef.current = null;
      } else {
        stopLocalPreviewStream();
      }
      const hadPreview = Boolean(previewStream) && !hasLivePreview;
      const rtc = new WebRtcCallSession({
        callId: callState.id,
        localUid: currentUser.id,
        peerUid: peerId,
        isCaller,
        facingMode: facingModeRef.current,
        callbacks: {
          onLocalStream: (stream) => {
            if (isTerminatedOrUnmountedRef.current) return;
            if (localVideoRef.current) {
              localVideoRef.current.srcObject = stream;
              void localVideoRef.current.play().catch(() => {});
            }
            const hasVideoTrack = stream.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled);
            if (hasVideoTrack) {
              setCameraPermissionState('granted');
              setCameraError(null);
            }
          },
          onRemoteStream: (stream) => {
            if (isTerminatedOrUnmountedRef.current) return;
            remoteMediaStreamRef.current = stream;
            if (remoteVideoRef.current) {
              remoteVideoRef.current.srcObject = stream;
              void remoteVideoRef.current.play().catch(() => {});
            }
            if (remoteAudioContainerRef.current) {
              clearRemoteAudioElements();
              const audioEl = document.createElement('audio');
              audioEl.autoplay = true;
              audioEl.setAttribute('playsinline', '');
              audioEl.muted = false;
              audioEl.volume = speakerOnRef.current ? 1.0 : 0.4;
              audioEl.srcObject = stream;
              remoteAudioContainerRef.current.appendChild(audioEl);
              void audioEl.play().catch(() => {
                setAutoplayBlocked(true);
              });
              void syncAudioRouting(speakerOnRef.current);
            }
            setWebrtcRemoteHasVideo(
              stream.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled)
            );
          },
          onRemoteTrackMuteChange: (hasLiveVideo) => {
            setWebrtcRemoteHasVideo(hasLiveVideo);
          },
          onPeerMediaState: (peerMedia) => {
            if (!peerMedia.camOff && remoteMediaStreamRef.current?.getVideoTracks().some((t) => t.readyState === 'live')) {
              setWebrtcRemoteHasVideo(true);
            } else if (peerMedia.camOff) {
              setWebrtcRemoteHasVideo(false);
            }
          },
          onIceConnectionStateChange: (iceState) => {
            if (isTerminatedOrUnmountedRef.current) return;
            if (iceState === 'connected' || iceState === 'completed') {
              if (!connectedStartedRef.current) {
                connectedStartedRef.current = Date.now();
              }
              setNetworkState((prev) => ({ ...prev, health: 'good', affectedTarget: null }));
              callSignalingClient.sendCallState(call.id, 'connected', {
                connectedAtMs: connectedStartedRef.current,
              });
              void updateCallStatus(call.id, 'connected', {
                connectedAtMs: connectedStartedRef.current,
              });
              void refreshAudioOutputs();
              void syncAudioRouting(speakerOnRef.current);
            } else if (iceState === 'disconnected') {
              setNetworkState((prev) => ({ ...prev, health: 'reconnecting', affectedTarget: 'remote' }));
              callSignalingClient.sendCallState(call.id, 'reconnecting');
              void updateCallStatus(call.id, 'reconnecting');
            }
          },
          onConnectionStateChange: (connState) => {
            if (isTerminatedOrUnmountedRef.current) return;
            if (connState === 'connected') {
              if (!connectedStartedRef.current) {
                connectedStartedRef.current = Date.now();
              }
              callSignalingClient.sendCallState(call.id, 'connected', {
                connectedAtMs: connectedStartedRef.current,
              });
              void updateCallStatus(call.id, 'connected', {
                connectedAtMs: connectedStartedRef.current,
              });
            }
          },
          onNetworkMetrics: (res, route) => {
            setNetworkState(res);
            setWebrtcRoute(route);
          },
          onError: (msg, fatal) => {
            if (isTerminatedOrUnmountedRef.current) return;
            setErrorBanner(msg);
            if (!msg.includes('Camera')) {
              // Keep call alive in audio-only if camera failed
            } else {
              setCamOff(true);
              setCameraError(msg);
            }
            if (fatal) {
              callSignalingClient.sendCallState(call.id, 'failed', { failureReason: msg });
              void updateCallStatus(call.id, 'failed', {
                endedAtMs: Date.now(),
                failureReason: msg,
              });
            }
          },
        },
      });
      webrtcRef.current = rtc;
      const startWebRtc = async () => {
        if (hadPreview) {
          await new Promise((r) => window.setTimeout(r, 280));
        }
        if (isTerminatedOrUnmountedRef.current || webrtcRef.current !== rtc) {
          if (hasLivePreview && previewStream) {
            previewStream.getTracks().forEach((t) => {
              try {
                t.stop();
              } catch {}
            });
          }
          return;
        }
        await rtc.start({
          initialVideo: Boolean(call.isVideo && !camOffRef.current),
          initialMicMuted: micMutedRef.current,
          existingPreviewStream: hasLivePreview ? previewStream : null,
        });
      };
      void startWebRtc();
      return;
    }

    async function connectToLiveKitRoom() {
      try {
        setErrorBanner(null);
        const { token, wsUrl } = await fetchLiveKitToken(
          callState.id,
          callState.roomName,
          currentUser.name
        );

        if (isTerminatedOrUnmountedRef.current) return;

        const room = new Room({
          adaptiveStream: true,
          dynacast: true,
          audioCaptureDefaults: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          videoCaptureDefaults: {
            facingMode: facingModeRef.current,
            resolution: {
              width: VideoPresets.h720.resolution.width,
              height: VideoPresets.h720.resolution.height,
              frameRate: 30,
            },
          },
          publishDefaults: {
            simulcast: true,
            videoEncoding: VideoPresets.h720.encoding,
            screenShareEncoding: VideoPresets.h1080.encoding,
            degradationPreference: 'maintain-framerate',
            videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360, VideoPresets.h720],
          },
        });

        roomRef.current = room;

        const syncParticipants = () => {
          const list = Array.from(room.remoteParticipants.values());
          setRemoteParticipants(list);
          syncRemoteVideoStage(list);
          if (room.localParticipant) {
            setMicMuted(!room.localParticipant.isMicrophoneEnabled);
            setCamOff(!room.localParticipant.isCameraEnabled);
          }
        };

        room.on(RoomEvent.Connected, async () => {
          if (isTerminatedOrUnmountedRef.current) return;
          if (!connectedStartedRef.current) {
            connectedStartedRef.current = Date.now();
          }
          await updateCallStatus(call.id, 'connected', {
            connectedAtMs: connectedStartedRef.current,
          });
          syncParticipants();
          networkCleanupRef.current?.();
          networkCleanupRef.current = startRoomNetworkMonitor(room, (res) => {
            setNetworkState(res);
          });
          await refreshAudioOutputs();
          void syncAudioRouting(speakerOnRef.current);
        });

        room.on(RoomEvent.Reconnecting, () => {
          setNetworkState((prev) => ({
            ...prev,
            health: 'reconnecting',
            affectedTarget: prev.affectedTarget || 'remote',
          }));
          void updateCallStatus(call.id, 'reconnecting');
        });

        room.on(RoomEvent.Reconnected, () => {
          void updateCallStatus(call.id, 'connected');
        });

        room.on(RoomEvent.Disconnected, () => {
          setNetworkState((prev) => ({ ...prev, health: 'disconnected' }));
          syncParticipants();
        });

        room.on(RoomEvent.ParticipantConnected, syncParticipants);
        room.on(RoomEvent.ParticipantDisconnected, syncParticipants);
        room.on(RoomEvent.TrackMuted, syncParticipants);
        room.on(RoomEvent.TrackUnmuted, syncParticipants);

        room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
          if (track.kind === Track.Kind.Audio && remoteAudioContainerRef.current) {
            const el = track.attach() as HTMLAudioElement;
            el.muted = false;
            el.volume = speakerOnRef.current ? 1.0 : 0.45;
            remoteAudioContainerRef.current.appendChild(el);
            void syncAudioRouting(speakerOnRef.current);
          }
          syncParticipants();
        });

        room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
          track.detach().forEach((el) => el.remove());
          syncParticipants();
        });

        await room.connect(wsUrl, token);
        await room.startAudio().catch(() => {});

        if (isTerminatedOrUnmountedRef.current) {
          disconnectRoomAndTracks();
          return;
        }

        if (!micMutedRef.current) {
          try {
            await room.localParticipant.setMicrophoneEnabled(true);
          } catch (micErr: any) {
            setMicMuted(true);
            setErrorBanner(
              micErr?.name === 'NotAllowedError'
                ? 'Bạn đã từ chối quyền Micro. Hãy cấp quyền trong trình duyệt để nói chuyện.'
                : 'Không thể khởi tạo Micro thiết bị.'
            );
          }
        }

        if (!camOffRef.current) {
          const hadLiveKitPreview = Boolean(localPreviewStreamRef.current);
          stopLocalPreviewStream();
          if (hadLiveKitPreview) {
            await new Promise((r) => window.setTimeout(r, 260));
          }
          try {
            await room.localParticipant.setCameraEnabled(true);
            const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
            if (camPub?.track && localVideoRef.current) {
              camPub.track.attach(localVideoRef.current);
              setCameraPermissionState('granted');
              setCameraError(null);
            }
          } catch (camErr: any) {
            setCamOff(true);
            const name = String(camErr?.name || '');
            setCameraPermissionState(name === 'NotAllowedError' ? 'denied' : 'unavailable');
            const msg =
              name === 'NotAllowedError'
                ? 'Không có quyền Camera — cuộc gọi vẫn tiếp tục bằng âm thanh.'
                : 'Không thể bật Camera, đang dùng chế độ gọi thoại.';
            setCameraError(msg);
            setErrorBanner(msg);
          }
        }
      } catch (err: any) {
        console.error('[LiveKit Connect Error]:', err);
        const msg = err?.message || '';
        const friendly = msg.includes('LIVEKIT_NOT_CONFIGURED')
          ? 'Máy chủ chưa cấu hình kết nối cuộc gọi nhóm LiveKit.'
          : msg.includes('CALL_ALREADY_ENDED')
            ? 'Cuộc gọi này đã kết thúc trước đó.'
            : msg.includes('UNAUTHORIZED') || msg.includes('FORBIDDEN')
              ? 'Xác thực phiên gọi thất bại. Vui lòng đăng nhập lại.'
              : 'Không thể kết nối máy chủ LiveKit. Kiểm tra mạng hoặc cấu hình LiveKit.';
        setErrorBanner(friendly);
        await updateCallStatus(call.id, 'failed', { failureReason: friendly });
      }
    }

    void connectToLiveKitRoom();
  }, [
    status,
    isCaller,
    call.id,
    call.isGroup,
    call.isVideo,
    peerId,
    callState.id,
    callState.roomName,
    callState.signalingMode,
    currentUser.id,
    currentUser.name,
    clearRemoteAudioElements,
    disconnectRoomAndTracks,
    refreshAudioOutputs,
    stopLocalPreviewStream,
    syncAudioRouting,
    syncRemoteVideoStage,
    diagnosticOverride?.skipSideEffects,
  ]);

  // Keep local <video> attached seamlessly across PiP <-> background stage transitions
  useEffect(() => {
    if (camOff) return;
    const el = localVideoRef.current;
    if (!el) return;
    if (webrtcRef.current) {
      const s = webrtcRef.current.getLocalStream();
      if (el.srcObject !== s) {
        el.srcObject = s;
        void el.play().catch(() => {});
      }
      return;
    }
    const room = roomRef.current;
    if (room) {
      const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
      if (camPub?.track) {
        camPub.track.attach(el);
        return;
      }
    }
    if (localPreviewStreamRef.current && el.srcObject !== localPreviewStreamRef.current) {
      el.srcObject = localPreviewStreamRef.current;
      void el.play().catch(() => {});
    }
  }, [camOff, status, pipCorner, isMinimized, remoteParticipants.length, webrtcRemoteHasVideo]);

  // Keep remote <video> attached whenever video stage mounts or peer turns on camera mid-call
  useEffect(() => {
    const el = remoteVideoRef.current;
    if (!el) return;
    if (webrtcRef.current) {
      const s = remoteMediaStreamRef.current || webrtcRef.current.getRemoteStream();
      if (s && s.getTracks().length > 0 && el.srcObject !== s) {
        el.srcObject = s;
        void el.play().catch(() => {});
      }
    }
  }, [camOff, status, isMinimized, webrtcRemoteHasVideo]);

  const persistHistoryOnce = (finalStatus: CallStatus, eventStatusOverride?: string) => {
    if (diagnosticOverride?.skipSideEffects) return;
    if (!isCaller || historyRecordedRef.current || finalStatus === 'busy') return;
    historyRecordedRef.current = true;
    const finalDuration = connectedStartedRef.current
      ? Math.max(1, Math.floor((Date.now() - connectedStartedRef.current) / 1000))
      : 0;
    const resolvedHistoryStatus: CallStatus =
      finalDuration > 0 && finalStatus === 'ended' ? 'ended' : finalStatus;
    void recordCallHistory({
      callId: call.id,
      conversationId: call.conversationId,
      callerId: call.callerId,
      callerName: call.callerName,
      callerAvatar: call.callerAvatar,
      calleeId: call.calleeId,
      calleeName: call.calleeName,
      calleeAvatar: call.calleeAvatar,
      participantIds: call.participantIds || [call.callerId, call.calleeId],
      isVideo: call.isVideo,
      isGroup: call.isGroup,
      status: resolvedHistoryStatus,
      startedAtMs:
        typeof call.createdAtMs === 'number'
          ? call.createdAtMs
          : typeof call.createdAt === 'number'
            ? call.createdAt
            : Date.now(),
      endedAtMs: Date.now(),
      durationSeconds: finalDuration,
    });

    if (
      !callEventSentRef.current &&
      call.conversationId &&
      !call.conversationId.startsWith('conv-')
    ) {
      callEventSentRef.current = true;
      const resolvedEventStatus = eventStatusOverride || resolvedHistoryStatus;
      void sendFirestoreMessage({
        conversationId: call.conversationId,
        sender: currentUser,
        content: call.isVideo ? dict.calls.videoCall : dict.calls.voiceCall,
        isSystemNotice: false,
        callEvent: {
          callId: call.id,
          isVideo: call.isVideo,
          status: resolvedEventStatus,
          durationSeconds: finalDuration,
        },
      }).catch(() => {});
    }
  };

  // Persist history & release all streams cleanly when reaching a terminal state
  useEffect(() => {
    if (diagnosticOverride?.skipSideEffects) return;
    const terminalStates: CallStatus[] = ['ended', 'rejected', 'missed', 'busy', 'failed'];
    if (!terminalStates.includes(status)) return;

    isTerminatedOrUnmountedRef.current = true;
    setNetworkState((prev) => ({ ...prev, health: 'ended' }));
    disconnectRoomAndTracks();
    persistHistoryOnce(status);
  }, [status, disconnectRoomAndTracks, diagnosticOverride?.skipSideEffects]);

  // Release all hardware tracks & listeners on unmount
  useEffect(() => {
    return () => {
      isTerminatedOrUnmountedRef.current = true;
      callAudioManager.stopAll();
      disconnectRoomAndTracks();
    };
  }, [disconnectRoomAndTracks]);

  const handleAcceptIncoming = async () => {
    acceptedLocallyRef.current = true;
    callAudioManager.stopAll();
    void callAudioManager.unlockPlayback();
    if (!diagnosticOverride?.skipSideEffects) {
      if (call.isVideo && !camOff) {
        void requestLocalCameraPreview(facingModeRef.current);
      }
      void callSignalingClient.acceptCall(call.id);
      await updateCallStatus(call.id, 'connecting', { acceptedAtMs: Date.now() });
    }
  };

  const handleRejectIncoming = async () => {
    isTerminatedOrUnmountedRef.current = true;
    terminalCuePlayedRef.current = true;
    callAudioManager.stopAll();
    disconnectRoomAndTracks();
    if (!diagnosticOverride?.skipSideEffects) {
      callSignalingClient.rejectCall(call.id, 'rejected_by_callee');
      await updateCallStatus(call.id, 'rejected', { endedAtMs: Date.now() });
    }
    onClose();
  };

  const handleEndCall = async () => {
    isTerminatedOrUnmountedRef.current = true;
    terminalCuePlayedRef.current = true;
    callAudioManager.stopAll();
    disconnectRoomAndTracks();
    const isPreConnect =
      status === 'ringing' || status === 'initiating' || status === 'unavailable';
    const cancelledByCaller = isCaller && isPreConnect;
    const nextStatus: CallStatus = isPreConnect ? 'missed' : 'ended';
    if (!diagnosticOverride?.skipSideEffects) {
      if (cancelledByCaller) {
        callSignalingClient.cancelCall(call.id);
      } else {
        callSignalingClient.endCall(call.id, durationSec, nextStatus);
      }
      persistHistoryOnce(nextStatus, cancelledByCaller ? 'cancelled' : undefined);
      await updateCallStatus(call.id, nextStatus, {
        endedAtMs: Date.now(),
        durationSeconds: durationSec,
      });
    }
    onClose();
  };

  const unlockAllCallMedia = useCallback(() => {
    void callAudioManager.unlockPlayback();
    setAutoplayBlocked(false);
    if (remoteAudioContainerRef.current) {
      const audioEls = Array.from(remoteAudioContainerRef.current.querySelectorAll('audio'));
      audioEls.forEach((el) => {
        el.muted = false;
        void el.play().catch(() => {});
      });
    }
    if (remoteVideoRef.current && remoteVideoRef.current.srcObject) {
      void remoteVideoRef.current.play().catch(() => {});
    }
  }, []);

  const toggleMic = async () => {
    unlockAllCallMedia();
    const nextMuted = !micMuted;
    if (webrtcRef.current) {
      const ok = await webrtcRef.current.setMicrophoneEnabled(!nextMuted);
      if (ok) {
        setMicMuted(nextMuted);
      } else {
        pushToast('Không thể thay đổi trạng thái micro.', 'warning');
      }
      return;
    }
    const room = roomRef.current;
    if (!room) {
      setMicMuted(nextMuted);
      return;
    }
    try {
      await room.localParticipant.setMicrophoneEnabled(!nextMuted);
      setMicMuted(nextMuted);
    } catch {
      pushToast('Không thể thay đổi trạng thái micro.', 'warning');
    }
  };

  const toggleSpeakerMode = async () => {
    unlockAllCallMedia();
    const nextSpeaker = !speakerOn;
    setSpeakerOn(nextSpeaker);
    await syncAudioRouting(nextSpeaker, undefined, true);
  };

  const handleSelectAudioOutput = async (deviceId: string) => {
    unlockAllCallMedia();
    setSelectedAudioOutputId(deviceId);
    setAudioMenuOpen(false);
    const matchingDev = audioCapability.devices.find((d) => (d.deviceId || 'default') === deviceId);
    const inferredEarpiece = Boolean(
      matchingDev?.label &&
        /earpiece|receiver|handset|headset|headphone|bluetooth|tai nghe/i.test(matchingDev.label)
    );
    const nextSpeaker = inferredEarpiece ? false : true;
    setSpeakerOn(nextSpeaker);
    const res = await syncAudioRouting(nextSpeaker, deviceId, true);
    if (!res.hardwareSwitched && deviceId !== 'default') {
      pushToast('Không thể chuyển thiết bị phát âm thanh trên trình duyệt này.', 'warning');
    }
  };

  const resolveCameraErrorMessage = (camErr: any): { msg: string; perm: CameraPermissionState } => {
    const name = String(camErr?.name || '');
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return {
        msg: 'Bạn chưa cấp quyền Camera. Hãy cho phép quyền trong trình duyệt.',
        perm: 'denied',
      };
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return {
        msg: 'Không tìm thấy camera trên thiết bị này.',
        perm: 'unavailable',
      };
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return {
        msg: 'Camera đang được sử dụng bởi ứng dụng hoặc tab khác.',
        perm: 'unavailable',
      };
    }
    return {
      msg: 'Không thể bật camera. Kiểm tra thiết bị hoặc quyền truy cập.',
      perm: 'unavailable',
    };
  };

  const toggleCam = async () => {
    unlockAllCallMedia();
    const nextOff = !camOff;
    if (webrtcRef.current) {
      if (nextOff) {
        setCamOff(true);
        setCameraError(null);
        await webrtcRef.current.setCameraEnabled(false);
        if (localVideoRef.current) localVideoRef.current.srcObject = null;
        return;
      }
      const hadPreview = Boolean(localPreviewStreamRef.current);
      stopLocalPreviewStream();
      setCamOff(false);
      try {
        if (hadPreview) {
          await new Promise((r) => window.setTimeout(r, 260));
        }
        const ok = await webrtcRef.current.setCameraEnabled(true);
        if (ok) {
          setCameraPermissionState('granted');
          setCameraError(null);
        } else {
          setCamOff(true);
          setCameraPermissionState('unavailable');
          setCameraError('Không tìm thấy hoặc không thể khởi tạo camera.');
        }
      } catch (camErr: any) {
        setCamOff(true);
        const { msg, perm } = resolveCameraErrorMessage(camErr);
        setCameraPermissionState(perm);
        setCameraError(msg);
        pushToast(msg, 'warning');
      }
      return;
    }

    const room = roomRef.current;

    if (nextOff) {
      setCamOff(true);
      setCameraError(null);
      stopLocalPreviewStream();
      if (room) {
        try {
          await room.localParticipant.setCameraEnabled(false);
          const pub = room.localParticipant.getTrackPublication(Track.Source.Camera);
          pub?.track?.detach();
          pub?.track?.stop();
        } catch {
          // Non-fatal
        }
      }
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = null;
      }
      return;
    }

    setCamOff(false);
    if (!room) {
      await requestLocalCameraPreview(facingModeRef.current);
      return;
    }

    try {
      stopLocalPreviewStream();
      await room.localParticipant.setCameraEnabled(true);
      const pub = room.localParticipant.getTrackPublication(Track.Source.Camera);
      if (pub?.track && localVideoRef.current) {
        pub.track.attach(localVideoRef.current);
      }
      setCameraPermissionState('granted');
      setCameraError(null);
    } catch (camErr: any) {
      setCamOff(true);
      const { msg, perm } = resolveCameraErrorMessage(camErr);
      setCameraPermissionState(perm);
      setCameraError(msg);
      pushToast(msg, 'warning');
    }
  };

  const handleRetryCameraPermission = async () => {
    unlockAllCallMedia();
    setCamOff(false);
    if (webrtcRef.current) {
      try {
        const hadPreview = Boolean(localPreviewStreamRef.current);
        stopLocalPreviewStream();
        if (hadPreview) {
          await new Promise((r) => window.setTimeout(r, 260));
        }
        const ok = await webrtcRef.current.setCameraEnabled(true);
        setCameraPermissionState(ok ? 'granted' : 'unavailable');
        if (ok) {
          setCameraError(null);
        } else {
          setCamOff(true);
          setCameraError('Không tìm thấy hoặc không thể khởi tạo camera.');
        }
      } catch (camErr: any) {
        setCamOff(true);
        const { msg, perm } = resolveCameraErrorMessage(camErr);
        setCameraPermissionState(perm);
        setCameraError(msg);
      }
      return;
    }
    const room = roomRef.current;
    if (!room) {
      await requestLocalCameraPreview(facingModeRef.current);
      return;
    }
    try {
      await room.localParticipant.setCameraEnabled(true);
      const pub = room.localParticipant.getTrackPublication(Track.Source.Camera);
      if (pub?.track && localVideoRef.current) {
        pub.track.attach(localVideoRef.current);
      }
      setCameraPermissionState('granted');
      setCameraError(null);
    } catch (camErr: any) {
      setCamOff(true);
      const { msg, perm } = resolveCameraErrorMessage(camErr);
      setCameraPermissionState(perm);
      setCameraError(msg);
    }
  };

  const handleSwitchCamera = async () => {
    if (camOff) return;
    const nextMode = facingMode === 'user' ? 'environment' : 'user';
    if (webrtcRef.current) {
      try {
        const ok = await webrtcRef.current.switchCamera(nextMode);
        if (ok) {
          setFacingMode(nextMode);
        } else {
          pushToast('Thiết bị không hỗ trợ chuyển camera trước/sau.', 'warning');
        }
      } catch {
        pushToast('Thiết bị không hỗ trợ chuyển camera trước/sau.', 'warning');
      }
      return;
    }
    const room = roomRef.current;
    if (!room) {
      const stream = await requestLocalCameraPreview(nextMode);
      if (stream) {
        setFacingMode(nextMode);
      }
      return;
    }
    try {
      const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
      if (camPub?.videoTrack) {
        await camPub.videoTrack.restartTrack({ facingMode: nextMode });
        setFacingMode(nextMode);
      }
    } catch {
      pushToast('Thiết bị không hỗ trợ chuyển camera trước/sau.', 'warning');
    }
  };

  const handleToggleScreenShare = async () => {
    setMoreMenuOpen(false);
    if (webrtcRef.current) {
      try {
        const next = !screenSharing;
        const ok = await webrtcRef.current.setScreenShareEnabled(next);
        if (ok) setScreenSharing(next);
      } catch {
        pushToast('Trình duyệt không hỗ trợ hoặc đã hủy chia sẻ màn hình.', 'warning');
      }
      return;
    }
    const room = roomRef.current;
    if (!room) {
      pushToast('Chỉ có thể chia sẻ màn hình sau khi cuộc gọi đã kết nối.', 'info');
      return;
    }
    try {
      const next = !screenSharing;
      await room.localParticipant.setScreenShareEnabled(next);
      setScreenSharing(next);
    } catch {
      pushToast('Trình duyệt không hỗ trợ hoặc đã hủy chia sẻ màn hình.', 'warning');
    }
  };

  const handleToggleFullscreen = async () => {
    setMoreMenuOpen(false);
    try {
      if (!document.fullscreenElement && modalRootRef.current) {
        await modalRootRef.current.requestFullscreen();
        setIsFullscreen(true);
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // Ignore fullscreen denial
    }
  };

  const cyclePipCorner = () => {
    const order: PipCorner[] = ['top-right', 'bottom-right', 'bottom-left', 'top-left'];
    setPipCorner((prev) => order[(order.indexOf(prev) + 1) % order.length]);
  };

  const pipCornerClass = (() => {
    switch (pipCorner) {
      case 'bottom-right':
        return 'bottom-4 right-3 sm:bottom-5 sm:right-5';
      case 'top-left':
        return 'top-3 left-3 sm:top-4 sm:left-5';
      case 'bottom-left':
        return 'bottom-4 left-3 sm:bottom-5 sm:left-5';
      case 'top-right':
      default:
        return 'top-3 right-3 sm:top-4 sm:right-5';
    }
  })();

  const isTerminal = ['ended', 'rejected', 'missed', 'busy', 'failed'].includes(status);
  const isWaitingPhase =
    status === 'initiating' || status === 'ringing' || status === 'unavailable';
  const isActiveCall =
    status === 'accepted' ||
    status === 'connecting' ||
    status === 'connected' ||
    status === 'reconnecting';
  const showWeakNetworkWarning =
    isActiveCall &&
    !isTerminal &&
    (networkState.health === 'unstable' ||
      networkState.health === 'reconnecting' ||
      status === 'reconnecting');

  const isTimerYellow = showWeakNetworkWarning;

  const hasRemoteScreenShare = Boolean(
    !isTerminal &&
      remoteParticipants.some((p) =>
        Array.from(p.videoTrackPublications.values()).some(
          (pub) => pub.source === Track.Source.ScreenShare && pub.isSubscribed && !pub.isMuted
        )
      )
  );

  const hasRemoteVideo =
    diagnosticOverride?.remoteCamActive ??
    Boolean(
      !isTerminal &&
        (webrtcRemoteHasVideo ||
          remoteParticipants.some((p) =>
            Array.from(p.videoTrackPublications.values()).some(
              (pub) => pub.isSubscribed && !pub.isMuted
            )
          ))
    );

  const hasLocalVideoLive =
    diagnosticOverride?.localCamActive ?? (!camOff && !isTerminal);

  const isVideoMode = Boolean(
    call.isVideo || !camOff || hasRemoteVideo || hasRemoteScreenShare || diagnosticOverride?.localCamActive
  );

  const localAsBackground = hasLocalVideoLive && !hasRemoteVideo && !diagnosticOverride?.remoteCamActive;
  const showLocalPip = hasLocalVideoLive && !localAsBackground;

  const transportLabel = (() => {
    if (status !== 'connected' && status !== 'reconnecting') return null;
    if (callState.signalingMode === 'livekit') return 'LiveKit SFU';
    if (webrtcRoute === 'turn_relay') return 'TURN Relay';
    if (webrtcRoute === 'p2p_srflx' || webrtcRoute === 'p2p_host') return 'WebRTC P2P';
    return 'WebRTC';
  })();

  const measuredVideoWidth =
    (networkState.metrics?.width && networkState.metrics.width > 0
      ? networkState.metrics.width
      : remoteVideoResolution?.width) || 0;
  const measuredVideoHeight =
    (networkState.metrics?.height && networkState.metrics.height > 0
      ? networkState.metrics.height
      : remoteVideoResolution?.height) || 0;
  const isMeasuredHdVideo =
    hasRemoteVideo &&
    measuredVideoWidth > 0 &&
    measuredVideoHeight > 0 &&
    isResolutionHd(measuredVideoWidth, measuredVideoHeight);

  const videoQualityBadgeText = (() => {
    if (!isVideoMode || !isActiveCall || isTerminal) return null;
    const metrics = networkState.metrics;
    const parts: string[] = [];
    if (hasRemoteVideo && measuredVideoHeight > 0) {
      parts.push(isMeasuredHdVideo ? `HD ${measuredVideoHeight}p` : `${measuredVideoHeight}p`);
    }
    if (metrics?.fps && metrics.fps > 0) {
      parts.push(`${metrics.fps}fps`);
    }
    if (metrics?.bitrateKbps && metrics.bitrateKbps > 0) {
      parts.push(`${metrics.bitrateKbps} kbps`);
    }
    if (metrics?.rttMs && metrics.rttMs > 0) {
      parts.push(`${metrics.rttMs}ms`);
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  })();

  const statusText = (() => {
    if (acceptedOnOtherDevice) {
      return 'Cuộc gọi đã được nhận trên thiết bị khác';
    }
    switch (status) {
      case 'initiating':
        return dict.calls.calling;
      case 'unavailable':
        return dict.calls.ringingOffline;
      case 'ringing':
        if (isCaller) {
          return calleeOfflineHint ? dict.calls.ringingOffline : dict.calls.ringing;
        }
        return call.isVideo ? dict.calls.incomingVideo : dict.calls.incomingVoice;
      case 'accepted':
      case 'connecting':
        return dict.calls.connecting;
      case 'connected':
        return networkState.health === 'unstable'
          ? dict.calls.reconnecting
          : formatDuration(durationSec);
      case 'reconnecting':
        return dict.calls.reconnecting;
      case 'rejected':
        return dict.calls.declinedMsg;
      case 'missed':
        return dict.calls.missedMsg;
      case 'busy':
        return dict.calls.busyMsg;
      case 'failed':
        return dict.calls.failedMsg;
      case 'ended':
      default:
        return `${dict.calls.endedMsg}${durationSec > 0 ? ` · ${formatDuration(durationSec)}` : ''}`;
    }
  })();

  const speakerButtonLabel = speakerOn
    ? dict.calls.speakerBtn
    : dict.calls.earpieceBtn || 'Loa thoại';

  return (
    <>
      {/* Persistent sr-only audio container across minimized <-> full transitions (never display:none so mobile browsers keep playing audio) */}
      <div ref={remoteAudioContainerRef} className="sr-only" aria-hidden="true" />

      {isMinimized ? (
        <div
          ref={modalRootRef}
          className="fixed bottom-24 right-4 z-[100] max-w-sm rounded-3xl tami-call-glass-popover p-3 flex items-center gap-3 shadow-2xl border border-white/25"
        >
          <div className="relative shrink-0">
            <Avatar src={peerAvatar} name={peerName} size="md" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-bold text-white truncate">{peerName}</p>
            <p className="text-[11px] font-semibold text-amber-300 tabular-nums truncate">
              {status === 'connected' || status === 'reconnecting'
                ? formatDuration(durationSec)
                : statusText}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <CallPressButton
              type="button"
              onClick={toggleMic}
              aria-label={micMuted ? 'Bật micro' : 'Tắt micro'}
              className={`w-12 h-12 rounded-full flex items-center justify-center ${
                micMuted ? 'bg-[#FF1600] text-white shadow-md' : 'bg-white/20 text-white hover:bg-white/30'
              }`}
            >
              {micMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </CallPressButton>
            <CallPressButton
              type="button"
              onClick={() => setIsMinimized(false)}
              aria-label="Mở rộng cuộc gọi"
              title="Mở rộng cuộc gọi"
              className="w-12 h-12 rounded-full bg-white/20 text-white hover:bg-white/30 flex items-center justify-center"
            >
              <Maximize2 className="w-5 h-5" />
            </CallPressButton>
            <CallPressButton
              type="button"
              variant="end"
              onClick={handleEndCall}
              aria-label={dict.calls.endBtn}
              title={dict.calls.endBtn}
              className="w-12 h-12 rounded-full bg-[#FF1600] hover:bg-[#DC2626] text-white flex items-center justify-center"
            >
              <EndCallHandsetIcon className="w-6 h-6" />
            </CallPressButton>
          </div>
        </div>
      ) : (
        <div
          ref={modalRootRef}
          className="fixed inset-0 z-[100] bg-black/85 backdrop-blur-xl flex items-center justify-center p-0 sm:p-5"
        >
          <div
            className={`relative w-full overflow-hidden flex flex-col justify-between shadow-2xl tami-call-brand-bg ${
          isFullscreen
            ? 'h-full max-w-none rounded-none'
            : isVideoMode
              ? 'h-[100dvh] sm:h-[86dvh] sm:max-h-[820px] sm:max-w-4xl rounded-none sm:rounded-[34px] border-0 sm:border sm:border-white/20'
              : 'h-[100dvh] sm:h-[780px] sm:max-h-[90dvh] sm:max-w-[440px] rounded-none sm:rounded-[34px] border-0 sm:border sm:border-white/20'
        }`}
      >
        {/* Subtle animated warm ambient gradient layer */}
        <div aria-hidden="true" className="tami-call-brand-glow" />

        {/* Video Mode Stage: Blurred fallback backdrop + Remote Stream + Mirrored Local Background/PiP */}
        {isVideoMode && (
          <>
            <div className="pointer-events-none select-none absolute inset-0 z-0 overflow-hidden">
              {peerAvatar && !localAsBackground && (
                <img
                  src={peerAvatar}
                  alt={peerName}
                  className="w-full h-full object-cover scale-125 blur-3xl opacity-45"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/15 to-black/70" />
            </div>

            {/* Remote Video Stage (NEVER mirrored) */}
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (v.videoWidth > 0 && v.videoHeight > 0) {
                  setRemoteVideoResolution({ width: v.videoWidth, height: v.videoHeight });
                }
              }}
              onResize={(e) => {
                const v = e.currentTarget;
                if (v.videoWidth > 0 && v.videoHeight > 0) {
                  setRemoteVideoResolution({ width: v.videoWidth, height: v.videoHeight });
                }
              }}
              className={`absolute inset-0 z-[1] w-full h-full ${
                hasRemoteScreenShare ? 'object-contain bg-black' : 'object-cover'
              } transition-opacity duration-200 ${
                hasRemoteVideo ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            />

            {diagnosticOverride?.remoteCamActive && (
              <div className="absolute inset-0 z-[1] bg-gradient-to-b from-black/35 via-black/10 to-black/65 flex items-center justify-center">
                <div className="flex flex-col items-center gap-3">
                  <Avatar src={peerAvatar} name={peerName} size="xl" className="ring-4 ring-white/30" />
                  <span className="text-sm font-semibold text-white tracking-wide drop-shadow">
                    {peerName}
                  </span>
                </div>
              </div>
            )}
          </>
        )}

        {/* Unified Single Local Camera Video Element:
            - When waiting / remote camera off (`localAsBackground`): renders full-screen mirrored background with contrast scrim
            - When remote camera is active (`showLocalPip`): docks cleanly into corner PiP without re-mounting or flickering
            - CSS `scale-x-[-1]` applies ONLY to caller's local front-facing preview; outgoing stream stays unmirrored */}
        {hasLocalVideoLive && (
          <div
            onClick={showLocalPip ? cyclePipCorner : undefined}
            role={showLocalPip ? 'button' : undefined}
            tabIndex={showLocalPip ? 0 : undefined}
            onKeyDown={
              showLocalPip
                ? (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      cyclePipCorner();
                    }
                  }
                : undefined
            }
            aria-label={showLocalPip ? 'Đổi vị trí khung camera của bạn' : undefined}
            className={
              localAsBackground
                ? 'absolute inset-0 z-[2] overflow-hidden'
                : `group absolute ${pipCornerClass} w-28 sm:w-40 aspect-[3/4] sm:aspect-video rounded-3xl overflow-hidden border-2 border-white/45 bg-black/70 shadow-2xl z-20 transition-all duration-300 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white`
            }
          >
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              style={
                skinSmoothing
                  ? { filter: 'brightness(1.04) contrast(1.02) saturate(1.05)' }
                  : undefined
              }
              className={`w-full h-full object-cover ${
                facingMode === 'user' ? 'scale-x-[-1]' : ''
              }`}
            />
            {diagnosticOverride?.localCamActive && (
              <div className="w-full h-full bg-gradient-to-b from-black/25 via-transparent to-black/55 flex flex-col items-center justify-center gap-1.5">
                <Avatar src={currentUser.avatarUrl} name={currentUser.name} size="md" />
                <span className="text-xs font-bold text-white/90 drop-shadow">Bạn</span>
              </div>
            )}
            {localAsBackground && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/60 via-black/20 to-black/80"
              />
            )}
            {showLocalPip && (
              <span className="absolute bottom-1.5 right-2 px-1.5 py-0.5 rounded-md bg-black/60 text-[10px] font-semibold text-white/90 opacity-0 group-hover:opacity-100 transition-opacity">
                Đổi góc
              </span>
            )}
          </div>
        )}

        {/* TOP HEADER (48x48+ interactive touch targets, crisp contrast) */}
        <div
          className={`relative z-20 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3 ${
            isVideoMode ? 'bg-gradient-to-b from-black/50 via-black/20 to-transparent' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            {/* Left: Minimize circular '<' button (48x48px) */}
            <CallPressButton
              type="button"
              onClick={() => setIsMinimized(true)}
              aria-label={dict.calls.minimizeCall}
              title={dict.calls.minimizeCall}
              className="w-12 h-12 rounded-full bg-black/30 hover:bg-black/45 backdrop-blur-md border border-white/25 flex items-center justify-center text-white shrink-0"
            >
              <ChevronLeft className="w-6 h-6" />
            </CallPressButton>

            {/* Center: Brand or Peer info during Video */}
            {isVideoMode ? (
              <div className="flex items-center gap-2.5 min-w-0">
                <Avatar
                  src={peerAvatar}
                  name={peerName}
                  size="sm"
                  className="ring-2 ring-white/40 shrink-0"
                />
                <div className="min-w-0 text-left">
                  <p className="text-sm font-bold text-white truncate leading-tight drop-shadow-sm">
                    {peerName}
                  </p>
                  <div className="flex items-center gap-2 min-w-0">
                    <p
                      data-testid="call-duration-timer"
                      className={`text-xs font-semibold tabular-nums truncate drop-shadow-sm ${
                        isTimerYellow ? 'text-[#FFF700]' : 'text-white/90'
                      }`}
                    >
                      {statusText}
                    </p>
                    {videoQualityBadgeText && (
                      <span
                        data-testid="call-video-quality-readout"
                        className={`text-[10px] font-semibold tabular-nums px-1.5 py-0.5 rounded-md border whitespace-nowrap ${
                          isMeasuredHdVideo
                            ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-100'
                            : 'bg-black/45 border-white/20 text-white/85'
                        }`}
                      >
                        {videoQualityBadgeText}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <span className="text-base sm:text-lg font-extrabold tracking-tight text-white drop-shadow-sm">
                {dict.brandName}
              </span>
            )}

            {/* Right: Flip camera when camera is ON; toggle Video mode when camera is OFF (48x48px) */}
            {!camOff ? (
              <CallPressButton
                type="button"
                onClick={handleSwitchCamera}
                aria-label={dict.calls.switchCamBtn || 'Đổi camera'}
                title={dict.calls.switchCamBtn || 'Đổi camera'}
                className="w-12 h-12 rounded-full bg-black/30 hover:bg-black/45 backdrop-blur-md border border-white/25 flex items-center justify-center text-white shrink-0"
              >
                <RefreshCw className="w-6 h-6" />
              </CallPressButton>
            ) : (
              <CallPressButton
                type="button"
                onClick={toggleCam}
                aria-label={dict.calls.camBtn}
                title={dict.calls.camBtn}
                className="w-12 h-12 rounded-full bg-black/25 hover:bg-black/40 backdrop-blur-md border border-white/25 flex items-center justify-center text-white shrink-0"
              >
                <SolidVideoSvgIcon size={24} className="w-6 h-6" />
              </CallPressButton>
            )}
          </div>

          {/* Weak Network Banner */}
          {showWeakNetworkWarning && (
            <div
              role="status"
              data-testid="call-weak-network-banner"
              className="mt-2.5 mx-auto max-w-md px-4 py-2 rounded-2xl bg-black/60 backdrop-blur-md border border-[#FFF700]/45 flex items-center justify-center gap-2 text-xs font-semibold text-[#FFF700] shadow-lg"
            >
              <span
                aria-hidden="true"
                className="w-3.5 h-3.5 rounded-full border-2 border-[#FFF700] border-t-transparent animate-spin shrink-0"
              />
              <span className="text-center leading-snug truncate">
                {peerName} · {dict.calls.reconnecting}
              </span>
            </div>
          )}

          {/* Autoplay blocked unlock trigger */}
          {autoplayBlocked && !isTerminal && (
            <div className="mt-2.5 flex justify-center">
              <CallPressButton
                type="button"
                onClick={unlockAllCallMedia}
                className="min-h-[48px] px-5 py-2.5 rounded-full bg-white text-[#B91C1C] text-xs font-bold inline-flex items-center gap-2 shadow-lg"
              >
                <Volume2 className="w-5 h-5" />
                <span>{isActiveCall ? 'Chạm để bật tiếng cuộc gọi' : 'Nhấn để bật âm thanh chuông'}</span>
              </CallPressButton>
            </div>
          )}

          {/* Camera permission error / retry prompt */}
          {cameraError && !isTerminal && (
            <div className="mt-2.5 mx-auto max-w-md px-4 py-3 rounded-2xl bg-black/75 backdrop-blur-md border border-white/20 text-xs text-white shadow-xl flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-center sm:text-left">
                <Camera className="w-5 h-5 text-[#4ADE80] shrink-0" />
                <span className="leading-snug font-medium">{cameraError}</span>
              </div>
              {cameraPermissionState === 'denied' && (
                <button
                  type="button"
                  onClick={handleRetryCameraPermission}
                  className="min-h-[40px] px-4 py-1.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-bold text-xs shrink-0 transition-colors"
                >
                  Thử lại
                </button>
              )}
            </div>
          )}

          {/* General call error alert */}
          {errorBanner && !cameraError && (
            <div className="mt-2.5 mx-auto max-w-md px-4 py-2.5 rounded-2xl bg-black/75 backdrop-blur-md border border-red-400/45 text-xs font-semibold text-red-100 text-center shadow-lg">
              {errorBanner}
            </div>
          )}
        </div>

        {/* CENTER STAGE */}
        <div className="relative z-10 flex-1 flex items-center justify-center px-5 min-h-0">
          {!isVideoMode && (
            <div className="flex flex-col items-center gap-5 text-center max-w-xs sm:max-w-sm">
              <div className="relative w-36 h-36 flex items-center justify-center">
                {!isTerminal && !acceptedOnOtherDevice && (
                  <>
                    <span aria-hidden="true" className="tami-call-wave" />
                    <span aria-hidden="true" className="tami-call-wave tami-call-wave-delay-1" />
                    <span aria-hidden="true" className="tami-call-wave tami-call-wave-delay-2" />
                  </>
                )}

                <div className="w-28 h-28 rounded-full overflow-hidden ring-4 ring-white/40 shadow-2xl relative z-10 bg-black/25 flex items-center justify-center">
                  <Avatar
                    src={peerAvatar}
                    name={peerName}
                    size="xl"
                    className="w-full h-full"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <h2 className="text-2xl sm:text-[28px] font-bold text-white tracking-tight drop-shadow-md">
                  {peerName}
                </h2>
                <p
                  data-testid={!isVideoMode ? 'call-duration-timer' : undefined}
                  className={`text-sm font-semibold tabular-nums drop-shadow-sm ${
                    isTimerYellow ? 'text-[#FFF700]' : 'text-white/95'
                  }`}
                >
                  {statusText}
                </p>

                {!isTerminal && (
                  <p className="pt-1 text-xs font-medium text-white/85 drop-shadow-sm tabular-nums">
                    {speakerOn
                      ? dict.calls.speakerOnLabel || 'Đang bật loa ngoài'
                      : dict.calls.speakerOffLabel || 'Đang dùng loa thoại'}
                    {transportLabel
                      ? ` · ${transportLabel}${networkState.metrics?.rttMs ? ` · ${networkState.metrics.rttMs}ms` : ''}`
                      : ''}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Video mode waiting indicator: stays compact near upper-center when local preview camera is live so user's face stays unobstructed */}
          {isVideoMode && !hasRemoteVideo && !diagnosticOverride?.remoteCamActive && (
            <div
              className={`flex flex-col items-center gap-3 text-center transition-transform ${
                localAsBackground ? '-translate-y-8' : ''
              }`}
            >
              <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-full overflow-hidden ring-4 ring-white/35 shadow-2xl bg-black/30">
                <Avatar src={peerAvatar} name={peerName} size="xl" className="w-full h-full" />
              </div>
              <div className="space-y-1">
                <p className="text-lg font-bold text-white drop-shadow-md">{peerName}</p>
                <p className="text-xs sm:text-sm font-semibold text-white/90 tabular-nums drop-shadow-sm">
                  {statusText}
                </p>
              </div>
            </div>
          )}

          {/* Local Camera-off mini badge during active video stage when remote camera IS active */}
          {!hasLocalVideoLive && isActiveCall && isVideoMode && !isTerminal && (
            <div
              className={`absolute ${pipCornerClass} w-24 sm:w-32 aspect-[3/4] sm:aspect-video rounded-3xl bg-black/60 backdrop-blur-md border border-white/25 shadow-xl z-20 flex flex-col items-center justify-center gap-1.5`}
            >
              <Avatar src={currentUser.avatarUrl} name={currentUser.name} size="sm" />
              <span className="text-[11px] font-semibold text-white/80">Camera tắt</span>
            </div>
          )}

          {/* Group / Call Participants Drawer */}
          {showParticipants && (
            <div className="absolute top-3 left-3 sm:left-5 w-64 rounded-3xl bg-[#161820]/95 backdrop-blur-2xl border border-white/15 p-4 space-y-2.5 z-30 shadow-2xl">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-white">
                  {dict.calls.participants} ({remoteParticipants.length + 1})
                </p>
                <LiquidGlassCloseButton
                  size="sm"
                  tone="dark"
                  onClick={() => setShowParticipants(false)}
                  ariaLabel="Đóng danh sách"
                />
              </div>
              <div className="space-y-2 text-xs text-white">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold">{currentUser.name}</span>
                  {micMuted ? (
                    <MicOff className="w-4 h-4 text-red-400 shrink-0" />
                  ) : (
                    <Mic className="w-4 h-4 text-emerald-400 shrink-0" />
                  )}
                </div>
                {remoteParticipants.map((p) => (
                  <div key={p.identity} className="flex items-center justify-between gap-2">
                    <span className="truncate">
                      {resolveDisplayName(p.identity, p.name || p.identity)}
                    </span>
                    {p.isMicrophoneEnabled ? (
                      <Mic className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <MicOff className="w-4 h-4 text-red-400 shrink-0" />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* BOTTOM CALL CONTROL BAR — Enlarged buttons (>= 56px) + Physical Press Effect */}
        <div
          className={`relative z-30 px-3 sm:px-6 pt-4 pb-[max(1.75rem,env(safe-area-inset-bottom))] flex flex-col items-center gap-2 ${
            isVideoMode ? 'bg-gradient-to-t from-black/80 via-black/40 to-transparent' : ''
          }`}
        >
          {outputNotice && !isTerminal && (
            <p className="max-w-sm text-center text-[11px] font-medium text-white/85 px-3">
              {outputNotice}
            </p>
          )}

          {!isCaller && (status === 'ringing' || status === 'unavailable' || status === 'initiating') ? (
            <div className="flex items-center justify-center gap-12 sm:gap-16">
              <div className="flex flex-col items-center gap-2.5">
                <CallPressButton
                  type="button"
                  variant="end"
                  onClick={handleRejectIncoming}
                  aria-label={dict.calls.rejectBtn}
                  className="w-[72px] h-[72px] sm:w-20 sm:h-20 rounded-full bg-[#FF1600] hover:bg-[#DC2626] text-white flex items-center justify-center"
                >
                  <EndCallHandsetIcon className="w-8 h-8 sm:w-9 sm:h-9" />
                </CallPressButton>
                <span className="text-xs sm:text-sm font-semibold text-white drop-shadow-sm">
                  {dict.calls.rejectBtn}
                </span>
              </div>
              <div className="flex flex-col items-center gap-2.5">
                <CallPressButton
                  type="button"
                  onClick={handleAcceptIncoming}
                  aria-label={dict.calls.acceptBtn}
                  className="w-[72px] h-[72px] sm:w-20 sm:h-20 rounded-full bg-[#22C55E] hover:bg-[#16A34A] text-white flex items-center justify-center"
                >
                  <SolidPhoneSvgIcon size={34} className="w-8 h-8 sm:w-9 sm:h-9" />
                </CallPressButton>
                <span className="text-xs sm:text-sm font-semibold text-white drop-shadow-sm">
                  {dict.calls.acceptBtn}
                </span>
              </div>
            </div>
          ) : isTerminal ? (
            <div className="flex items-center justify-center gap-4">
              <CallPressButton
                type="button"
                onClick={() => {
                  onClose();
                  void startCall(peerId, peerName, call.isVideo, call.conversationId, peerAvatar);
                }}
                className="min-h-[52px] px-7 rounded-full bg-white text-[#B91C1C] font-bold text-sm inline-flex items-center gap-2.5 hover:brightness-95"
              >
                <SolidPhoneSvgIcon size={20} className="w-5 h-5" />
                <span>{dict.calls.callBack}</span>
              </CallPressButton>
              <CallPressButton
                type="button"
                onClick={onClose}
                className="min-h-[52px] px-7 rounded-full bg-black/35 hover:bg-black/50 backdrop-blur-md border border-white/25 text-white text-sm font-bold"
              >
                {dict.calls.closeBtn}
              </CallPressButton>
            </div>
          ) : (
            /* UNIFIED ENLARGED CONTROL BAR: Speaker, Mic, Camera, End Call (+ More in video/active) */
            <div
              className={`w-full ${
                isVideoMode ? 'max-w-md' : 'max-w-sm'
              } flex items-start justify-around gap-2 sm:gap-4`}
            >
              {/* 1. SPEAKER (Loa ngoài / Loa thoại — NEVER mutes) */}
              <div className="flex flex-col items-center gap-2">
                <CallPressButton
                  type="button"
                  onClick={toggleSpeakerMode}
                  aria-label={speakerButtonLabel}
                  aria-pressed={speakerOn}
                  className={`w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center ${
                    speakerOn
                      ? 'bg-white text-[#15803D]'
                      : 'bg-black/35 hover:bg-black/50 backdrop-blur-md border border-white/25 text-white'
                  }`}
                >
                  {speakerOn ? (
                    <Volume2 className="w-7 h-7 sm:w-8 sm:h-8" />
                  ) : (
                    <Volume1 className="w-7 h-7 sm:w-8 sm:h-8" />
                  )}
                </CallPressButton>
                <span className="text-[11px] sm:text-xs font-semibold text-white whitespace-nowrap drop-shadow-sm">
                  {speakerButtonLabel}
                </span>
              </div>

              {/* 2. MIC */}
              <div className="flex flex-col items-center gap-2">
                <CallPressButton
                  type="button"
                  onClick={toggleMic}
                  aria-label={micMuted ? 'Đã tắt mic' : dict.calls.micBtn}
                  aria-pressed={micMuted}
                  className={`w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center ${
                    micMuted
                      ? 'bg-[#FF1600] text-white shadow-lg'
                      : 'bg-white/20 hover:bg-white/30 backdrop-blur-md border border-white/25 text-white'
                  }`}
                >
                  {micMuted ? (
                    <MicOff className="w-7 h-7 sm:w-8 sm:h-8" />
                  ) : (
                    <Mic className="w-7 h-7 sm:w-8 sm:h-8" />
                  )}
                </CallPressButton>
                <span className="text-[11px] sm:text-xs font-semibold text-white whitespace-nowrap drop-shadow-sm">
                  {micMuted ? 'Đã tắt mic' : dict.calls.micBtn}
                </span>
              </div>

              {/* 3. CAMERA */}
              <div className="flex flex-col items-center gap-2">
                <CallPressButton
                  type="button"
                  onClick={toggleCam}
                  aria-label={camOff ? 'Camera tắt' : dict.calls.camBtn}
                  aria-pressed={!camOff}
                  className={`w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center ${
                    !camOff
                      ? 'bg-white text-[#15803D]'
                      : 'bg-black/35 hover:bg-black/50 backdrop-blur-md border border-white/25 text-white'
                  }`}
                >
                  {camOff ? (
                    <VideoOff className="w-7 h-7 sm:w-8 sm:h-8" />
                  ) : (
                    <SolidVideoSvgIcon size={30} className="w-7 h-7 sm:w-8 sm:h-8" />
                  )}
                </CallPressButton>
                <span className="text-[11px] sm:text-xs font-semibold text-white whitespace-nowrap drop-shadow-sm">
                  {camOff ? 'Camera tắt' : dict.calls.camBtn}
                </span>
              </div>

              {/* 4. END CALL — Downward-facing handset WITHOUT slash */}
              <div className="flex flex-col items-center gap-2">
                <CallPressButton
                  type="button"
                  variant="end"
                  onClick={handleEndCall}
                  aria-label={dict.calls.endBtn}
                  className="w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full bg-[#FF1600] hover:bg-[#DC2626] text-white flex items-center justify-center"
                >
                  <EndCallHandsetIcon className="w-8 h-8 sm:w-9 sm:h-9" />
                </CallPressButton>
                <span className="text-[11px] sm:text-xs font-semibold text-white whitespace-nowrap drop-shadow-sm">
                  {dict.calls.endBtn}
                </span>
              </div>

              {/* 5. MORE (Video Mode / Device Switch / Screen Share / Skin Smooth) */}
              {isVideoMode && (
                <div className="flex flex-col items-center gap-2">
                  <CallPressButton
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(true);
                      void refreshAudioOutputs();
                    }}
                    aria-label={dict.calls.moreBtn}
                    className="w-14 h-14 sm:w-16 sm:h-16 rounded-full bg-black/35 hover:bg-black/50 backdrop-blur-md border border-white/25 text-white flex items-center justify-center"
                  >
                    <MoreHorizontal className="w-7 h-7 sm:w-8 sm:h-8" />
                  </CallPressButton>
                  <span className="text-[11px] sm:text-xs font-semibold text-white whitespace-nowrap drop-shadow-sm">
                    {dict.calls.moreBtn}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* MORE OPTIONS BOTTOM SHEET */}
        {moreMenuOpen && (
          <div
            onClick={() => {
              setMoreMenuOpen(false);
              setAudioMenuOpen(false);
            }}
            className="absolute inset-0 z-40 bg-black/50 flex items-end justify-center"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-t-3xl bg-[#161820]/95 backdrop-blur-2xl border-t border-white/15 px-5 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-white space-y-2 shadow-2xl"
            >
              <div className="w-10 h-1 rounded-full bg-white/30 mx-auto mb-3" />

              {audioMenuOpen ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between pb-2 border-b border-white/10">
                    <button
                      type="button"
                      onClick={() => setAudioMenuOpen(false)}
                      className="min-h-[44px] inline-flex items-center gap-1.5 text-sm font-bold text-white/85 hover:text-white"
                    >
                      <ChevronLeft className="w-5 h-5" />
                      <span>{dict.calls.speakerOption}</span>
                    </button>
                    <button
                      type="button"
                      onClick={toggleSpeakerMode}
                      className={`min-h-[40px] px-4 rounded-xl text-xs font-bold transition-colors ${
                        speakerOn
                          ? 'bg-[#16A34A] text-white'
                          : 'bg-white/15 text-white'
                      }`}
                    >
                      {speakerOn ? 'Loa ngoài: BẬT' : 'Loa thoại'}
                    </button>
                  </div>

                  {audioCapability.limitationReason && (
                    <p className="py-1.5 text-xs text-emerald-200/90 leading-relaxed">
                      {audioCapability.limitationReason}
                    </p>
                  )}

                  {!audioCapability.sinkIdSupported || audioCapability.devices.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => void handleSelectAudioOutput('default')}
                      className="w-full min-h-[48px] px-3.5 py-2.5 rounded-2xl bg-white/10 flex items-center justify-between text-xs font-semibold"
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <Speaker className="w-5 h-5 text-[#4ADE80]" />
                        <span>Loa mặc định hệ thống</span>
                      </span>
                      <Check className="w-4 h-4 text-emerald-400" />
                    </button>
                  ) : (
                    audioCapability.devices.map((dev, idx) => {
                      const id = dev.deviceId || 'default';
                      const selected = selectedAudioOutputId === id;
                      const label = dev.label || `Loa / Tai nghe ${idx + 1}`;
                      const isHeadset = /head|tai|airpods|bluetooth|ear/i.test(label);
                      return (
                        <button
                          key={id + idx}
                          type="button"
                          onClick={() => void handleSelectAudioOutput(id)}
                          className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-2xl flex items-center justify-between gap-2 text-left text-xs ${
                            selected ? 'bg-white/15 font-bold' : 'hover:bg-white/10 font-medium'
                          }`}
                        >
                          <span className="inline-flex items-center gap-2.5 min-w-0">
                            {isHeadset ? (
                              <Headphones className="w-5 h-5 text-[#4ADE80] shrink-0" />
                            ) : (
                              <Speaker className="w-5 h-5 text-[#4ADE80] shrink-0" />
                            )}
                            <span className="truncate">{label}</span>
                          </span>
                          {selected && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
                        </button>
                      );
                    })
                  )}
                </div>
              ) : (
                <div className="space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      setAudioMenuOpen(true);
                      void refreshAudioOutputs();
                    }}
                    className="w-full min-h-[48px] py-3 px-2.5 rounded-2xl hover:bg-white/10 flex items-center justify-between text-sm font-medium transition-colors"
                  >
                    <span className="inline-flex items-center gap-3">
                      <Volume2 className="w-5 h-5 text-white/85" />
                      <span>{dict.calls.speakerOption}</span>
                    </span>
                    <ChevronRight className="w-4 h-4 text-white/55" />
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleScreenShare}
                    className="w-full min-h-[48px] py-3 px-2.5 rounded-2xl hover:bg-white/10 flex items-center justify-between text-sm font-medium transition-colors"
                  >
                    <span className="inline-flex items-center gap-3">
                      <Monitor className="w-5 h-5 text-white/85" />
                      <span>
                        {screenSharing ? dict.calls.stopShareScreen : dict.calls.shareScreen}
                      </span>
                    </span>
                    {screenSharing && (
                      <span className="text-xs font-bold text-emerald-400">Đang bật</span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setIsMinimized(true);
                    }}
                    className="w-full min-h-[48px] py-3 px-2.5 rounded-2xl hover:bg-white/10 flex items-center justify-between text-sm font-medium transition-colors"
                  >
                    <span className="inline-flex items-center gap-3">
                      <Minimize2 className="w-5 h-5 text-white/85" />
                      <span>{dict.calls.minimizeCall}</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleFullscreen}
                    className="w-full min-h-[48px] py-3 px-2.5 rounded-2xl hover:bg-white/10 flex items-center justify-between text-sm font-medium transition-colors"
                  >
                    <span className="inline-flex items-center gap-3">
                      <Maximize2 className="w-5 h-5 text-white/85" />
                      <span>{isFullscreen ? 'Thoát toàn màn hình' : 'Toàn màn hình'}</span>
                    </span>
                  </button>

                  {remoteParticipants.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        setShowParticipants(true);
                      }}
                      className="w-full min-h-[48px] py-3 px-2.5 rounded-2xl hover:bg-white/10 flex items-center justify-between text-sm font-medium transition-colors"
                    >
                      <span className="inline-flex items-center gap-3">
                        <Users className="w-5 h-5 text-white/85" />
                        <span>{dict.calls.participants}</span>
                      </span>
                      <span className="text-xs font-bold text-white/70 tabular-nums">
                        {remoteParticipants.length + 1}
                      </span>
                    </button>
                  )}

                  <div className="min-h-[48px] py-3 px-2.5 rounded-2xl flex items-center justify-between">
                    <span className="inline-flex items-center gap-3 text-sm font-medium">
                      <Sparkles className="w-5 h-5 text-[#4ADE80]" />
                      <span>{dict.calls.beautyMode}</span>
                    </span>
                    <IOSToggleSwitch
                      checked={skinSmoothing}
                      onChange={setSkinSmoothing}
                      ariaLabel={dict.calls.beautyMode}
                      size="sm"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
      )}
    </>
  );
}
