export interface StickerItem {
  id: string;
  pack: 'Tami Daily' | 'Tami Vibe';
  label: string;
  accent: string;
}

export const QUICK_REACTION_EMOJIS = ['❤️', '👍', '😂', '😮', '🔥'] as const;

export const EMOJI_CATEGORIES: Array<{ id: string; label: string; emojis: string[] }> = [
  {
    id: 'smileys',
    label: 'Cảm xúc',
    emojis: [
      '😀', '😄', '😁', '😆', '🥹', '😅', '😂', '🤣',
      '😊', '😇', '🙂', '😉', '😍', '🥰', '😘', '😋',
      '😎', '🤩', '🥳', '🤔', '🤗', '🤭', '😴', '😭',
      '😤', '😡', '🤯', '😱', '🙏', '👏', '👍', '❤️',
    ],
  },
  {
    id: 'gestures',
    label: 'Cử chỉ',
    emojis: [
      '👋', '🤚', '👌', '✌️', '🤞', '🤟', '🤘', '🤙',
      '👈', '👉', '👆', '👇', '👍', '👎', '✊', '👊',
      '🙌', '👐', '🤝', '🫶', '💪', '✍️', '🙏', '🔥',
    ],
  },
  {
    id: 'objects',
    label: 'Biểu tượng',
    emojis: [
      '✨', '🎉', '🎊', '💯', '❤️', '🧡', '💛', '💚',
      '💙', '💜', '☕', '🍵', '🎧', '📷', '💻', '📱',
      '📞', '🎥', '🔒', '🚀', '🌟', '☀️', '🌙', '🌈',
    ],
  },
];

export const TAMI_STICKERS: StickerItem[] = [
  { id: 'stk-hi', pack: 'Tami Daily', label: 'Xin chào', accent: 'from-amber-400/20 to-orange-500/20' },
  { id: 'stk-love', pack: 'Tami Daily', label: 'Thả tim', accent: 'from-rose-400/20 to-orange-500/20' },
  { id: 'stk-coffee', pack: 'Tami Daily', label: 'Cà phê sáng', accent: 'from-amber-300/20 to-yellow-500/20' },
  { id: 'stk-fire', pack: 'Tami Daily', label: 'Tuyệt vời', accent: 'from-orange-500/20 to-red-500/20' },
  { id: 'stk-clap', pack: 'Tami Daily', label: 'Hoan hô', accent: 'from-yellow-400/20 to-orange-400/20' },
  { id: 'stk-laugh', pack: 'Tami Daily', label: 'Vui quá', accent: 'from-amber-400/20 to-orange-500/20' },
  { id: 'stk-cool', pack: 'Tami Vibe', label: 'Ngầu đét', accent: 'from-cyan-400/20 to-blue-500/20' },
  { id: 'stk-sleep', pack: 'Tami Vibe', label: 'Ngủ ngon', accent: 'from-indigo-400/20 to-purple-500/20' },
  { id: 'stk-music', pack: 'Tami Vibe', label: 'Chill nhạc', accent: 'from-fuchsia-400/20 to-pink-500/20' },
  { id: 'stk-ok', pack: 'Tami Vibe', label: 'Đồng ý', accent: 'from-emerald-400/20 to-teal-500/20' },
  { id: 'stk-hug', pack: 'Tami Vibe', label: 'Ôm cái nào', accent: 'from-amber-400/20 to-rose-400/20' },
  { id: 'stk-rocket', pack: 'Tami Vibe', label: 'Triển thôi', accent: 'from-orange-400/20 to-violet-500/20' },
];

const FAVORITE_STICKERS_KEY = 'tami_favorite_stickers_v1';
const RECENT_STICKERS_KEY = 'tami_recent_stickers_v1';

export function getFavoriteStickerIds(): string[] {
  try {
    const raw = localStorage.getItem(FAVORITE_STICKERS_KEY);
    return raw ? (JSON.parse(raw) as string[]) : ['stk-hi', 'stk-love', 'stk-fire'];
  } catch {
    return ['stk-hi', 'stk-love', 'stk-fire'];
  }
}

export function toggleFavoriteStickerId(id: string): string[] {
  const current = getFavoriteStickerIds();
  const next = current.includes(id) ? current.filter((x) => x !== id) : [id, ...current];
  try {
    localStorage.setItem(FAVORITE_STICKERS_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

export function getRecentStickerIds(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_STICKERS_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

export function pushRecentStickerId(id: string): string[] {
  const current = getRecentStickerIds().filter((x) => x !== id);
  const next = [id, ...current].slice(0, 12);
  try {
    localStorage.setItem(RECENT_STICKERS_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}
