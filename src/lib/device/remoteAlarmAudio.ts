import { CALL_AUDIO_FILES } from '@/src/lib/audio/callAudioManager';

export type RemoteAudioPermissionState = 'prompt' | 'granted' | 'blocked';

export interface RemoteAlarmSnapshot {
  active: boolean;
  alarmId: string | null;
  startedAtMs: number;
  endsAtMs: number;
  remainingSec: number;
  triggeredByDeviceName: string | null;
  blockedByBrowser: boolean;
  audioPermission: RemoteAudioPermissionState;
}

export const REMOTE_ALARM_DURATION_MS = 5 * 60 * 1000; // 5 minutes exact
const AUDIO_PERM_STORAGE_KEY = 'tami_remote_alarm_audio_perm_v1';

class RemoteAlarmAudioEngine {
  private audio: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private gainNode: GainNode | null = null;
  private compressorNode: DynamicsCompressorNode | null = null;
  private tickTimerId: number | null = null;
  private vibrationTimerId: number | null = null;
  private fallbackOscTimerId: number | null = null;
  private gestureInstalled = false;

  private state: RemoteAlarmSnapshot = {
    active: false,
    alarmId: null,
    startedAtMs: 0,
    endsAtMs: 0,
    remainingSec: 0,
    triggeredByDeviceName: null,
    blockedByBrowser: false,
    audioPermission: this.readSavedPermission(),
  };

  private listeners = new Set<(snap: RemoteAlarmSnapshot) => void>();

  private readSavedPermission(): RemoteAudioPermissionState {
    if (typeof window === 'undefined') return 'prompt';
    try {
      const saved = window.localStorage.getItem(AUDIO_PERM_STORAGE_KEY);
      if (saved === 'granted') return 'granted';
    } catch {
      // ignore storage errors
    }
    return 'prompt';
  }

  private saveGrantedPermission() {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(AUDIO_PERM_STORAGE_KEY, 'granted');
    } catch {
      // ignore storage errors
    }
  }

  getSnapshot(): RemoteAlarmSnapshot {
    return { ...this.state };
  }

  subscribe(listener: (snap: RemoteAlarmSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    const snap = this.getSnapshot();
    for (const cb of this.listeners) {
      try {
        cb(snap);
      } catch {
        // ignore listener failure
      }
    }
  }

  private ensureAudioElement(): HTMLAudioElement | null {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;

    if (!this.audio) {
      const el = new Audio(CALL_AUDIO_FILES.unavailableWaiting);
      el.loop = true;
      el.preload = 'auto';
      el.volume = 1.0;
      el.muted = false;
      this.audio = el;
    } else {
      this.audio.volume = 1.0;
      this.audio.muted = false;
      this.audio.loop = true;
    }

    return this.audio;
  }

  private attachBoostGraphInsideGesture() {
    if (typeof window === 'undefined' || !this.audio) return;
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;

    if (!this.audioCtx) {
      try {
        const ctx = new Ctx();
        const src = ctx.createMediaElementSource(this.audio);
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.setValueAtTime(-16, ctx.currentTime);
        comp.knee.setValueAtTime(18, ctx.currentTime);
        comp.ratio.setValueAtTime(6, ctx.currentTime);
        comp.attack.setValueAtTime(0.003, ctx.currentTime);
        comp.release.setValueAtTime(0.2, ctx.currentTime);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(1.65, ctx.currentTime);

        src.connect(comp);
        comp.connect(gain);
        gain.connect(ctx.destination);

        this.audioCtx = ctx;
        this.sourceNode = src;
        this.compressorNode = comp;
        this.gainNode = gain;
      } catch {
        // Direct HTMLAudioElement playback at volume=1.0 remains intact
      }
    }

    if (this.gainNode && this.audioCtx) {
      try {
        this.gainNode.gain.setValueAtTime(1.65, this.audioCtx.currentTime);
      } catch {
        // ignore
      }
    }
  }

  installAutoUnlockListener() {
    if (this.gestureInstalled || typeof window === 'undefined') return;
    this.gestureInstalled = true;

    const handleGesture = () => {
      void this.unlockFromUserGesture(false);
    };

    window.addEventListener('pointerdown', handleGesture, { passive: true, capture: true });
    window.addEventListener('keydown', handleGesture, { passive: true, capture: true });
  }

  private async unlockFromUserGesture(explicitRequest: boolean): Promise<RemoteAudioPermissionState> {
    const el = this.ensureAudioElement();
    if (!el) return 'blocked';

    try {
      this.attachBoostGraphInsideGesture();
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume();
      }

      if (this.state.active && (this.state.blockedByBrowser || el.paused)) {
        el.volume = 1.0;
        el.muted = false;
        await el.play();
        this.state.blockedByBrowser = false;
        this.state.audioPermission = 'granted';
        this.saveGrantedPermission();
        this.notify();
        return 'granted';
      }

      if (!this.state.active) {
        const prevMuted = el.muted;
        el.muted = true;
        await el.play();
        el.pause();
        el.currentTime = 0;
        el.muted = prevMuted;
        el.volume = 1.0;
      }

      this.state.audioPermission = 'granted';
      this.saveGrantedPermission();
      this.notify();
      return 'granted';
    } catch {
      if (explicitRequest) {
        this.state.audioPermission = 'blocked';
        this.notify();
      }
      return explicitRequest ? 'blocked' : this.state.audioPermission;
    }
  }

  async requestPermission(): Promise<RemoteAudioPermissionState> {
    return this.unlockFromUserGesture(true);
  }

  private startFallbackToneLoop() {
    if (this.fallbackOscTimerId !== null || typeof window === 'undefined') return;
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!this.audioCtx && Ctx) {
      try {
        this.audioCtx = new Ctx();
      } catch {
        return;
      }
    }
    const playToneBurst = () => {
      if (!this.state.active || !this.audioCtx) return;
      try {
        if (this.audioCtx.state === 'suspended') {
          void this.audioCtx.resume();
        }
        const osc = this.audioCtx.createOscillator();
        const g = this.audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, this.audioCtx.currentTime);
        g.gain.setValueAtTime(0.001, this.audioCtx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.55, this.audioCtx.currentTime + 0.04);
        g.gain.exponentialRampToValueAtTime(0.001, this.audioCtx.currentTime + 0.75);
        osc.connect(g);
        g.connect(this.audioCtx.destination);
        osc.start();
        osc.stop(this.audioCtx.currentTime + 0.8);
      } catch {
        // ignore oscillator error
      }
    };
    playToneBurst();
    this.fallbackOscTimerId = window.setInterval(playToneBurst, 1200);
  }

  private startVibrationLoop() {
    if (this.vibrationTimerId !== null || typeof navigator === 'undefined' || !navigator.vibrate) {
      return;
    }
    const vibratePulse = () => {
      try {
        navigator.vibrate([650, 250, 650, 250, 650]);
      } catch {
        // ignore vibrate errors
      }
    };
    vibratePulse();
    this.vibrationTimerId = window.setInterval(vibratePulse, 2600);
  }

  async start(params: {
    alarmId?: string | null;
    startedAtMs?: number;
    endsAtMs?: number;
    triggeredByDeviceName?: string | null;
  }): Promise<boolean> {
    if (typeof window === 'undefined') return false;

    const now = Date.now();
    const startedAtMs =
      typeof params.startedAtMs === 'number' && params.startedAtMs > 0 ? params.startedAtMs : now;
    const endsAtMs =
      typeof params.endsAtMs === 'number' && params.endsAtMs > now
        ? Math.min(params.endsAtMs, now + REMOTE_ALARM_DURATION_MS)
        : now + REMOTE_ALARM_DURATION_MS;
    const nextAlarmId = params.alarmId || `alarm-${now}`;

    if (
      this.state.active &&
      this.state.alarmId === nextAlarmId &&
      this.audio &&
      !this.audio.paused &&
      (!this.audioCtx || this.audioCtx.state === 'running')
    ) {
      this.state.endsAtMs = endsAtMs;
      this.state.remainingSec = Math.max(1, Math.ceil((endsAtMs - now) / 1000));
      this.notify();
      return true;
    }

    const remainingSec = Math.max(1, Math.ceil((endsAtMs - now) / 1000));

    this.state = {
      ...this.state,
      active: true,
      alarmId: nextAlarmId,
      startedAtMs,
      endsAtMs,
      remainingSec,
      triggeredByDeviceName: params.triggeredByDeviceName || null,
      blockedByBrowser: false,
    };

    if (this.tickTimerId !== null) {
      window.clearInterval(this.tickTimerId);
    }
    this.tickTimerId = window.setInterval(() => {
      const rem = Math.max(0, Math.ceil((this.state.endsAtMs - Date.now()) / 1000));
      if (rem <= 0) {
        this.stop();
        return;
      }
      if (rem !== this.state.remainingSec) {
        this.state.remainingSec = rem;
        this.notify();
      }
    }, 1000);

    this.startVibrationLoop();
    this.notify();

    const el = this.ensureAudioElement();
    if (!el) {
      this.state.blockedByBrowser = true;
      this.notify();
      return false;
    }

    try {
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => {});
      }
      el.volume = 1.0;
      el.muted = false;
      el.loop = true;
      if (el.paused) {
        el.currentTime = 0;
        await el.play();
      }
      // If media element is routed into a still-suspended AudioContext, flag blocked so user sees 1-tap button
      if (this.audioCtx && this.audioCtx.state !== 'running') {
        this.state.blockedByBrowser = true;
        this.notify();
        return false;
      }
      this.state.blockedByBrowser = false;
      this.state.audioPermission = 'granted';
      this.saveGrantedPermission();
      this.notify();
      return true;
    } catch (err: any) {
      if (err?.name === 'NotAllowedError') {
        this.state.blockedByBrowser = true;
        this.state.audioPermission = 'blocked';
        this.notify();
        return false;
      }
      this.startFallbackToneLoop();
      this.notify();
      return true;
    }
  }

  stop() {
    if (this.tickTimerId !== null && typeof window !== 'undefined') {
      window.clearInterval(this.tickTimerId);
      this.tickTimerId = null;
    }
    if (this.vibrationTimerId !== null && typeof window !== 'undefined') {
      window.clearInterval(this.vibrationTimerId);
      this.vibrationTimerId = null;
    }
    if (this.fallbackOscTimerId !== null && typeof window !== 'undefined') {
      window.clearInterval(this.fallbackOscTimerId);
      this.fallbackOscTimerId = null;
    }
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      try {
        navigator.vibrate(0);
      } catch {
        // ignore
      }
    }
    if (this.audio) {
      try {
        this.audio.pause();
        this.audio.currentTime = 0;
      } catch {
        // ignore
      }
    }

    if (this.state.active) {
      this.state = {
        ...this.state,
        active: false,
        alarmId: null,
        startedAtMs: 0,
        endsAtMs: 0,
        remainingSec: 0,
        triggeredByDeviceName: null,
        blockedByBrowser: false,
      };
      this.notify();
    }
  }
}

export const remoteAlarmAudio = new RemoteAlarmAudioEngine();
