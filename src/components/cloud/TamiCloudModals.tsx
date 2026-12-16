import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Check,
  Copy,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Info,
  Link2,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Avatar } from '@/src/components/ui/Avatar';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import { Modal } from '@/src/components/ui/Modal';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import { formatCloudBytes } from '@/src/lib/cloud/tamiCloudService';
import {
  TAMI_CLOUD_CONVERSATION_PREFIX,
  TAMI_CLOUD_LOGO_URL,
  TAMI_CLOUD_QUOTA_BYTES,
  type ChatConversation,
  type TamiCloudItem,
  type TamiCloudLimitsInfo,
  type TamiCloudLinkPreview,
  type TamiCloudProcessingMode,
  type TamiCloudQuota,
  type TamiCloudSettings,
} from '@/src/types/tami';

export function TamiCloudQuotaModal({
  open,
  onClose,
  quota,
  onOpenDocuments,
}: {
  open: boolean;
  onClose: () => void;
  quota: TamiCloudQuota | null;
  onOpenDocuments: () => void;
}) {
  const totalBytes = quota?.quotaBytes || TAMI_CLOUD_QUOTA_BYTES;
  const usedBytes = Math.max(0, quota?.usedBytes || 0);
  const freeBytes = Math.max(0, totalBytes - usedBytes);
  const pct = Math.min(100, Math.round(((usedBytes / totalBytes) * 100) * 10) / 10);
  const is80 = pct >= 80 && pct < 95;
  const is95 = pct >= 95 && pct < 100;
  const is100 = pct >= 100;

  const breakdown = quota?.breakdown || {
    image: 0,
    video: 0,
    file: 0,
    audio: 0,
    link: 0,
    text: 0,
  };

  return (
    <Modal open={open} onClose={onClose} title="Dung lượng lưu trữ Tami Cloud" maxWidthClass="max-w-md" darkSurface>
      <div className="space-y-4 py-1 text-white">
        <div className="flex items-center gap-3 p-3.5 rounded-2xl bg-black/70 border border-white/10">
          <div className="relative shrink-0 w-11 h-11 rounded-full overflow-hidden bg-gradient-to-tr from-[#1E2330] to-[#121622] border border-white/15 shadow-md flex items-center justify-center">
            <img
              src={TAMI_CLOUD_LOGO_URL}
              alt="Tami Cloud"
              className="w-full h-full object-cover select-none scale-105"
              draggable={false}
            />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-white">Không gian lưu trữ cá nhân</p>
            <p className="text-xs text-white/60">Hạn mức miễn phí 5 GB riêng biệt cho tài khoản của bạn</p>
          </div>
        </div>

        {/* Horizontal Progress Bar */}
        <div className="p-4 rounded-2xl bg-[#0D0F14] border border-white/10 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <p className="text-xs text-white/60">Mức sử dụng hiện tại</p>
              <p className="text-2xl font-extrabold text-white tabular-nums mt-0.5">
                {pct}%
              </p>
            </div>
            <div className="text-right tabular-nums">
              <p className="text-sm font-bold text-white">{formatCloudBytes(usedBytes)}</p>
              <p className="text-xs text-white/55">trên tổng {formatCloudBytes(totalBytes)}</p>
            </div>
          </div>

          <div className="w-full h-3.5 rounded-full bg-white/[0.10] overflow-hidden p-0.5">
            <div
              className={`h-full rounded-full transition-all duration-700 ease-out ${
                is100
                  ? 'bg-gradient-to-r from-rose-500 to-red-600'
                  : is95
                    ? 'bg-gradient-to-r from-amber-500 to-rose-500'
                    : 'bg-gradient-to-r from-[#FF9F0A] via-[#FF6A00] to-[#FF2E4C]'
              }`}
              style={{ width: `${Math.max(usedBytes > 0 ? 2 : 0, pct)}%` }}
            />
          </div>

          <div className="grid grid-cols-3 gap-2 pt-1 text-center">
            <div className="rounded-xl bg-white/[0.04] p-2.5">
              <p className="text-[11px] text-white/55">Đã sử dụng</p>
              <p className="text-xs font-bold text-white tabular-nums mt-0.5">
                {formatCloudBytes(usedBytes)}
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.04] p-2.5">
              <p className="text-[11px] text-white/55">Còn trống</p>
              <p className="text-xs font-bold text-emerald-400 tabular-nums mt-0.5">
                {formatCloudBytes(freeBytes)}
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.04] p-2.5">
              <p className="text-[11px] text-white/55">Tổng dung lượng</p>
              <p className="text-xs font-bold text-white tabular-nums mt-0.5">5 GB</p>
            </div>
          </div>
        </div>

        {(is80 || is95 || is100) && (
          <div
            className={`p-3.5 rounded-2xl border flex items-start gap-2.5 text-xs ${
              is100
                ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                : is95
                  ? 'bg-orange-500/15 border-orange-500/40 text-orange-200'
                  : 'bg-amber-500/15 border-amber-500/35 text-amber-200'
            }`}
          >
            <AlertTriangle strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">
                {is100
                  ? 'Dung lượng Tami Cloud đã đạt 100% (5 GB)'
                  : is95
                    ? 'Cảnh báo: Dung lượng gần đạt giới hạn (≥ 95%)'
                    : 'Cảnh báo: Dung lượng Tami Cloud sắp đầy (≥ 80%)'}
              </p>
              <p className="opacity-85 mt-0.5">
                {is100
                  ? 'Chức năng tải tệp mới đã tạm khóa. Hãy xóa bớt tệp cũ hoặc bản sao dư thừa để giải phóng dung lượng.'
                  : 'Bạn nên kiểm tra Tài liệu của tôi để dọn dẹp các tệp không còn cần thiết.'}
              </p>
            </div>
          </div>
        )}

        {/* Breakdown by type */}
        <div className="space-y-2 rounded-2xl bg-[#0D0F14] border border-white/10 p-3.5">
          <p className="text-xs font-bold text-white/80">Phân bổ theo định dạng</p>
          {[
            { label: 'Hình ảnh (bao gồm bản gốc T Cloud+)', bytes: breakdown.image },
            { label: 'Video', bytes: breakdown.video },
            { label: 'Tệp & Tài liệu', bytes: breakdown.file },
            { label: 'Âm thanh & Ghi âm', bytes: breakdown.audio },
            { label: 'Liên kết & Văn bản', bytes: breakdown.link + breakdown.text },
          ].map((row) => (
            <div key={row.label} className="flex items-center justify-between text-xs py-1">
              <span className="text-white/65">{row.label}</span>
              <span className="font-semibold text-white tabular-nums">
                {formatCloudBytes(row.bytes)}
              </span>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenDocuments();
          }}
          className="w-full min-h-[42px] rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-white inline-flex items-center justify-center gap-2 transition-colors"
        >
          <FolderOpen strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-amber-300" />
          <span>Quản lý trong Tài liệu của tôi</span>
        </button>
      </div>
    </Modal>
  );
}

export function TamiCloudSettingsModal({
  open,
  onClose,
  settings,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  settings: TamiCloudSettings | null;
  onSave: (patch: {
    defaultProcessingMode: TamiCloudProcessingMode;
    keepOriginalOnPlus: boolean;
    autoSaveLinks: boolean;
  }) => Promise<void>;
}) {
  const [defaultMode, setDefaultMode] = useState<TamiCloudProcessingMode>('normal');
  const [keepOrig, setKeepOrig] = useState(true);
  const [autoLinks, setAutoLinks] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !settings) return;
    setDefaultMode(settings.defaultProcessingMode || 'normal');
    setKeepOrig(settings.keepOriginalOnPlus ?? true);
    setAutoLinks(settings.autoSaveLinks ?? true);
  }, [open, settings]);

  return (
    <Modal open={open} onClose={onClose} title="Cài đặt Tami Cloud" maxWidthClass="max-w-md" darkSurface>
      <div className="space-y-4 py-1 text-white">
        <div className="p-3.5 rounded-2xl bg-[#0D0F14] border border-white/10 space-y-2.5">
          <p className="text-xs font-bold text-white/85">Tùy chọn gợi ý khi gửi ảnh</p>
          <p className="text-[11px] text-white/55">
            Bạn luôn có quyền chọn chế độ Thông thường hoặc T Cloud+ trước mỗi lần gửi ảnh.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setDefaultMode('normal')}
              className={`p-3 rounded-xl border text-left transition-colors ${
                defaultMode === 'normal'
                  ? 'bg-white/15 border-white/40 text-white'
                  : 'bg-white/[0.04] border-white/10 text-white/65'
              }`}
            >
              <p className="text-xs font-bold">Thông thường</p>
              <p className="text-[11px] opacity-75 mt-0.5">Giữ nguyên ảnh gốc</p>
            </button>
            <button
              type="button"
              onClick={() => setDefaultMode('tcloud_plus')}
              className={`p-3 rounded-xl border text-left transition-colors ${
                defaultMode === 'tcloud_plus'
                  ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                  : 'bg-white/[0.04] border-white/10 text-white/65'
              }`}
            >
              <p className="text-xs font-bold flex items-center gap-1">
                <Sparkles strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                <span>T Cloud+</span>
              </p>
              <p className="text-[11px] opacity-80 mt-0.5">Nâng chất lượng Leica</p>
            </button>
          </div>
        </div>

        <label className="flex items-start justify-between gap-3 p-3.5 rounded-2xl bg-[#0D0F14] border border-white/10 cursor-pointer">
          <div>
            <p className="text-xs font-bold text-white">Giữ lại ảnh gốc khi dùng T Cloud+</p>
            <p className="text-[11px] text-white/55 mt-0.5">
              Cho phép so sánh Trước/Sau và khôi phục bản gốc bất cứ lúc nào (tính dung lượng cả hai tệp).
            </p>
          </div>
          <input
            type="checkbox"
            checked={keepOrig}
            onChange={(e) => setKeepOrig(e.target.checked)}
            className="mt-0.5 w-4 h-4 accent-amber-400"
          />
        </label>

        <label className="flex items-start justify-between gap-3 p-3.5 rounded-2xl bg-[#0D0F14] border border-white/10 cursor-pointer">
          <div>
            <p className="text-xs font-bold text-white">Tự động lưu liên kết vào Tài liệu của tôi</p>
            <p className="text-[11px] text-white/55 mt-0.5">
              Các đường dẫn bạn gửi sẽ tự động xuất hiện trong danh mục Liên kết.
            </p>
          </div>
          <input
            type="checkbox"
            checked={autoLinks}
            onChange={(e) => setAutoLinks(e.target.checked)}
            className="mt-0.5 w-4 h-4 accent-amber-400"
          />
        </label>

        <button
          type="button"
          disabled={saving}
          onClick={async () => {
            setSaving(true);
            try {
              await onSave({
                defaultProcessingMode: defaultMode,
                keepOriginalOnPlus: keepOrig,
                autoSaveLinks: autoLinks,
              });
              onClose();
            } finally {
              setSaving(false);
            }
          }}
          className="w-full min-h-[42px] rounded-xl bg-gradient-to-r from-[#FF9F0A] to-[#FF2E4C] text-black font-bold text-sm flex items-center justify-center gap-2 hover:brightness-110 transition-all disabled:opacity-50"
        >
          {saving && <TamiGradientSpinner size={15} />}
          <span>Lưu cài đặt</span>
        </button>
      </div>
    </Modal>
  );
}

export function TamiCloudInfoModal({
  open,
  onClose,
  limits,
}: {
  open: boolean;
  onClose: () => void;
  limits: TamiCloudLimitsInfo | null;
}) {
  return (
    <Modal open={open} onClose={onClose} title="Thông tin lưu trữ Tami Cloud" maxWidthClass="max-w-md" darkSurface>
      <div className="space-y-3 py-1 text-white text-xs">
        <div className="flex items-center gap-3 p-3.5 rounded-2xl bg-black/70 border border-white/10">
          <img
            src={TAMI_CLOUD_LOGO_URL}
            alt="Tami Cloud"
            className="w-10 h-10 object-contain shrink-0"
          />
          <div>
            <p className="text-sm font-bold text-white">Tami Cloud · Đồng bộ đa thiết bị</p>
            <p className="text-[11px] text-white/60">Lưu trữ đám mây riêng gắn liền tài khoản Tami Chat</p>
          </div>
        </div>

        <div className="rounded-2xl bg-[#0D0F14] border border-white/10 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-white/60 flex items-center gap-1.5">
              <HardDrive strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-amber-300" />
              Hạn mức mỗi tài khoản
            </span>
            <span className="font-bold text-white">5 GB miễn phí</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-white/60 flex items-center gap-1.5">
              <ShieldCheck strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-emerald-400" />
              Bảo mật truy cập
            </span>
            <span className="font-semibold text-emerald-300">Authenticated Signed CDN</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-white/60 flex items-center gap-1.5">
              <Info strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-sky-400" />
              Giới hạn ảnh đơn lẻ
            </span>
            <span className="font-semibold text-white tabular-nums">
              {formatCloudBytes(limits?.maxImageBytes || 20 * 1024 * 1024)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-white/60 flex items-center gap-1.5">
              <Info strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-sky-400" />
              Giới hạn video / âm thanh đơn lẻ
            </span>
            <span className="font-semibold text-white tabular-nums">
              {formatCloudBytes(limits?.maxVideoAudioBytes || 100 * 1024 * 1024)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-white/60 flex items-center gap-1.5">
              <Info strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-sky-400" />
              Giới hạn tài liệu / tệp nén đơn lẻ
            </span>
            <span className="font-semibold text-white tabular-nums">
              {formatCloudBytes(limits?.maxDocumentBytes || 25 * 1024 * 1024)}
            </span>
          </div>
        </div>

        <p className="text-[11px] text-white/55 leading-relaxed px-1">
          Tệp tin được lưu trực tiếp trên hạ tầng lưu trữ đám mây và đồng bộ tức thời qua Firestore giữa điện thoại và máy tính. Bộ xử lý T Cloud+ chạy cục bộ không sử dụng AI biến đổi nội dung ảnh gốc.
        </p>
      </div>
    </Modal>
  );
}

export function TamiCloudLinkActionSheet({
  target,
  onClose,
  onCopy,
  onSaveToLinks,
}: {
  target: { item?: TamiCloudItem; preview: TamiCloudLinkPreview } | null;
  onClose: () => void;
  onCopy: (url: string) => void;
  onSaveToLinks: (target: { item?: TamiCloudItem; preview: TamiCloudLinkPreview }) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);

  if (!target) return null;
  const { preview, item } = target;
  const alreadySaved = Boolean(item?.kind === 'link' && item.savedToLinks);

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[135] bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-[#111319]/96 backdrop-blur-2xl border border-white/15 p-4 pb-6 sm:pb-4 space-y-3 text-white shadow-[0_-16px_48px_rgba(0,0,0,0.75)]"
      >
        <div className="w-10 h-1 rounded-full bg-white/20 mx-auto sm:hidden" />

        <div className="flex items-start justify-between gap-3 p-3 rounded-2xl bg-white/[0.04] border border-white/10">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-black/60 border border-white/10 flex items-center justify-center shrink-0 overflow-hidden">
              {preview.faviconUrl ? (
                <img
                  src={preview.faviconUrl}
                  alt={preview.domain}
                  className="w-5 h-5 object-contain"
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).style.display = 'none';
                  }}
                />
              ) : (
                <Link2 strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5 text-amber-300" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-white truncate">{preview.title || preview.domain}</p>
              <p className="text-[11px] text-amber-300 truncate">{preview.domain}</p>
              <p className="text-[11px] text-white/50 truncate mt-0.5">{preview.url}</p>
            </div>
          </div>
          <LiquidGlassCloseButton size="xs" tone="dark" onClick={onClose} ariaLabel="Đóng bảng thao tác" />
        </div>

        <div className="space-y-1.5">
          <a
            href={preview.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onClose}
            className="w-full min-h-[46px] px-4 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/10 flex items-center gap-3 text-sm font-semibold text-white transition-colors"
          >
            <ExternalLink strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-sky-400 shrink-0" />
            <span>Mở bằng trình duyệt</span>
          </a>

          <button
            type="button"
            onClick={() => {
              onCopy(preview.url);
              onClose();
            }}
            className="w-full min-h-[46px] px-4 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/10 flex items-center gap-3 text-sm font-semibold text-white transition-colors"
          >
            <Copy strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Sao chép liên kết</span>
          </button>

          <button
            type="button"
            disabled={saving || alreadySaved}
            onClick={async () => {
              setSaving(true);
              try {
                await onSaveToLinks(target);
                onClose();
              } finally {
                setSaving(false);
              }
            }}
            className="w-full min-h-[46px] px-4 rounded-2xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/10 flex items-center justify-between gap-3 text-sm font-semibold text-white transition-colors disabled:opacity-65"
          >
            <span className="flex items-center gap-3">
              <Bookmark strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-amber-300 shrink-0" />
              <span>
                {alreadySaved
                  ? 'Đã lưu trong Tài liệu của tôi · Liên kết'
                  : 'Lưu liên kết vào Tài liệu của tôi'}
              </span>
            </span>
            {saving && <TamiGradientSpinner size={14} />}
            {alreadySaved && <Check strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-emerald-400" />}
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[44px] rounded-2xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-sm font-bold text-white/80 transition-colors"
        >
          Đóng
        </button>
      </div>
    </div>
  );
}

export function TamiCloudShareToChatModal({
  item,
  conversations,
  onClose,
  onConfirmShare,
}: {
  item: TamiCloudItem | null;
  conversations: ChatConversation[];
  onClose: () => void;
  onConfirmShare: (item: TamiCloudItem, conversationId: string) => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [sendingId, setSendingId] = useState<string | null>(null);

  const shareableConvs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return conversations.filter((c) => {
      if (c.id.startsWith(TAMI_CLOUD_CONVERSATION_PREFIX) || c.id.startsWith('conv-')) return false;
      if (!q) return true;
      return (
        c.participantName.toLowerCase().includes(q) ||
        (c.participantUsername || '').toLowerCase().includes(q)
      );
    });
  }, [conversations, query]);

  if (!item) return null;

  return (
    <Modal open={true} onClose={onClose} title="Chia sẻ lên Tami Chat" maxWidthClass="max-w-md" darkSurface>
      <div className="space-y-3 py-1 text-white">
        <div className="p-2.5 rounded-xl bg-white/[0.04] border border-white/10 text-xs">
          <p className="font-bold text-white truncate">{item.name}</p>
          <p className="text-white/55">{formatCloudBytes(item.size)}</p>
        </div>

        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Tìm cuộc trò chuyện hoặc nhóm..."
          className="w-full min-h-[40px] px-3.5 rounded-xl bg-[#0D0F14] border border-white/10 text-sm text-white placeholder:text-white/40 focus:outline-none focus:border-amber-400/60"
        />

        <div className="max-h-72 overflow-y-auto space-y-1.5">
          {shareableConvs.length === 0 ? (
            <p className="text-center text-xs text-white/50 py-6">Không tìm thấy cuộc trò chuyện phù hợp.</p>
          ) : (
            shareableConvs.map((conv) => (
              <button
                key={conv.id}
                type="button"
                disabled={Boolean(sendingId)}
                onClick={async () => {
                  setSendingId(conv.id);
                  try {
                    await onConfirmShare(item, conv.id);
                    onClose();
                  } finally {
                    setSendingId(null);
                  }
                }}
                className="w-full p-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 flex items-center justify-between gap-2.5 text-left transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar src={conv.participantAvatar} name={conv.participantName} size="sm" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">{conv.participantName}</p>
                    <p className="text-[11px] text-white/50 truncate">
                      {conv.isGroup ? 'Nhóm trò chuyện' : `@${conv.participantUsername || 'tami'}`}
                    </p>
                  </div>
                </div>
                {sendingId === conv.id ? (
                  <TamiGradientSpinner size={16} />
                ) : (
                  <Send strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-amber-300 shrink-0" />
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
}

export function TamiCloudRenameModal({
  item,
  onClose,
  onConfirm,
}: {
  item: TamiCloudItem | null;
  onClose: () => void;
  onConfirm: (itemId: string, newName: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(item?.name || '');
  }, [item]);

  if (!item) return null;

  return (
    <Modal open={true} onClose={onClose} title="Đổi tên tệp" maxWidthClass="max-w-sm" darkSurface>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const trimmed = name.trim();
          if (!trimmed || saving) return;
          setSaving(true);
          try {
            await onConfirm(item.id, trimmed);
            onClose();
          } finally {
            setSaving(false);
          }
        }}
        className="space-y-3.5 py-1 text-white"
      >
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={200}
          autoFocus
          className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#0D0F14] border border-white/15 text-sm text-white focus:outline-none focus:border-amber-400/70"
        />
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] px-4 rounded-xl bg-white/10 text-xs font-semibold text-white"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={!name.trim() || saving}
            className="min-h-[38px] px-4 rounded-xl bg-gradient-to-r from-[#FF9F0A] to-[#FF2E4C] text-black text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {saving && <TamiGradientSpinner size={13} />}
            <span>Lưu tên</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function TamiCloudDeleteConfirmModal({
  item,
  onClose,
  onConfirm,
}: {
  item: TamiCloudItem | null;
  onClose: () => void;
  onConfirm: (itemId: string) => Promise<void>;
}) {
  const [deleting, setDeleting] = useState(false);

  if (!item) return null;

  return (
    <Modal open={true} onClose={onClose} title="Xóa khỏi Tami Cloud" maxWidthClass="max-w-sm" darkSurface>
      <div className="space-y-4 py-1 text-white">
        <p className="text-xs text-white/80 leading-relaxed">
          Bạn có chắc muốn xóa vĩnh viễn <span className="font-bold text-white">{item.name}</span> khỏi Tami Cloud? Dung lượng sẽ được giải phóng ngay trên mọi thiết bị.
        </p>
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] px-4 rounded-xl bg-white/10 text-xs font-semibold text-white"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={async () => {
              setDeleting(true);
              try {
                await onConfirm(item.id);
                onClose();
              } finally {
                setDeleting(false);
              }
            }}
            className="min-h-[38px] px-4 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {deleting ? (
              <TamiGradientSpinner size={13} />
            ) : (
              <Trash2 strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
            )}
            <span>Xóa vĩnh viễn</span>
          </button>
        </div>
      </div>
    </Modal>
  );
}
