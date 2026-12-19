export interface ChatTtsSettings {
  rate: number;
  preferVietnamese: boolean;
}

const STORAGE_KEY = 'tami_chat_tts_settings_v1';

export const DEFAULT_CHAT_TTS_SETTINGS: ChatTtsSettings = {
  rate: 1.0,
  preferVietnamese: true,
};

type TtsStateListener = (activeMessageId: string | null) => void;
const stateListeners = new Set<TtsStateListener>();
let currentMessageId: string | null = null;
let cachedVoices: SpeechSynthesisVoice[] = [];
let voicesHookInstalled = false;

function notifyState() {
  stateListeners.forEach((cb) => cb(currentMessageId));
}

function isVietnameseLikely(text: string): boolean {
  return /[ăâđêôơưàáạảãèéẹẻẽìíịỉĩòóọỏõùúụủũỳýỵỷỹ]/i.test(text);
}

function ensureVoicesLoaded(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  if (!voicesHookInstalled) {
    voicesHookInstalled = true;
    try {
      window.speechSynthesis.addEventListener('voiceschanged', () => {
        cachedVoices = window.speechSynthesis.getVoices() || [];
      });
    } catch {
      // Ignore environments without voiceschanged event
    }
  }
  const fresh = window.speechSynthesis.getVoices();
  if (Array.isArray(fresh) && fresh.length > 0) {
    cachedVoices = fresh;
  }
  return cachedVoices;
}

function pickBestVoice(text: string, preferVietnamese: boolean): SpeechSynthesisVoice | null {
  const voices = ensureVoicesLoaded();
  if (voices.length === 0) return null;

  const looksVi = preferVietnamese || isVietnameseLikely(text);
  if (looksVi) {
    const viExact =
      voices.find((v) => v.lang.toLowerCase() === 'vi-vn' && v.localService) ||
      voices.find((v) => v.lang.toLowerCase() === 'vi-vn') ||
      voices.find((v) => v.lang.toLowerCase().startsWith('vi'));
    if (viExact) return viExact;
  }

  const enMatch =
    voices.find((v) => v.lang.toLowerCase().startsWith('en') && v.localService) ||
    voices.find((v) => v.lang.toLowerCase().startsWith('en'));
  return enMatch || voices.find((v) => v.default) || voices[0] || null;
}

export function loadChatTtsSettings(): ChatTtsSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_CHAT_TTS_SETTINGS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CHAT_TTS_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<ChatTtsSettings>;
    const rate =
      typeof parsed.rate === 'number' && Number.isFinite(parsed.rate)
        ? Math.min(1.6, Math.max(0.7, parsed.rate))
        : DEFAULT_CHAT_TTS_SETTINGS.rate;
    return {
      rate,
      preferVietnamese:
        typeof parsed.preferVietnamese === 'boolean' ? parsed.preferVietnamese : true,
    };
  } catch {
    return { ...DEFAULT_CHAT_TTS_SETTINGS };
  }
}

export function saveChatTtsSettings(next: Partial<ChatTtsSettings>): ChatTtsSettings {
  const current = loadChatTtsSettings();
  const merged: ChatTtsSettings = {
    rate:
      typeof next.rate === 'number' && Number.isFinite(next.rate)
        ? Math.min(1.6, Math.max(0.7, next.rate))
        : current.rate,
    preferVietnamese:
      typeof next.preferVietnamese === 'boolean'
        ? next.preferVietnamese
        : current.preferVietnamese,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // Ignore storage quota errors
    }
  }
  return merged;
}

export const chatTtsManager = {
  isSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      typeof window.SpeechSynthesisUtterance === 'function'
    );
  },

  getActiveMessageId(): string | null {
    return currentMessageId;
  },

  subscribe(listener: TtsStateListener): () => void {
    stateListeners.add(listener);
    return () => {
      stateListeners.delete(listener);
    };
  },

  stop() {
    if (this.isSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cancel errors
      }
    }
    if (currentMessageId !== null) {
      currentMessageId = null;
      notifyState();
    }
  },

  speak(
    messageId: string,
    rawText: string,
    options?: {
      rate?: number;
      preferVietnamese?: boolean;
      onError?: (reason: string) => void;
    }
  ): boolean {
    if (!this.isSupported()) {
      options?.onError?.('Trình duyệt của bạn chưa hỗ trợ chuyển văn bản thành giọng nói.');
      return false;
    }

    const cleaned = rawText
      .replace(/https?:\/\/\S+/g, ' liên kết ')
      .replace(/\*+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleaned) {
      options?.onError?.('Tin nhắn không có nội dung văn bản để đọc.');
      return false;
    }

    // Clicking the currently speaking message toggles it off.
    if (currentMessageId === messageId && window.speechSynthesis.speaking) {
      this.stop();
      return false;
    }

    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }

    const saved = loadChatTtsSettings();
    const rate = options?.rate ?? saved.rate;
    const preferVi = options?.preferVietnamese ?? saved.preferVietnamese;
    const utterance = new SpeechSynthesisUtterance(cleaned);
    utterance.rate = Math.min(1.6, Math.max(0.7, rate));
    utterance.pitch = 1.0;

    const voice = pickBestVoice(cleaned, preferVi);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    } else {
      utterance.lang = isVietnameseLikely(cleaned) || preferVi ? 'vi-VN' : 'en-US';
    }

    currentMessageId = messageId;
    notifyState();

    utterance.onend = () => {
      if (currentMessageId === messageId) {
        currentMessageId = null;
        notifyState();
      }
    };

    utterance.onerror = (ev) => {
      if (currentMessageId === messageId) {
        currentMessageId = null;
        notifyState();
      }
      if (ev.error !== 'interrupted' && ev.error !== 'canceled') {
        options?.onError?.('Không thể phát giọng đọc lúc này. Vui lòng thử lại.');
      }
    };

    try {
      window.speechSynthesis.speak(utterance);
      return true;
    } catch {
      currentMessageId = null;
      notifyState();
      options?.onError?.('Không thể khởi tạo giọng đọc trên thiết bị này.');
      return false;
    }
  },
};
