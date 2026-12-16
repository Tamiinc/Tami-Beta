import {
  ConnectionQuality,
  ConnectionState,
  Room,
  RoomEvent,
  Track,
  type Participant,
} from 'livekit-client';

export type CallNetworkHealth =
  | 'good'
  | 'unstable'
  | 'reconnecting'
  | 'disconnected'
  | 'ended';

export interface WebRtcQualitySample {
  packetLossPct: number;
  rttMs: number;
  jitterMs: number;
  bitrateKbps: number;
  sendKbps?: number;
  recvKbps?: number;
  width?: number;
  height?: number;
  fps?: number;
  codec?: string;
  iceRoute?: string;
  isHdVerified?: boolean;
  timestampMs: number;
}

export function isResolutionHd(width?: number | null, height?: number | null): boolean {
  const w = typeof width === 'number' && Number.isFinite(width) ? width : 0;
  const h = typeof height === 'number' && Number.isFinite(height) ? height : 0;
  return h >= 720 || w >= 1280;
}

export interface NetworkEvaluationResult {
  health: CallNetworkHealth;
  affectedTarget: 'remote' | 'local' | null;
  metrics: WebRtcQualitySample | null;
  reason?: string;
}

// Conservative real-world WebRTC thresholds for weak-network warning
export const WEAK_PACKET_LOSS_PCT = 5;
export const WEAK_RTT_MS = 380;
export const WEAK_JITTER_MS = 60;
export const HEALTHY_PACKET_LOSS_PCT = 2.5;
export const HEALTHY_RTT_MS = 280;
export const HEALTHY_JITTER_MS = 40;

/**
 * Pure threshold classifier over a real WebRTC stats sample + LiveKit connection quality.
 * Returns whether the current instant sample indicates weak/unstable connectivity.
 */
export function classifyInstantQuality(params: {
  sample: WebRtcQualitySample | null;
  localQuality: ConnectionQuality;
  remoteQuality: ConnectionQuality | null;
  roomState: ConnectionState;
  hasActiveMediaTrack: boolean;
}): { isWeak: boolean; target: 'remote' | 'local' | null; reason?: string } {
  const { sample, localQuality, remoteQuality, roomState, hasActiveMediaTrack } = params;

  if (roomState === ConnectionState.Reconnecting || roomState === ConnectionState.SignalReconnecting) {
    return { isWeak: true, target: 'remote', reason: 'room_reconnecting' };
  }

  if (remoteQuality === ConnectionQuality.Poor || remoteQuality === ConnectionQuality.Lost) {
    return { isWeak: true, target: 'remote', reason: `remote_quality_${remoteQuality}` };
  }

  if (localQuality === ConnectionQuality.Poor || localQuality === ConnectionQuality.Lost) {
    return { isWeak: true, target: 'local', reason: `local_quality_${localQuality}` };
  }

  if (sample) {
    if (sample.packetLossPct >= WEAK_PACKET_LOSS_PCT) {
      return { isWeak: true, target: 'remote', reason: 'high_packet_loss' };
    }
    if (sample.rttMs >= WEAK_RTT_MS) {
      return { isWeak: true, target: 'remote', reason: 'high_rtt' };
    }
    if (sample.jitterMs >= WEAK_JITTER_MS) {
      return { isWeak: true, target: 'remote', reason: 'high_jitter' };
    }
    if (hasActiveMediaTrack && sample.bitrateKbps > 0 && sample.bitrateKbps < 24) {
      return { isWeak: true, target: 'remote', reason: 'low_bitrate' };
    }
  }

  return { isWeak: false, target: null };
}

/**
 * Hysteresis controller so transient 1-sample hiccups do not flicker the warning banner,
 * and weak-network state recovers cleanly once consecutive healthy samples return.
 */
export class NetworkStabilityTracker {
  private currentHealth: CallNetworkHealth = 'good';
  private affectedTarget: 'remote' | 'local' | null = null;
  private weakStreak = 0;
  private healthyStreak = 0;
  private lastReason: string | undefined;

  public reset() {
    this.currentHealth = 'good';
    this.affectedTarget = null;
    this.weakStreak = 0;
    this.healthyStreak = 0;
    this.lastReason = undefined;
  }

  public markEnded() {
    this.currentHealth = 'ended';
    this.affectedTarget = null;
  }

  public update(params: {
    sample: WebRtcQualitySample | null;
    localQuality: ConnectionQuality;
    remoteQuality: ConnectionQuality | null;
    roomState: ConnectionState;
    hasActiveMediaTrack: boolean;
    immediateOnQualityEvent?: boolean;
  }): NetworkEvaluationResult {
    if (this.currentHealth === 'ended') {
      return {
        health: 'ended',
        affectedTarget: null,
        metrics: params.sample,
        reason: 'call_ended',
      };
    }

    if (params.roomState === ConnectionState.Disconnected) {
      this.currentHealth = 'disconnected';
      this.affectedTarget = 'remote';
      return {
        health: 'disconnected',
        affectedTarget: 'remote',
        metrics: params.sample,
        reason: 'room_disconnected',
      };
    }

    if (
      params.roomState === ConnectionState.Reconnecting ||
      params.roomState === ConnectionState.SignalReconnecting
    ) {
      this.currentHealth = 'reconnecting';
      this.affectedTarget = 'remote';
      this.healthyStreak = 0;
      return {
        health: 'reconnecting',
        affectedTarget: 'remote',
        metrics: params.sample,
        reason: 'room_reconnecting',
      };
    }

    const instant = classifyInstantQuality(params);

    if (instant.isWeak) {
      this.healthyStreak = 0;
      this.weakStreak += 1;
      const shouldEscalateNow =
        params.immediateOnQualityEvent ||
        params.remoteQuality === ConnectionQuality.Lost ||
        params.localQuality === ConnectionQuality.Lost ||
        this.weakStreak >= 2;

      if (shouldEscalateNow) {
        this.currentHealth = 'unstable';
        this.affectedTarget = instant.target || 'remote';
        this.lastReason = instant.reason;
      }
    } else {
      this.weakStreak = 0;
      const clearlyHealthy =
        !params.sample ||
        (params.sample.packetLossPct < HEALTHY_PACKET_LOSS_PCT &&
          params.sample.rttMs < HEALTHY_RTT_MS &&
          params.sample.jitterMs < HEALTHY_JITTER_MS);

      if (clearlyHealthy) {
        this.healthyStreak += 1;
        if (this.healthyStreak >= 2 || this.currentHealth === 'reconnecting') {
          this.currentHealth = 'good';
          this.affectedTarget = null;
          this.lastReason = undefined;
        }
      }
    }

    return {
      health: this.currentHealth,
      affectedTarget: this.affectedTarget,
      metrics: params.sample,
      reason: this.lastReason,
    };
  }
}

interface TrackStatsCounters {
  packets: number;
  packetsLost: number;
  bytes: number;
  timestampMs: number;
}

/**
 * Extracts real RTT, packet loss %, jitter, and bitrate from LiveKit WebRTC track stats reports.
 */
async function collectRoomWebRtcSample(
  room: Room,
  prevCounters: Map<string, TrackStatsCounters>
): Promise<{ sample: WebRtcQualitySample | null; hasActiveMediaTrack: boolean }> {
  const reports: RTCStatsReport[] = [];
  let hasActiveMediaTrack = false;

  const gatherParticipantStats = async (participant: Participant) => {
    const pubs = Array.from(participant.trackPublications.values());
    for (const pub of pubs) {
      const track = pub.track as { getRTCStatsReport?: () => Promise<RTCStatsReport | undefined> } | undefined;
      if (!track || typeof track.getRTCStatsReport !== 'function') continue;
      if (pub.kind === Track.Kind.Video || pub.kind === Track.Kind.Audio) {
        hasActiveMediaTrack = true;
      }
      try {
        const rep = await track.getRTCStatsReport();
        if (rep) reports.push(rep);
      } catch {
        // Track may be closing
      }
    }
  };

  await gatherParticipantStats(room.localParticipant);
  for (const remote of room.remoteParticipants.values()) {
    await gatherParticipantStats(remote);
  }

  if (reports.length === 0) {
    return { sample: null, hasActiveMediaTrack };
  }

  let maxRttMs = 0;
  let maxJitterMs = 0;
  let totalDeltaPackets = 0;
  let totalDeltaLost = 0;
  let sendKbps = 0;
  let recvKbps = 0;
  let videoWidth = 0;
  let videoHeight = 0;
  let videoFps = 0;
  let videoCodec: string | undefined;
  const codecMap = new Map<string, string>();
  const nowMs = Date.now();

  for (const report of reports) {
    report.forEach((stat: any) => {
      if (stat.type === 'codec' && stat.id && typeof stat.mimeType === 'string') {
        codecMap.set(stat.id, stat.mimeType.replace(/^video\/|^audio\//i, '').toUpperCase());
      }
    });
  }

  for (const report of reports) {
    report.forEach((stat: any) => {
      if (stat.type === 'candidate-pair' && stat.state === 'succeeded') {
        if (typeof stat.currentRoundTripTime === 'number') {
          maxRttMs = Math.max(maxRttMs, stat.currentRoundTripTime * 1000);
        }
      } else if (stat.type === 'remote-inbound-rtp') {
        if (typeof stat.roundTripTime === 'number') {
          maxRttMs = Math.max(maxRttMs, stat.roundTripTime * 1000);
        }
        if (typeof stat.jitter === 'number') {
          maxJitterMs = Math.max(maxJitterMs, stat.jitter * 1000);
        }
      } else if (stat.type === 'inbound-rtp') {
        if (typeof stat.jitter === 'number') {
          maxJitterMs = Math.max(maxJitterMs, stat.jitter * 1000);
        }
        if (stat.kind === 'video' || stat.mediaType === 'video') {
          if (typeof stat.frameWidth === 'number' && typeof stat.frameHeight === 'number') {
            if (stat.frameHeight >= videoHeight) {
              videoWidth = stat.frameWidth;
              videoHeight = stat.frameHeight;
            }
          }
          if (typeof stat.framesPerSecond === 'number' && stat.framesPerSecond > 0) {
            videoFps = Math.max(videoFps, Math.round(stat.framesPerSecond));
          }
          if (!videoCodec && stat.codecId && codecMap.has(stat.codecId)) {
            videoCodec = codecMap.get(stat.codecId);
          }
        }
        const key = `in_${stat.id}`;
        const packetsReceived = Number(stat.packetsReceived || 0);
        const packetsLost = Number(stat.packetsLost || 0);
        const bytesReceived = Number(stat.bytesReceived || 0);
        const ts = typeof stat.timestamp === 'number' ? stat.timestamp : nowMs;
        const prev = prevCounters.get(key);
        if (prev && ts > prev.timestampMs) {
          const dPkt = Math.max(0, packetsReceived - prev.packets);
          const dLost = Math.max(0, packetsLost - prev.packetsLost);
          const dBytes = Math.max(0, bytesReceived - prev.bytes);
          const dSec = (ts - prev.timestampMs) / 1000;
          totalDeltaPackets += dPkt + dLost;
          totalDeltaLost += dLost;
          if (dSec > 0) {
            recvKbps += (dBytes * 8) / dSec / 1000;
          }
        }
        prevCounters.set(key, {
          packets: packetsReceived,
          packetsLost,
          bytes: bytesReceived,
          timestampMs: ts,
        });
      } else if (stat.type === 'outbound-rtp') {
        if ((stat.kind === 'video' || stat.mediaType === 'video') && !videoCodec && stat.codecId && codecMap.has(stat.codecId)) {
          videoCodec = codecMap.get(stat.codecId);
        }
        if ((stat.kind === 'video' || stat.mediaType === 'video') && videoHeight === 0) {
          if (typeof stat.frameWidth === 'number' && typeof stat.frameHeight === 'number') {
            videoWidth = stat.frameWidth;
            videoHeight = stat.frameHeight;
          }
          if (typeof stat.framesPerSecond === 'number' && stat.framesPerSecond > 0) {
            videoFps = Math.max(videoFps, Math.round(stat.framesPerSecond));
          }
        }
        const key = `out_${stat.id}`;
        const packetsSent = Number(stat.packetsSent || 0);
        const bytesSent = Number(stat.bytesSent || 0);
        const ts = typeof stat.timestamp === 'number' ? stat.timestamp : nowMs;
        const prev = prevCounters.get(key);
        if (prev && ts > prev.timestampMs) {
          const dBytes = Math.max(0, bytesSent - prev.bytes);
          const dSec = (ts - prev.timestampMs) / 1000;
          if (dSec > 0) {
            sendKbps += (dBytes * 8) / dSec / 1000;
          }
        }
        prevCounters.set(key, {
          packets: packetsSent,
          packetsLost: 0,
          bytes: bytesSent,
          timestampMs: ts,
        });
      }
    });
  }

  const packetLossPct =
    totalDeltaPackets > 0 ? Math.min(100, (totalDeltaLost / totalDeltaPackets) * 100) : 0;
  const totalBitrateKbps = sendKbps + recvKbps;

  return {
    hasActiveMediaTrack,
    sample: {
      packetLossPct: Number(packetLossPct.toFixed(1)),
      rttMs: Math.round(maxRttMs),
      jitterMs: Math.round(maxJitterMs),
      bitrateKbps: Math.round(totalBitrateKbps),
      sendKbps: Math.round(sendKbps),
      recvKbps: Math.round(recvKbps),
      width: videoWidth > 0 ? videoWidth : undefined,
      height: videoHeight > 0 ? videoHeight : undefined,
      fps: videoFps > 0 ? videoFps : undefined,
      codec: videoCodec,
      isHdVerified: isResolutionHd(videoWidth, videoHeight),
      timestampMs: nowMs,
    },
  };
}

/**
 * Attaches real LiveKit event listeners + periodic WebRTC `getRTCStatsReport()` polling
 * to emit accurate stabilized `NetworkEvaluationResult` updates.
 */
export function startRoomNetworkMonitor(
  room: Room,
  onUpdate: (result: NetworkEvaluationResult) => void
): () => void {
  const tracker = new NetworkStabilityTracker();
  const prevCounters = new Map<string, TrackStatsCounters>();
  let stopped = false;
  let lastSample: WebRtcQualitySample | null = null;
  let lastHasTrack = false;

  const getLowestRemoteQuality = (): ConnectionQuality | null => {
    const remotes = Array.from(room.remoteParticipants.values());
    if (remotes.length === 0) return null;
    if (remotes.some((p) => p.connectionQuality === ConnectionQuality.Lost)) {
      return ConnectionQuality.Lost;
    }
    if (remotes.some((p) => p.connectionQuality === ConnectionQuality.Poor)) {
      return ConnectionQuality.Poor;
    }
    if (remotes.some((p) => p.connectionQuality === ConnectionQuality.Good)) {
      return ConnectionQuality.Good;
    }
    if (remotes.some((p) => p.connectionQuality === ConnectionQuality.Excellent)) {
      return ConnectionQuality.Excellent;
    }
    return ConnectionQuality.Unknown;
  };

  const emit = (immediateOnQualityEvent = false) => {
    if (stopped) return;
    const res = tracker.update({
      sample: lastSample,
      localQuality: room.localParticipant.connectionQuality,
      remoteQuality: getLowestRemoteQuality(),
      roomState: room.state,
      hasActiveMediaTrack: lastHasTrack,
      immediateOnQualityEvent,
    });
    onUpdate(res);
  };

  const onQualityChanged = (_quality: ConnectionQuality, _participant: Participant) => {
    emit(true);
  };

  const onConnectionStateChanged = (state: ConnectionState) => {
    if (state === ConnectionState.Disconnected) {
      emit(true);
    } else {
      emit(true);
    }
  };

  const onReconnecting = () => emit(true);
  const onReconnected = () => emit(true);
  const onDisconnected = () => emit(true);

  room.on(RoomEvent.ConnectionQualityChanged, onQualityChanged);
  room.on(RoomEvent.ConnectionStateChanged, onConnectionStateChanged);
  room.on(RoomEvent.Reconnecting, onReconnecting);
  room.on(RoomEvent.Reconnected, onReconnected);
  room.on(RoomEvent.Disconnected, onDisconnected);

  const pollStats = async () => {
    if (stopped) return;
    try {
      const { sample, hasActiveMediaTrack } = await collectRoomWebRtcSample(room, prevCounters);
      if (stopped) return;
      lastSample = sample;
      lastHasTrack = hasActiveMediaTrack;
      emit(false);
    } catch {
      // Ignore stats error on teardown
    }
  };

  const intervalId = window.setInterval(() => {
    void pollStats();
  }, 2000);

  return () => {
    stopped = true;
    window.clearInterval(intervalId);
    tracker.markEnded();
    room.off(RoomEvent.ConnectionQualityChanged, onQualityChanged);
    room.off(RoomEvent.ConnectionStateChanged, onConnectionStateChanged);
    room.off(RoomEvent.Reconnecting, onReconnecting);
    room.off(RoomEvent.Reconnected, onReconnected);
    room.off(RoomEvent.Disconnected, onDisconnected);
  };
}
