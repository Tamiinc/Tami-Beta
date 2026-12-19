export type MessageFilterMode = 'hide' | 'mask';

export interface MessageFilterSettings {
  enabled: boolean;
  mode: MessageFilterMode;
}

export interface MessageSafetyResult {
  isUnsafe: boolean;
  categories: Array<'profanity' | 'harassment' | 'threat' | 'scam'>;
  matchedCount: number;
  maskedText: string;
}

const STORAGE_KEY = 'tami_msg_safety_filter_v1';

export const DEFAULT_MESSAGE_FILTER_SETTINGS: MessageFilterSettings = {
  enabled: true,
  mode: 'hide',
};

type FilterListener = (settings: MessageFilterSettings) => void;
const listeners = new Set<FilterListener>();

export function loadMessageFilterSettings(): MessageFilterSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_MESSAGE_FILTER_SETTINGS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_MESSAGE_FILTER_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<MessageFilterSettings>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      mode: parsed.mode === 'mask' ? 'mask' : 'hide',
    };
  } catch {
    return { ...DEFAULT_MESSAGE_FILTER_SETTINGS };
  }
}

export function saveMessageFilterSettings(
  next: Partial<MessageFilterSettings>
): MessageFilterSettings {
  const current = loadMessageFilterSettings();
  const merged: MessageFilterSettings = {
    enabled: typeof next.enabled === 'boolean' ? next.enabled : current.enabled,
    mode: next.mode === 'mask' ? 'mask' : next.mode === 'hide' ? 'hide' : current.mode,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // Ignore storage quota errors
    }
  }
  listeners.forEach((cb) => cb(merged));
  return merged;
}

export function subscribeMessageFilterSettings(cb: FilterListener): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

interface FilterRule {
  category: 'profanity' | 'harassment' | 'threat' | 'scam';
  /** Normalized ASCII lowercase phrase (no diacritics, single spaces). */
  phrase: string;
  /** Optional strict accented-only match to avoid false positives on benign unaccented words. */
  accentedOnly?: boolean;
}

const FILTER_RULES: FilterRule[] = [
  // Vietnamese profanity (accented-safe multi-word & distinct vulgar terms)
  { category: 'profanity', phrase: 'địt', accentedOnly: true },
  { category: 'profanity', phrase: 'địt mẹ' },
  { category: 'profanity', phrase: 'dit me' },
  { category: 'profanity', phrase: 'đụ', accentedOnly: true },
  { category: 'profanity', phrase: 'đụ má' },
  { category: 'profanity', phrase: 'du ma' },
  { category: 'profanity', phrase: 'đm' },
  { category: 'profanity', phrase: 'đcm' },
  { category: 'profanity', phrase: 'đkm' },
  { category: 'profanity', phrase: 'đéo', accentedOnly: true },
  { category: 'profanity', phrase: 'deo me' },
  { category: 'profanity', phrase: 'vãi lồn' },
  { category: 'profanity', phrase: 'vai lon' },
  { category: 'profanity', phrase: 'vãi cặc' },
  { category: 'profanity', phrase: 'vai cac' },
  { category: 'profanity', phrase: 'lồn', accentedOnly: true },
  { category: 'profanity', phrase: 'cặc', accentedOnly: true },
  { category: 'profanity', phrase: 'buồi', accentedOnly: true },
  { category: 'profanity', phrase: 'đĩ', accentedOnly: true },
  { category: 'profanity', phrase: 'con đĩ' },
  { category: 'profanity', phrase: 'thằng chó' },
  { category: 'profanity', phrase: 'con chó' },
  { category: 'profanity', phrase: 'mẹ mày' },
  { category: 'profanity', phrase: 'bố mày' },
  { category: 'profanity', phrase: 'cha mày' },
  { category: 'profanity', phrase: 'đồ ngu' },
  { category: 'profanity', phrase: 'óc chó' },
  { category: 'profanity', phrase: 'súc vật' },
  { category: 'profanity', phrase: 'mất dạy' },
  { category: 'profanity', phrase: 'vô học' },
  { category: 'profanity', phrase: 'clgt' },
  { category: 'profanity', phrase: 'vcl' },
  { category: 'profanity', phrase: 'vl' },
  { category: 'profanity', phrase: 'cc' },

  // English profanity
  { category: 'profanity', phrase: 'fuck' },
  { category: 'profanity', phrase: 'fucking' },
  { category: 'profanity', phrase: 'motherfucker' },
  { category: 'profanity', phrase: 'shit' },
  { category: 'profanity', phrase: 'bullshit' },
  { category: 'profanity', phrase: 'bitch' },
  { category: 'profanity', phrase: 'asshole' },
  { category: 'profanity', phrase: 'bastard' },
  { category: 'profanity', phrase: 'dickhead' },
  { category: 'profanity', phrase: 'whore' },
  { category: 'profanity', phrase: 'slut' },
  { category: 'profanity', phrase: 'cunt' },
  { category: 'profanity', phrase: 'wtf' },
  { category: 'profanity', phrase: 'stfu' },

  // Harassment & self-harm / violence threats
  { category: 'harassment', phrase: 'cút đi' },
  { category: 'harassment', phrase: 'câm mồm' },
  { category: 'harassment', phrase: 'ngậm mồm' },
  { category: 'harassment', phrase: 'đần độn' },
  { category: 'harassment', phrase: 'kill yourself' },
  { category: 'harassment', phrase: 'kys' },
  { category: 'threat', phrase: 'giết mày' },
  { category: 'threat', phrase: 'chém chết' },
  { category: 'threat', phrase: 'đập chết' },
  { category: 'threat', phrase: 'đánh chết' },
  { category: 'threat', phrase: 'i will kill you' },
  { category: 'threat', phrase: 'gonna kill you' },
  { category: 'threat', phrase: 'bomb threat' },

  // Unsafe scam / phishing phrases
  { category: 'scam', phrase: 'chuyển khoản nhận thưởng' },
  { category: 'scam', phrase: 'cung cấp mã otp' },
  { category: 'scam', phrase: 'gui ma otp' },
  { category: 'scam', phrase: 'gửi mã otp' },
  { category: 'scam', phrase: 'send your otp' },
  { category: 'scam', phrase: 'share your password' },
  { category: 'scam', phrase: 'free crypto giveaway' },
  { category: 'scam', phrase: 'việc nhẹ lương cao' },
];

function stripVietnameseAccents(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildTokenBoundaryRegex(phrase: string): RegExp {
  // Unicode-aware token boundaries so accented letters (e.g., đ, ă, â, ô, ư) are handled properly.
  return new RegExp(`(^|[^\\p{L}\\p{N}])(${escapeRegex(phrase)})(?=[^\\p{L}\\p{N}]|$)`, 'giu');
}

const COMPILED_RULES = FILTER_RULES.map((rule) => {
  const lowerPhrase = rule.phrase.toLowerCase();
  const normalizedPhrase = stripVietnameseAccents(lowerPhrase);
  return {
    category: rule.category,
    accentedOnly: Boolean(rule.accentedOnly),
    phraseLen: lowerPhrase.length,
    rawRegex: buildTokenBoundaryRegex(lowerPhrase),
    normRegex: buildTokenBoundaryRegex(normalizedPhrase),
  };
}).sort((a, b) => b.phraseLen - a.phraseLen);

function maskMatch(segment: string): string {
  const chars = Array.from(segment);
  if (chars.length <= 2) return '*'.repeat(chars.length);
  return chars
    .map((ch) => (ch === ' ' ? ' ' : '*'))
    .join('');
}

/**
 * Analyzes message text for profanity, harassment, threats, or scam phrases.
 * Returns whether it is unsafe, the matched categories, and a masked version.
 */
export function analyzeMessageSafety(text: string): MessageSafetyResult {
  if (!text || typeof text !== 'string' || !text.trim()) {
    return { isUnsafe: false, categories: [], matchedCount: 0, maskedText: text || '' };
  }

  const categories = new Set<'profanity' | 'harassment' | 'threat' | 'scam'>();
  let matchedCount = 0;

  // Track character indices to mask on the original string (safe against diacritics length mismatches
  // by building a char-by-char index map between normalized string and original string).
  const origChars = Array.from(text);
  const maskFlags = new Array<boolean>(origChars.length).fill(false);

  // Check accented/raw rules first
  for (const rule of COMPILED_RULES) {
    rule.rawRegex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rule.rawRegex.exec(text)) !== null) {
      const lead = m[1] || '';
      const hit = m[2] || '';
      const startCodeUnit = m.index + lead.length;
      const endCodeUnit = startCodeUnit + hit.length;

      // Map UTF-16 code unit range to code point indices
      const startIdx = Array.from(text.slice(0, startCodeUnit)).length;
      const endIdx = startIdx + Array.from(hit).length;

      let alreadyFullyMasked = true;
      for (let i = startIdx; i < endIdx && i < maskFlags.length; i++) {
        if (!maskFlags[i]) {
          alreadyFullyMasked = false;
          maskFlags[i] = true;
        }
      }
      if (!alreadyFullyMasked) {
        matchedCount += 1;
        categories.add(rule.category);
      }
    }

    if (rule.accentedOnly) continue;

    // Also run accent-insensitive matching for unaccented bypasses (e.g., "dit me", "gui ma otp")
    let normText = '';
    const normToOrigIdx: number[] = [];
    for (let i = 0; i < origChars.length; i++) {
      const stripped = stripVietnameseAccents(origChars[i]).toLowerCase();
      for (const ch of Array.from(stripped)) {
        normText += ch;
        normToOrigIdx.push(i);
      }
    }

    rule.normRegex.lastIndex = 0;
    let nm: RegExpExecArray | null;
    while ((nm = rule.normRegex.exec(normText)) !== null) {
      const lead = nm[1] || '';
      const hit = nm[2] || '';
      const normStart = Array.from(normText.slice(0, nm.index + lead.length)).length;
      const normEnd = normStart + Array.from(hit).length;

      let alreadyFullyMasked = true;
      for (let ni = normStart; ni < normEnd && ni < normToOrigIdx.length; ni++) {
        const oi = normToOrigIdx[ni];
        if (!maskFlags[oi]) {
          alreadyFullyMasked = false;
          maskFlags[oi] = true;
        }
      }
      if (!alreadyFullyMasked) {
        matchedCount += 1;
        categories.add(rule.category);
      }
    }
  }

  if (matchedCount === 0) {
    return {
      isUnsafe: false,
      categories: [],
      matchedCount: 0,
      maskedText: text,
    };
  }

  const maskedText = origChars
    .map((ch, idx) => (maskFlags[idx] ? maskMatch(ch) : ch))
    .join('');

  return {
    isUnsafe: true,
    categories: Array.from(categories),
    matchedCount,
    maskedText,
  };
}

export function getSafetyCategoryLabel(
  category: 'profanity' | 'harassment' | 'threat' | 'scam'
): string {
  switch (category) {
    case 'profanity':
      return 'Từ ngữ thô tục';
    case 'harassment':
      return 'Ngôn từ quấy rối';
    case 'threat':
      return 'Nội dung đe dọa';
    case 'scam':
      return 'Cảnh báo lừa đảo / mã OTP';
  }
}
