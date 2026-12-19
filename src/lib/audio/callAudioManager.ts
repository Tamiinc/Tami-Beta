import type { CallRingtonePresetId, CallRingtoneSettings } from '@/src/types/tami';

/**
 * Tami Chat Call Audio Manager
 * Enforces strict single-source playback (zero overlapping sounds), custom IndexedDB ringtone storage,
 * device vibration pattern synced with incoming rings, and 6 distinct call-state cues.
 */

export const CALL_AUDIO_FILES = {
  incomingMelodic: '/assets/aistudio/rooftop_lemonade_a18152f4.mp3',
  unavailableWaiting: '/assets/aistudio/snaptik.vn_7701220723997592833_3395a11c.mp3',
  rooftopLemonade: '/assets/aistudio/rooftop_lemonade_a18152f4.mp3',
  clearMorningTime: '/assets/aistudio/clear_morning_chime__2__86717299.mp3',
} as const;

export type IncomingRingtonePreference = 'rooftop';
export type ActiveCallAudioMode =
  | 'none'
  | 'caller_waiting'
  | 'caller_ringing'
  | 'caller_unavailable'
  | 'incoming_ring'
  | 'busy_tone'
  | 'rejected_tone'
  | 'missed_tone'
  | 'ended_tone'
  | 'failed_tone'
  | 'preview';

export interface AudioOutputCapabilityReport {
  sinkIdSupported: boolean;
  devices: MediaDeviceInfo[];
  hasDistinctOutputs: boolean;
  hasDedicatedEarpiece: boolean;
  limitationReason: string | null;
}

export interface OutputRoutingResult {
  speakerOn: boolean;
  hardwareSwitched: boolean;
  appliedSinkId: string;
  appliedLabel?: string;
  limitationReason?: string;
}

export const DEFAULT_CALL_RINGTONE_SETTINGS: CallRingtoneSettings = {
  selectedRingtoneId: 'rooftop',
  customRingtoneName: null,
  volume: 0.9,
  vibrationEnabled: true,
  incomingSoundEnabled: true,
};

const PREF_RINGTONE_KEY = 'tami_incoming_ringtone_pref';
const SETTINGS_STORAGE_KEY = 'tami_call_ringtone_settings_v2';
const CUSTOM_AUDIO_DB = 'tami_call_audio_db';
const CUSTOM_AUDIO_STORE = 'ringtones';
const CUSTOM_AUDIO_KEY = 'incoming_custom_ringtone';

function presetIdToFileUrl(_presetId?: CallRingtonePresetId | string): string {
  return CALL_AUDIO_FILES.incomingMelodic;
}

function openAudioIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('INDEXED_DB_UNAVAILABLE'));
      return;
    }
    const req = indexedDB.open(CUSTOM_AUDIO_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CUSTOM_AUDIO_STORE)) {
        db.createObjectStore(CUSTOM_AUDIO_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('INDEXED_DB_OPEN_FAILED'));
  });
}

async function idbPutCustomRingtone(blob: Blob, name: string): Promise<void> {
  const db = await openAudioIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(CUSTOM_AUDIO_STORE, 'readwrite');
    tx.objectStore(CUSTOM_AUDIO_STORE).put({ blob, name, updatedAtMs: Date.now() }, CUSTOM_AUDIO_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error('IDB_WRITE_FAILED'));
    };
  });
}

async function idbGetCustomRingtone(): Promise<{ blob: Blob; name: string } | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openAudioIdb();
    return await new Promise((resolve) => {
      const tx = db.transaction(CUSTOM_AUDIO_STORE, 'readonly');
      const req = tx.objectStore(CUSTOM_AUDIO_STORE).get(CUSTOM_AUDIO_KEY);
      req.onsuccess = () => {
        db.close();
        const val = req.result as { blob?: Blob; name?: string } | undefined;
        if (val?.blob instanceof Blob) {
          resolve({ blob: val.blob, name: val.name || 'Nhạc chuông tải lên' });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    });
  } catch {
    return null;
  }
}

async function idbDeleteCustomRingtone(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openAudioIdb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(CUSTOM_AUDIO_STORE, 'readwrite');
      tx.objectStore(CUSTOM_AUDIO_STORE).delete(CUSTOM_AUDIO_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Non-fatal
  }
}

class CallAudioManager {
  private activeAudio: HTMLAudioElement | null = null;
  private activeMode: ActiveCallAudioMode = 'none';
  private activeSrc: string | null = null;
  private blockedListener: ((blocked: boolean) => void) | null = null;
  private playSeq = 0;
  private gestureUnlocked = false;
  private gestureListenerInstalled = false;
  private speakerOn = true;
  private preferredSinkId = 'default';

  private audioCtx: AudioContext | null = null;
  private toneTimerIds: number[] = [];
  private activeOscillators: OscillatorNode[] = [];
  private vibrationTimerId: number | null = null;
  private cachedCustomObjectUrl: string | null = null;

  installGestureUnlocker() {
    if (this.gestureListenerInstalled || typeof window === 'undefined') return;
    this.gestureListenerInstalled = true;

    const unlock = () => {
      this.gestureUnlocked = true;
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => {});
      }
      if (this.activeAudio && this.activeAudio.paused && this.activeMode !== 'none') {
        void this.activeAudio
          .play()
          .then(() => {
            this.blockedListener?.(false);
          })
          .catch(() => {});
      }
      if (this.gestureUnlocked) {
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('keydown', unlock, true);
        window.removeEventListener('touchstart', unlock, true);
      }
    };

    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    window.addEventListener('touchstart', unlock, true);
  }

  getSettings(): CallRingtoneSettings {
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CallRingtoneSettings>;
        const volume =
          typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
            ? Math.min(1, Math.max(0, parsed.volume))
            : DEFAULT_CALL_RINGTONE_SETTINGS.volume;
        return {
          selectedRingtoneId: 'rooftop',
          customRingtoneName: null,
          volume,
          vibrationEnabled:
            typeof parsed.vibrationEnabled === 'boolean'
              ? parsed.vibrationEnabled
              : DEFAULT_CALL_RINGTONE_SETTINGS.vibrationEnabled,
          incomingSoundEnabled:
            typeof parsed.incomingSoundEnabled === 'boolean'
              ? parsed.incomingSoundEnabled
              : DEFAULT_CALL_RINGTONE_SETTINGS.incomingSoundEnabled,
        };
      }
    } catch {
      // Ignore storage error
    }
    return { ...DEFAULT_CALL_RINGTONE_SETTINGS };
  }

  saveSettings(settings: CallRingtoneSettings): CallRingtoneSettings {
    const normalized: CallRingtoneSettings = {
      selectedRingtoneId: 'rooftop',
      customRingtoneName: null,
      volume: Math.min(1, Math.max(0, Number.isFinite(settings.volume) ? settings.volume : 0.9)),
      vibrationEnabled: Boolean(settings.vibrationEnabled),
      incomingSoundEnabled: Boolean(settings.incomingSoundEnabled),
    };
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
      localStorage.setItem(PREF_RINGTONE_KEY, 'rooftop');
    } catch {
      // Ignore storage error
    }
    return normalized;
  }

  async resetDefaultSettings(): Promise<CallRingtoneSettings> {
    await this.clearCustomRingtoneFile();
    return this.saveSettings({ ...DEFAULT_CALL_RINGTONE_SETTINGS });
  }

  async saveCustomRingtoneFile(file: File): Promise<{ name: string; objectUrl: string }> {
    await idbPutCustomRingtone(file, file.name);
    if (this.cachedCustomObjectUrl) {
      try {
        URL.revokeObjectURL(this.cachedCustomObjectUrl);
      } catch {}
    }
    const objectUrl = URL.createObjectURL(file);
    this.cachedCustomObjectUrl = objectUrl;
    return { name: file.name, objectUrl };
  }

  async loadCustomRingtoneInfo(): Promise<{ name: string; objectUrl: string } | null> {
    const rec = await idbGetCustomRingtone();
    if (!rec) return null;
    if (this.cachedCustomObjectUrl) {
      try {
        URL.revokeObjectURL(this.cachedCustomObjectUrl);
      } catch {}
    }
    const objectUrl = URL.createObjectURL(rec.blob);
    this.cachedCustomObjectUrl = objectUrl;
    return { name: rec.name, objectUrl };
  }

  async clearCustomRingtoneFile(): Promise<void> {
    await idbDeleteCustomRingtone();
    if (this.cachedCustomObjectUrl) {
      try {
        URL.revokeObjectURL(this.cachedCustomObjectUrl);
      } catch {}
      this.cachedCustomObjectUrl = null;
    }
  }

  getIncomingPreference(): IncomingRingtonePreference {
    return 'rooftop';
  }

  setIncomingPreference(_pref?: IncomingRingtonePreference) {
    const cur = this.getSettings();
    this.saveSettings({
      ...cur,
      selectedRingtoneId: 'rooftop',
    });
  }

  onAutoplayBlockedChange(cb: ((blocked: boolean) => void) | null) {
    this.blockedListener = cb;
  }

  getActiveMode(): ActiveCallAudioMode {
    return this.activeMode;
  }

  private clearToneResources() {
    for (const id of this.toneTimerIds) {
      window.clearTimeout(id);
    }
    this.toneTimerIds = [];
    for (const osc of this.activeOscillators) {
      try {
        osc.stop();
        osc.disconnect();
      } catch {
        // Ignore already stopped oscillators
      }
    }
    this.activeOscillators = [];
  }

  private stopVibrationLoop() {
    if (this.vibrationTimerId !== null) {
      window.clearInterval(this.vibrationTimerId);
      this.vibrationTimerId = null;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(0);
      } catch {}
    }
  }

  private startVibrationLoop() {
    this.stopVibrationLoop();
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    const pulse = () => {
      try {
        navigator.vibrate([550, 300, 550, 900]);
      } catch {}
    };
    pulse();
    this.vibrationTimerId = window.setInterval(pulse, 2400);
  }

  /**
   * Stops and disposes all active sounds, synthesized tones & device vibration immediately.
   */
  stopAll() {
    this.playSeq += 1;
    this.clearToneResources();
    this.stopVibrationLoop();

    if (this.activeAudio) {
      try {
        this.activeAudio.onended = null;
        this.activeAudio.pause();
        this.activeAudio.currentTime = 0;
        this.activeAudio.removeAttribute('src');
        this.activeAudio.load();
      } catch {
        // Ignore cleanup errors
      }
      this.activeAudio = null;
    }

    this.activeMode = 'none';
    this.activeSrc = null;
    this.blockedListener?.(false);
  }

  private resolveTargetVolume(mode: ActiveCallAudioMode, customVolume?: number): number {
    const userVol =
      typeof customVolume === 'number' && Number.isFinite(customVolume)
        ? Math.min(1, Math.max(0, customVolume))
        : this.getSettings().volume;

    if (this.speakerOn) {
      switch (mode) {
        case 'caller_unavailable':
          return Math.min(1, 0.85 * userVol);
        case 'caller_waiting':
          return Math.min(1, 0.82 * userVol);
        case 'caller_ringing':
        case 'incoming_ring':
        case 'preview':
          return Math.min(1, 1.0 * userVol);
        default:
          return Math.min(1, 0.85 * userVol);
      }
    } else {
      switch (mode) {
        case 'caller_unavailable':
          return Math.min(0.45, 0.35 * userVol);
        case 'caller_waiting':
          return Math.min(0.42, 0.32 * userVol);
        case 'caller_ringing':
        case 'incoming_ring':
        case 'preview':
          return Math.min(0.45, 0.4 * userVol);
        default:
          return Math.min(0.45, 0.38 * userVol);
      }
    }
  }

  private async tryApplySinkId(el: HTMLMediaElement, sinkId: string): Promise<boolean> {
    if (!sinkId) return false;
    const anyEl = el as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };
    if (typeof anyEl.setSinkId !== 'function') return false;
    try {
      await anyEl.setSinkId(sinkId);
      return true;
    } catch {
      return false;
    }
  }

  private async playFile(
    src: string,
    mode: ActiveCallAudioMode,
    loop: boolean,
    volumeOverride?: number,
    onEndedCb?: () => void
  ) {
    if (this.activeSrc === src && this.activeAudio && this.activeMode === mode) {
      this.activeAudio.volume = this.resolveTargetVolume(mode, volumeOverride);
      if (this.activeAudio.paused && this.gestureUnlocked) {
        void this.activeAudio.play().catch(() => {});
      }
      return;
    }

    this.stopAll();
    const seq = ++this.playSeq;

    const audio = new Audio(src);
    audio.loop = loop;
    audio.preload = 'auto';
    audio.muted = false;
    audio.volume = this.resolveTargetVolume(mode, volumeOverride);

    if (this.preferredSinkId && this.preferredSinkId !== 'default') {
      await this.tryApplySinkId(audio, this.preferredSinkId);
      if (this.playSeq !== seq) return;
    }

    this.activeAudio = audio;
    this.activeMode = mode;
    this.activeSrc = src;

    if (!loop) {
      audio.onended = () => {
        if (this.activeAudio === audio && this.playSeq === seq) {
          this.stopAll();
          onEndedCb?.();
        }
      };
    }

    try {
      await audio.play();
      if (this.playSeq !== seq) {
        audio.pause();
        audio.removeAttribute('src');
        return;
      }
      this.blockedListener?.(false);
    } catch (err: any) {
      if (this.playSeq !== seq) return;
      if (err?.name === 'NotAllowedError') {
        this.blockedListener?.(true);
      } else {
        console.error('[CallAudio:Error]', { error: err?.message || String(err), mode, src });
      }
    }
  }

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      this.audioCtx = new AudioCtx();
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  private playSynthToneSequence(
    mode: ActiveCallAudioMode,
    totalDurationMs: number,
    steps: Array<{ offsetSec: number; durationSec: number; freqs: number[]; type?: OscillatorType; gainScale?: number }>
  ) {
    this.stopAll();
    const ctx = this.ensureAudioContext();
    if (!ctx) return;

    const seq = ++this.playSeq;
    this.activeMode = mode;
    const settingsVol = this.getSettings().volume;
    const basePeak = (this.speakerOn ? 0.11 : 0.045) * Math.max(0.15, settingsVol);

    try {
      for (const step of steps) {
        const gain = ctx.createGain();
        const peak = basePeak * (step.gainScale ?? 1);
        const startTime = ctx.currentTime + step.offsetSec;
        gain.gain.setValueAtTime(0.0001, startTime);
        gain.gain.exponentialRampToValueAtTime(Math.max(0.001, peak), startTime + 0.02);
        gain.gain.setValueAtTime(Math.max(0.001, peak), startTime + Math.max(0.03, step.durationSec - 0.03));
        gain.gain.exponentialRampToValueAtTime(0.0001, startTime + step.durationSec);
        gain.connect(ctx.destination);

        for (const freq of step.freqs) {
          const osc = ctx.createOscillator();
          osc.type = step.type || 'sine';
          osc.frequency.value = freq;
          osc.connect(gain);
          osc.start(startTime);
          osc.stop(startTime + step.durationSec + 0.02);
          this.activeOscillators.push(osc);
        }
      }

      const doneId = window.setTimeout(() => {
        if (this.playSeq === seq && this.activeMode === mode) {
          this.stopAll();
        }
      }, totalDurationMs);
      this.toneTimerIds.push(doneId);
    } catch {
      this.activeMode = 'none';
    }
  }

  playCallerWaitingChime() {
    void this.playFile(CALL_AUDIO_FILES.unavailableWaiting, 'caller_waiting', true);
  }

  playCallerPhoneRinging() {
    void this.playFile(CALL_AUDIO_FILES.unavailableWaiting, 'caller_waiting', true);
  }

  playCallerUnavailableWaiting() {
    void this.playFile(CALL_AUDIO_FILES.unavailableWaiting, 'caller_unavailable', true);
  }

  /**
   * Plays incoming ringtone + optional continuous device vibration respecting user settings.
   */
  async playIncomingRing(): Promise<void> {
    const settings = this.getSettings();
    const src = CALL_AUDIO_FILES.incomingMelodic;

    if (settings.incomingSoundEnabled && settings.volume > 0.01) {
      await this.playFile(src, 'incoming_ring', true, settings.volume);
    } else {
      this.stopAll();
      this.activeMode = 'incoming_ring';
    }

    if (settings.vibrationEnabled) {
      this.startVibrationLoop();
    }
  }

  /** Busy dual-tone alert (480 + 620 Hz) */
  playBusyTone() {
    this.playSynthToneSequence('busy_tone', 1350, [
      { offsetSec: 0.02, durationSec: 0.3, freqs: [480, 620] },
      { offsetSec: 0.45, durationSec: 0.3, freqs: [480, 620] },
      { offsetSec: 0.88, durationSec: 0.3, freqs: [480, 620] },
    ]);
  }

  /** Rejected call descending two-tone cue */
  playRejectedTone() {
    this.playSynthToneSequence('rejected_tone', 780, [
      { offsetSec: 0.02, durationSec: 0.22, freqs: [523.25], type: 'triangle' },
      { offsetSec: 0.28, durationSec: 0.34, freqs: [392.0], type: 'triangle' },
    ]);
  }

  /** Missed call soft two-note cue */
  playMissedTone() {
    this.playSynthToneSequence('missed_tone', 900, [
      { offsetSec: 0.02, durationSec: 0.25, freqs: [440], type: 'sine', gainScale: 0.75 },
      { offsetSec: 0.34, durationSec: 0.42, freqs: [349.23], type: 'sine', gainScale: 0.6 },
    ]);
  }

  /** Warm hangup chime when a connected call ends */
  playEndedTone() {
    this.playSynthToneSequence('ended_tone', 620, [
      { offsetSec: 0.02, durationSec: 0.16, freqs: [587.33], type: 'sine', gainScale: 0.85 },
      { offsetSec: 0.2, durationSec: 0.28, freqs: [440], type: 'sine', gainScale: 0.7 },
    ]);
  }

  /** Distinct failure/error low alert pulse */
  playFailedTone() {
    this.playSynthToneSequence('failed_tone', 950, [
      { offsetSec: 0.02, durationSec: 0.16, freqs: [311.13], type: 'sawtooth', gainScale: 0.55 },
      { offsetSec: 0.24, durationSec: 0.16, freqs: [261.63], type: 'sawtooth', gainScale: 0.55 },
      { offsetSec: 0.46, durationSec: 0.28, freqs: [220.0], type: 'sawtooth', gainScale: 0.55 },
    ]);
  }

  previewSound(which: keyof typeof CALL_AUDIO_FILES) {
    void this.playFile(CALL_AUDIO_FILES[which], 'preview', false);
  }

  async previewRingtoneConfig(params: {
    presetId?: CallRingtonePresetId | string;
    volume?: number;
    customPreviewUrl?: string | null;
    onEnded?: () => void;
  }): Promise<void> {
    const src =
      params.presetId === 'waiting' || params.presetId === 'chime'
        ? CALL_AUDIO_FILES.unavailableWaiting
        : CALL_AUDIO_FILES.incomingMelodic;
    await this.playFile(src, 'preview', false, params.volume, params.onEnded);
  }

  async inspectAudioOutputCapabilities(): Promise<AudioOutputCapabilityReport> {
    const sinkIdSupported =
      typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return {
        sinkIdSupported: false,
        devices: [],
        hasDistinctOutputs: false,
        hasDedicatedEarpiece: false,
        limitationReason:
          'Trình duyệt này không hỗ trợ liệt kê hoặc chuyển phần cứng đầu ra âm thanh.',
      };
    }

    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const outputs = all.filter((d) => d.kind === 'audiooutput');
      const hasDistinctOutputs = outputs.length > 1;
      const hasDedicatedEarpiece = outputs.some((d) =>
        /earpiece|receiver|handset|communications|headset|headphone|bluetooth|tai nghe/i.test(
          d.label || ''
        )
      );

      let limitationReason: string | null = null;
      if (!sinkIdSupported) {
        limitationReason =
          'Trình duyệt trên thiết bị này không hỗ trợ chuyển trực tiếp đầu ra loa (setSinkId); âm thanh phát qua đầu ra hệ thống hiện tại.';
      } else if (!hasDistinctOutputs) {
        limitationReason =
          'Thiết bị chỉ hiển thị 1 đầu ra âm thanh mặc định; trình duyệt web không cho phép ép loa thoại phần cứng riêng biệt.';
      }

      return {
        sinkIdSupported,
        devices: outputs,
        hasDistinctOutputs,
        hasDedicatedEarpiece,
        limitationReason,
      };
    } catch {
      return {
        sinkIdSupported,
        devices: [],
        hasDistinctOutputs: false,
        hasDedicatedEarpiece: false,
        limitationReason:
          'Chưa đọc được danh sách thiết bị âm thanh cho tới khi quyền micro được cấp.',
      };
    }
  }

  async applyOutputRouting(params: {
    speakerOn: boolean;
    preferredDeviceId?: string;
    extraAudioElements?: HTMLAudioElement[];
  }): Promise<OutputRoutingResult> {
    const { speakerOn, preferredDeviceId, extraAudioElements = [] } = params;
    this.speakerOn = speakerOn;
    if (preferredDeviceId) {
      this.preferredSinkId = preferredDeviceId;
    }

    const targets: HTMLAudioElement[] = [];
    if (this.activeAudio) targets.push(this.activeAudio);
    for (const el of extraAudioElements) {
      if (el && !targets.includes(el)) targets.push(el);
    }

    const callVolume = speakerOn ? 1.0 : 0.4;
    for (const el of targets) {
      el.muted = false;
      el.volume =
        el === this.activeAudio ? this.resolveTargetVolume(this.activeMode) : callVolume;
    }

    const cap = await this.inspectAudioOutputCapabilities();
    if (!cap.sinkIdSupported) {
      return {
        speakerOn,
        hardwareSwitched: false,
        appliedSinkId: 'default',
        limitationReason: cap.limitationReason || undefined,
      };
    }

    let chosenDevice: MediaDeviceInfo | undefined;
    if (preferredDeviceId && preferredDeviceId !== 'default') {
      chosenDevice = cap.devices.find((d) => d.deviceId === preferredDeviceId);
    } else if (!speakerOn) {
      chosenDevice = cap.devices.find((d) =>
        /earpiece|receiver|handset|communications|headset|headphone|bluetooth|tai nghe/i.test(
          d.label || ''
        )
      );
    } else {
      chosenDevice =
        cap.devices.find((d) => /speaker|loud|loa ngoài|external/i.test(d.label || '')) ||
        cap.devices.find((d) => d.deviceId === 'default');
    }

    const targetSinkId = chosenDevice?.deviceId || preferredDeviceId || 'default';
    let switchedCount = 0;
    for (const el of targets) {
      if (await this.tryApplySinkId(el, targetSinkId)) {
        switchedCount += 1;
      }
    }

    const hardwareSwitched = Boolean(
      cap.sinkIdSupported &&
        ((preferredDeviceId && preferredDeviceId !== 'default' && switchedCount > 0) ||
          (chosenDevice && chosenDevice.deviceId !== 'default' && switchedCount > 0))
    );

    if (hardwareSwitched) {
      this.preferredSinkId = targetSinkId;
    }

    return {
      speakerOn,
      hardwareSwitched,
      appliedSinkId: targetSinkId,
      appliedLabel: chosenDevice?.label || undefined,
      limitationReason: hardwareSwitched ? undefined : cap.limitationReason || undefined,
    };
  }

  async unlockPlayback(): Promise<boolean> {
    this.gestureUnlocked = true;
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      await this.audioCtx.resume().catch(() => {});
    }
    if (!this.activeAudio) return false;
    try {
      await this.activeAudio.play();
      this.blockedListener?.(false);
      return true;
    } catch {
      return false;
    }
  }
}

export const callAudioManager = new CallAudioManager();
