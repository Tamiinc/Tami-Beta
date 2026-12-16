import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownUp,
  CornerUpLeft,
  Download,
  ExternalLink,
  Eye,
  Film,
  FolderOpen,
  Forward,
  Image as ImageIcon,
  Link as LinkIcon,
  Lock,
  Play,
  Search,
} from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { LiquidGlassSegmentedDock } from '@/src/components/ui/LiquidGlassSegmentedDock';
import { SmartImage } from '@/src/components/ui/SmartImage';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import { FileFormatSvgIcon } from '@/src/components/chat/FileFormatSvgIcon';
import {
  downloadAuthorizedChatFile,
  fetchAuthorizedChatMediaUrl,
  formatFileSize,
  getFileCategoryMeta,
} from '@/src/lib/firebase/storageService';
import type { ChatMessage } from '@/src/types/tami';

interface MyDocumentsModalProps {
  open: boolean;
  onClose: () => void;
  messages: ChatMessage[];
  conversationId: string;
  initialTab?: DocTab;
  onPreviewMessage?: (msg: ChatMessage, resolvedUrl?: string) => void;
  onForwardMessage?: (msg: ChatMessage) => void;
  onJumpToMessage?: (msgId: string) => void;
  getDecryptKey?: () => Promise<CryptoKey | null>;
}

export type DocTab = 'all' | 'photos' | 'videos' | 'links' | 'files';

function formatDurationBadge(sec?: number): string {
  if (!sec || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function isPreviewableDocument(fileName?: string | null, mimeType?: string | null): boolean {
  const meta = getFileCategoryMeta(fileName, mimeType);
  return (
    meta.category === 'pdf' ||
    meta.category === 'word' ||
    meta.category === 'sheet' ||
    meta.category === 'slide' ||
    meta.category === 'archive' ||
    meta.category === 'text' ||
    meta.category === 'csv' ||
    meta.category === 'image' ||
    meta.category === 'video' ||
    meta.category === 'audio'
  );
}

function AuthorizedMediaThumb({
  msg,
  conversationId,
  isVideo,
}: {
  msg: ChatMessage;
  conversationId: string;
  isVideo: boolean;
}) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(() => {
    if (msg.isEncrypted) return null;
    if (msg.mediaDeliveryType === 'authenticated' || msg.mediaUrl?.includes('/authenticated/')) {
      return null;
    }
    return isVideo ? null : msg.mediaUrl || null;
  });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    if (msg.isEncrypted || !msg.mediaUrl) return;
    const needsSigned =
      !conversationId.startsWith('conv-') &&
      (msg.mediaDeliveryType === 'authenticated' || msg.mediaUrl.includes('/authenticated/'));

    if (!needsSigned && !isVideo) {
      setThumbUrl(msg.mediaUrl);
      return;
    }

    if (needsSigned) {
      fetchAuthorizedChatMediaUrl({
        conversationId,
        messageId: msg.id,
      })
        .then((res) => {
          if (!active) return;
          if (isVideo) {
            setThumbUrl(res.thumbnailUrl || null);
          } else {
            setThumbUrl(res.url);
          }
        })
        .catch(() => {
          if (active) setFailed(true);
        });
    }
    return () => {
      active = false;
    };
  }, [conversationId, msg.id, msg.mediaUrl, msg.mediaDeliveryType, msg.isEncrypted, isVideo]);

  if (msg.isEncrypted) {
    return (
      <div className="w-12 h-12 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0 border border-emerald-500/20">
        <Lock strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />
      </div>
    );
  }

  if (isVideo) {
    return (
      <div className="relative w-12 h-12 rounded-xl overflow-hidden shrink-0 bg-black/60 border border-white/10 flex items-center justify-center">
        {thumbUrl && !failed ? (
          <img
            src={thumbUrl}
            alt={msg.mediaName || 'Video'}
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <Film strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5 text-white/80" />
        )}
        <span className="absolute inset-0 bg-black/30 flex items-center justify-center">
          <Play className="w-4 h-4 text-white fill-white" />
        </span>
      </div>
    );
  }

  if (!thumbUrl || failed) {
    return (
      <div className="w-12 h-12 rounded-xl bg-purple-500/15 text-purple-300 flex items-center justify-center shrink-0 border border-purple-500/20">
        <ImageIcon strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />
      </div>
    );
  }

  return (
    <div className="w-12 h-12 rounded-xl overflow-hidden shrink-0 bg-black/30 border border-white/10">
      <SmartImage src={thumbUrl} alt={msg.mediaName || 'Hình ảnh'} className="w-full h-full object-cover" />
    </div>
  );
}

export function MyDocumentsModal({
  open,
  onClose,
  messages,
  conversationId,
  initialTab = 'all',
  onPreviewMessage,
  onForwardMessage,
  onJumpToMessage,
  getDecryptKey,
}: MyDocumentsModalProps) {
  const [tab, setTab] = useState<DocTab>(initialTab);
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');
  const [searchQuery, setSearchQuery] = useState('');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setDownloadError(null);
    }
  }, [open, initialTab]);

  const items = useMemo(() => {
    const list: Array<{
      id: string;
      type: 'photo' | 'video' | 'file' | 'link';
      title: string;
      subtitle: string;
      url?: string;
      size?: number;
      mimeType?: string;
      createdAtMs: number;
      createdAt: string;
      msg: ChatMessage;
    }> = [];

    for (const m of messages) {
      if (m.isDeleted) continue;
      const ts = m.createdAtMs || 0;

      if (m.mediaUrl && (m.mediaType === 'image' || Boolean(m.mediaMimeType?.startsWith('image/')))) {
        list.push({
          id: `item-${m.id}-img`,
          type: 'photo',
          title: m.mediaName || 'Hình ảnh',
          subtitle: [m.mediaSize ? formatFileSize(m.mediaSize) : null, m.senderName, m.createdAt].filter(Boolean).join(' · '),
          url: m.mediaUrl,
          size: m.mediaSize,
          mimeType: m.mediaMimeType,
          createdAtMs: ts,
          createdAt: m.createdAt,
          msg: m,
        });
      } else if (m.mediaUrl && (m.mediaType === 'video' || Boolean(m.mediaMimeType?.startsWith('video/')))) {
        const dur = formatDurationBadge(m.audioDuration || m.mediaDuration);
        list.push({
          id: `item-${m.id}-vid`,
          type: 'video',
          title: m.mediaName || 'Video',
          subtitle: [dur || null, m.mediaSize ? formatFileSize(m.mediaSize) : null, m.senderName, m.createdAt].filter(Boolean).join(' · '),
          url: m.mediaUrl,
          size: m.mediaSize,
          mimeType: m.mediaMimeType,
          createdAtMs: ts,
          createdAt: m.createdAt,
          msg: m,
        });
      } else if (m.mediaUrl && m.mediaType !== 'sticker') {
        const meta = getFileCategoryMeta(m.mediaName, m.mediaMimeType);
        list.push({
          id: `item-${m.id}-file`,
          type: 'file',
          title: m.mediaName || 'Tài liệu đính kèm',
          subtitle: [meta.label, m.mediaSize ? formatFileSize(m.mediaSize) : null, m.senderName, m.createdAt].filter(Boolean).join(' · '),
          url: m.mediaUrl,
          size: m.mediaSize,
          mimeType: m.mediaMimeType,
          createdAtMs: ts,
          createdAt: m.createdAt,
          msg: m,
        });
      }

      const urlRegex = /(https?:\/\/[^\s]+)/g;
      const foundUrls = m.content && !m.isEncrypted ? m.content.match(urlRegex) : null;
      if (foundUrls) {
        for (const u of foundUrls) {
          list.push({
            id: `item-${m.id}-link-${u}`,
            type: 'link',
            title: u,
            subtitle: [m.senderName, m.createdAt].filter(Boolean).join(' · '),
            url: u,
            createdAtMs: ts,
            createdAt: m.createdAt,
            msg: m,
          });
        }
      }
    }

    const filtered = list.filter((item) => {
      if (tab === 'photos' && item.type !== 'photo') return false;
      if (tab === 'videos' && item.type !== 'video') return false;
      if (tab === 'files' && item.type !== 'file') return false;
      if (tab === 'links' && item.type !== 'link') return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          item.title.toLowerCase().includes(q) ||
          item.subtitle.toLowerCase().includes(q)
        );
      }
      return true;
    });

    filtered.sort((a, b) =>
      sortOrder === 'newest' ? b.createdAtMs - a.createdAtMs : a.createdAtMs - b.createdAtMs
    );
    return filtered;
  }, [messages, tab, searchQuery, sortOrder]);

  const handleDownloadItem = async (itemId: string, msg: ChatMessage, title: string, mimeType?: string) => {
    if (downloadingId) return;
    setDownloadError(null);
    setDownloadingId(itemId);
    try {
      const key = msg.isEncrypted && msg.mediaIv && getDecryptKey ? await getDecryptKey() : null;
      await downloadAuthorizedChatFile({
        conversationId,
        messageId: msg.id,
        fileName: title,
        mimeType,
        isEncrypted: msg.isEncrypted,
        mediaIv: msg.mediaIv,
        decryptKey: key,
      });
    } catch (err: any) {
      setDownloadError(err?.message || 'Không thể tải tệp xuống hoặc chưa đủ quyền truy cập.');
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Thư viện ảnh, video, liên kết & tài liệu"
      maxWidthClass="max-w-3xl"
      darkSurface
    >
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative flex-1">
            <Search
              strokeWidth={TAMI_ICON_STROKE}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#8A93A6]"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm theo tên tệp, người gửi hoặc đường dẫn..."
              className="w-full pl-10 pr-4 py-2.5 rounded-2xl bg-[#1D2130] border border-white/[0.1] text-xs text-[#F4F6FB] placeholder-[#8A93A6] focus:outline-none focus:border-[#22C55E]"
            />
          </div>

          <button
            type="button"
            onClick={() => setSortOrder((prev) => (prev === 'newest' ? 'oldest' : 'newest'))}
            className="min-h-[38px] px-3.5 rounded-2xl bg-[#1D2130] hover:bg-[#252A3D] border border-white/[0.1] text-xs font-semibold text-[#F4F6FB] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <ArrowDownUp strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-[#4ADE80]" />
            <span>{sortOrder === 'newest' ? 'Mới nhất trước' : 'Cũ nhất trước'}</span>
          </button>
        </div>

        <LiquidGlassSegmentedDock<DocTab>
          ariaLabel="Lọc loại tài liệu"
          size="sm"
          tone="dark"
          fullWidth={false}
          equalWidth={false}
          className="max-w-full overflow-x-auto no-scrollbar"
          value={tab}
          onChange={setTab}
          options={[
            { id: 'all', label: 'Tất cả' },
            { id: 'photos', label: 'Ảnh' },
            { id: 'videos', label: 'Video' },
            { id: 'links', label: 'Liên kết' },
            { id: 'files', label: 'Tài liệu' },
          ]}
        />

        {downloadError && (
          <p className="text-xs font-semibold text-red-400 bg-red-500/10 border border-red-500/25 rounded-xl px-3 py-2">
            {downloadError}
          </p>
        )}

        <div className="space-y-2 max-h-[58vh] overflow-y-auto pr-1">
          {items.length === 0 ? (
            <div className="py-16 text-center space-y-2.5">
              <div className="w-12 h-12 rounded-2xl bg-white/[0.06] border border-white/[0.08] flex items-center justify-center mx-auto text-[#8A93A6]">
                <FolderOpen strokeWidth={TAMI_ICON_STROKE} className="w-6 h-6" />
              </div>
              <p className="text-xs text-[#8A93A6]">
                Chưa có ảnh, video, liên kết hoặc tài liệu nào phù hợp trong hội thoại này.
              </p>
            </div>
          ) : (
            items.map((item) => {
              const canPreview =
                Boolean(onPreviewMessage) &&
                (item.type === 'photo' ||
                  item.type === 'video' ||
                  (item.type === 'file' && isPreviewableDocument(item.title, item.mimeType)));
              const isMedia = item.type === 'photo' || item.type === 'video' || item.type === 'file';
              const isSafeExternalLink =
                item.type === 'link' &&
                Boolean(item.url && (item.url.startsWith('https://') || item.url.startsWith('http://')));

              return (
                <div
                  key={item.id}
                  className="p-3 rounded-2xl bg-[#1A1E2B]/90 border border-white/[0.08] flex items-center justify-between gap-3 hover:bg-[#222738] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {item.type === 'photo' || item.type === 'video' ? (
                      <AuthorizedMediaThumb
                        msg={item.msg}
                        conversationId={conversationId}
                        isVideo={item.type === 'video'}
                      />
                    ) : item.type === 'file' ? (
                      <FileFormatSvgIcon
                        fileName={item.title}
                        mimeType={item.mimeType}
                        size={40}
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-xl bg-sky-500/15 text-sky-400 border border-sky-500/20 flex items-center justify-center shrink-0">
                        <LinkIcon strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <p
                        className="text-xs font-bold text-[#F4F6FB] line-clamp-2 break-words [overflow-wrap:anywhere]"
                        title={item.title}
                      >
                        {item.title}
                      </p>
                      <p className="text-[11px] text-[#8A93A6] truncate mt-0.5 tabular-nums">
                        {item.subtitle}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {onJumpToMessage && (
                      <button
                        type="button"
                        onClick={() => {
                          onJumpToMessage(item.msg.id);
                          onClose();
                        }}
                        title="Mở lại tin nhắn gốc"
                        aria-label="Mở lại tin nhắn gốc"
                        className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] text-[#B8BFD0] hover:text-white flex items-center justify-center transition-colors"
                      >
                        <CornerUpLeft strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                      </button>
                    )}

                    {canPreview && (
                      <button
                        type="button"
                        onClick={() => onPreviewMessage?.(item.msg)}
                        title={item.type === 'video' ? 'Phát video' : 'Xem trước'}
                        aria-label={item.type === 'video' ? 'Phát video' : 'Xem trước'}
                        className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] text-[#F4F6FB] hover:text-[#4ADE80] flex items-center justify-center transition-colors"
                      >
                        {item.type === 'video' ? (
                          <Play strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                        ) : (
                          <Eye strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                        )}
                      </button>
                    )}

                    {isMedia && !conversationId.startsWith('conv-') && (
                      <button
                        type="button"
                        disabled={downloadingId === item.id}
                        onClick={() =>
                          void handleDownloadItem(item.id, item.msg, item.title, item.mimeType)
                        }
                        title="Tải xuống"
                        aria-label="Tải xuống"
                        className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] text-[#F4F6FB] hover:text-[#4ADE80] flex items-center justify-center disabled:opacity-50 transition-colors"
                      >
                        {downloadingId === item.id ? (
                          <TamiGradientSpinner size={15} />
                        ) : (
                          <Download strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                        )}
                      </button>
                    )}

                    {onForwardMessage && !item.msg.id.startsWith('temp-') && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onForwardMessage(item.msg);
                        }}
                        title="Chuyển tiếp"
                        aria-label="Chuyển tiếp"
                        className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] text-[#F4F6FB] hover:text-[#4ADE80] flex items-center justify-center transition-colors"
                      >
                        <Forward strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                      </button>
                    )}

                    {isSafeExternalLink && item.url && (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Mở liên kết"
                        aria-label="Mở liên kết"
                        className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] text-[#F4F6FB] hover:text-[#4ADE80] flex items-center justify-center transition-colors"
                      >
                        <ExternalLink strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                      </a>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
}
