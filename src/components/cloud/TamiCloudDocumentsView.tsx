import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Copy,
  Download,
  Edit3,
  FileText,
  FolderOpen,
  Forward,
  HardDrive,
  Link2,
  MoreVertical,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { FileFormatSvgIcon } from '@/src/components/chat/FileFormatSvgIcon';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import {
  TamiCloudAudioCard,
  TamiCloudImageThumb,
  TamiCloudVideoThumb,
} from '@/src/components/cloud/TamiCloudMediaThumb';
import { formatCloudBytes } from '@/src/lib/cloud/tamiCloudService';
import type {
  TamiCloudCategoryTab,
  TamiCloudItem,
  TamiCloudLinkPreview,
  TamiCloudQuota,
} from '@/src/types/tami';

const CATEGORY_TABS: Array<{ id: TamiCloudCategoryTab; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'image', label: 'Ảnh' },
  { id: 'video', label: 'Video' },
  { id: 'file', label: 'File' },
  { id: 'audio', label: 'Ghi âm' },
  { id: 'link', label: 'Liên kết' },
  { id: 'text', label: 'Văn bản' },
];

function formatDateGroupLabel(ms: number): string {
  const target = new Date(ms);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(
    target.getFullYear(),
    target.getMonth(),
    target.getDate()
  ).getTime();
  const diffDays = Math.round((startOfToday - startOfTarget) / (24 * 60 * 60 * 1000));
  if (diffDays === 0) return 'Hôm nay';
  if (diffDays === 1) return 'Hôm qua';
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(target);
}

function formatTimeShort(ms: number): string {
  return new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
}

export function TamiCloudDocumentsView({
  items,
  quota,
  onBack,
  onRefresh,
  onOpenQuota,
  onOpenSettings,
  onPreviewItem,
  onDownloadItem,
  onShareItem,
  onRenameItem,
  onDeleteItem,
  onOpenLinkSheet,
  onCopyText,
}: {
  items: TamiCloudItem[];
  quota: TamiCloudQuota | null;
  onBack: () => void;
  onRefresh: () => void;
  onOpenQuota: () => void;
  onOpenSettings: () => void;
  onPreviewItem: (item: TamiCloudItem) => void;
  onDownloadItem: (item: TamiCloudItem) => void;
  onShareItem: (item: TamiCloudItem) => void;
  onRenameItem: (item: TamiCloudItem) => void;
  onDeleteItem: (item: TamiCloudItem) => void;
  onOpenLinkSheet: (target: { item?: TamiCloudItem; preview: TamiCloudLinkPreview }) => void;
  onCopyText: (text: string) => void;
}) {
  const [activeTab, setActiveTab] = useState<TamiCloudCategoryTab>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (activeTab !== 'all') {
        if (activeTab === 'link') {
          if (item.kind !== 'link' || item.savedToLinks === false) return false;
        } else if (item.kind !== activeTab) {
          return false;
        }
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.content || '').toLowerCase().includes(q) ||
        (item.url || '').toLowerCase().includes(q) ||
        (item.linkPreview?.domain || '').toLowerCase().includes(q) ||
        (item.extension || '').toLowerCase().includes(q)
      );
    });
  }, [items, activeTab, searchQuery]);

  const groupedByDate = useMemo(() => {
    const map = new Map<string, TamiCloudItem[]>();
    const sorted = [...filteredItems].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    for (const item of sorted) {
      const label = formatDateGroupLabel(item.createdAtMs || Date.now());
      const bucket = map.get(label) || [];
      bucket.push(item);
      map.set(label, bucket);
    }
    return Array.from(map.entries());
  }, [filteredItems]);

  return (
    <div className="flex flex-col h-full min-h-0 bg-black text-white relative">
      {/* Header */}
      <div className="shrink-0 px-3 sm:px-4 py-2.5 bg-black/90 backdrop-blur-xl border-b border-white/[0.08] space-y-2.5 relative z-20">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Quay lại Tami Cloud"
              className="w-9 h-9 rounded-full bg-white/[0.07] hover:bg-white/[0.13] flex items-center justify-center text-white transition-colors shrink-0"
            >
              <ArrowLeft strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h2 className="text-[15px] font-bold text-white truncate">Tài liệu của tôi</h2>
              <p className="text-[11px] text-white/55 tabular-nums truncate">
                {filteredItems.length} mục · {formatCloudBytes(quota?.usedBytes || 0)} / 5 GB
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 relative">
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              aria-label="Tìm kiếm tài liệu"
              className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                searchOpen ? 'bg-amber-500/20 text-amber-300' : 'bg-white/[0.07] hover:bg-white/[0.12] text-white/85'
              }`}
            >
              <Search strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Menu tùy chọn Tài liệu của tôi"
              className="w-9 h-9 rounded-full bg-white/[0.07] hover:bg-white/[0.12] flex items-center justify-center text-white/85 transition-colors"
            >
              <MoreVertical strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
            </button>

            {menuOpen && (
              <div
                onClick={() => setMenuOpen(false)}
                className="fixed inset-0 z-40"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-4 top-14 w-56 rounded-2xl bg-[#111319]/96 backdrop-blur-2xl border border-white/15 p-1.5 shadow-2xl space-y-0.5 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenQuota();
                    }}
                    className="w-full min-h-[38px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-left text-white"
                  >
                    <HardDrive strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-amber-300" />
                    <span>Dung lượng lưu trữ</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onRefresh();
                    }}
                    className="w-full min-h-[38px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-left text-white"
                  >
                    <RefreshCw strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-sky-400" />
                    <span>Làm mới dữ liệu</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenSettings();
                    }}
                    className="w-full min-h-[38px] px-3 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-left text-white"
                  >
                    <Settings strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-white/75" />
                    <span>Cài đặt Tami Cloud</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Search Input */}
        {searchOpen && (
          <div className="relative">
            <Search
              strokeWidth={TAMI_ICON_STROKE}
              className="w-4 h-4 text-white/45 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm theo tên tệp, định dạng, liên kết hoặc nội dung..."
              autoFocus
              className="w-full min-h-[38px] pl-10 pr-9 rounded-full bg-white/[0.07] border border-white/12 text-xs text-white placeholder:text-white/45 focus:outline-none focus:border-amber-400/60"
            />
            {searchQuery && (
              <LiquidGlassCloseButton
                size="xs"
                tone="dark"
                onClick={() => setSearchQuery('')}
                ariaLabel="Xóa tìm kiếm"
                className="!absolute right-1.5 top-1/2 -translate-y-1/2"
              />
            )}
          </div>
        )}

        {/* 7 Category Filter Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {CATEGORY_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-all ${
                  active
                    ? 'bg-white text-black shadow-sm'
                    : 'bg-white/[0.07] text-white/75 hover:bg-white/[0.12] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Grouped Content */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-5 py-4 space-y-6 pb-20">
        {groupedByDate.length === 0 ? (
          <div className="py-16 text-center space-y-3">
            <div className="w-14 h-14 rounded-2xl bg-white/[0.05] border border-white/10 flex items-center justify-center mx-auto text-white/40">
              <FolderOpen strokeWidth={TAMI_ICON_STROKE} className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-bold text-white">Chưa có tài liệu phù hợp</p>
              <p className="text-xs text-white/50 mt-1">
                {searchQuery
                  ? `Không tìm thấy mục nào khớp với "${searchQuery}".`
                  : 'Gửi ảnh, video, tệp tin, ghi âm hoặc liên kết trong Tami Cloud để lưu trữ.'}
              </p>
            </div>
          </div>
        ) : (
          groupedByDate.map(([dateLabel, dateItems]) => {
            const images = dateItems.filter((i) => i.kind === 'image');
            const videos = dateItems.filter((i) => i.kind === 'video');
            const others = dateItems.filter((i) => i.kind !== 'image' && i.kind !== 'video');

            return (
              <section key={dateLabel} className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-white/55">
                    {dateLabel}
                  </h3>
                  <span className="text-[11px] text-white/40 tabular-nums">
                    {dateItems.length} mục
                  </span>
                </div>

                {/* Image Grid */}
                {images.length > 0 && (
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
                    {images.map((imgItem) => (
                      <div
                        key={imgItem.id}
                        className="relative aspect-square rounded-xl overflow-hidden bg-[#101218] border border-white/10 group"
                      >
                        <TamiCloudImageThumb
                          item={imgItem}
                          onClick={() => onPreviewItem(imgItem)}
                          className="w-full h-full"
                        />
                        {imgItem.processingMode === 'tcloud_plus' &&
                          imgItem.activeVersion !== 'original' && (
                            <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 backdrop-blur-md text-[10px] font-bold text-amber-300 inline-flex items-center gap-0.5 pointer-events-none">
                              <Sparkles className="w-2.5 h-2.5" />
                              T+
                            </span>
                          )}
                        <div className="absolute bottom-1.5 right-1.5 flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={() => onDownloadItem(imgItem)}
                            title="Tải xuống"
                            className="w-7 h-7 rounded-lg bg-black/80 text-white flex items-center justify-center hover:bg-black"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteItem(imgItem)}
                            title="Xóa"
                            className="w-7 h-7 rounded-lg bg-black/80 text-rose-400 flex items-center justify-center hover:bg-black"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Video Grid */}
                {videos.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                    {videos.map((vidItem) => (
                      <div
                        key={vidItem.id}
                        className="rounded-2xl overflow-hidden bg-[#0E1016] border border-white/10 flex flex-col"
                      >
                        <TamiCloudVideoThumb
                          item={vidItem}
                          onClick={() => onPreviewItem(vidItem)}
                          className="w-full aspect-video"
                        />
                        <div className="p-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">{vidItem.name}</p>
                            <p className="text-[11px] text-white/50 tabular-nums">
                              {formatCloudBytes(vidItem.size)} · {formatTimeShort(vidItem.createdAtMs)}
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => onShareItem(vidItem)}
                              title="Chia sẻ"
                              className="p-1.5 rounded-lg text-white/65 hover:text-white hover:bg-white/10"
                            >
                              <Forward className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDownloadItem(vidItem)}
                              title="Tải xuống"
                              className="p-1.5 rounded-lg text-white/65 hover:text-white hover:bg-white/10"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteItem(vidItem)}
                              title="Xóa"
                              className="p-1.5 rounded-lg text-rose-400/80 hover:text-rose-300 hover:bg-white/10"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Files, Recordings, Links, Text Notes */}
                {others.length > 0 && (
                  <div className="space-y-2">
                    {others.map((item) => {
                      if (item.kind === 'audio') {
                        return (
                          <div
                            key={item.id}
                            className="rounded-2xl bg-[#0D0F14] border border-white/10 p-3 space-y-2"
                          >
                            <TamiCloudAudioCard
                              item={item}
                              onDownload={() => onDownloadItem(item)}
                              onShare={() => onShareItem(item)}
                            />
                            <div className="flex items-center justify-between text-[11px] text-white/50 px-1">
                              <span className="truncate">
                                {item.name} · {formatCloudBytes(item.size)} ·{' '}
                                {formatTimeShort(item.createdAtMs)}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => onRenameItem(item)}
                                  className="hover:text-white px-1.5 py-0.5 rounded bg-white/[0.05]"
                                >
                                  Đổi tên
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDeleteItem(item)}
                                  className="text-rose-400 hover:text-rose-300 px-1.5 py-0.5 rounded bg-white/[0.05]"
                                >
                                  Xóa
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      }

                      if (item.kind === 'link') {
                        const preview: TamiCloudLinkPreview = item.linkPreview || {
                          url: item.url || item.content || '',
                          domain: item.name,
                          title: item.name,
                          description: item.url || '',
                          imageUrl: null,
                          faviconUrl: null,
                        };
                        return (
                          <div
                            key={item.id}
                            className="rounded-2xl bg-[#0D0F14] border border-white/10 overflow-hidden hover:border-white/25 transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => onOpenLinkSheet({ item, preview })}
                              className="w-full p-3 flex items-center gap-3 text-left"
                            >
                              {preview.imageUrl ? (
                                <img
                                  src={preview.imageUrl}
                                  alt={preview.title}
                                  className="w-16 h-16 rounded-xl object-cover shrink-0 bg-black"
                                />
                              ) : (
                                <div className="w-12 h-12 rounded-xl bg-white/[0.06] flex items-center justify-center shrink-0">
                                  <Link2 strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5 text-amber-300" />
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-bold text-white truncate">
                                  {preview.title || item.name}
                                </p>
                                <p className="text-[11px] text-amber-300 truncate mt-0.5">
                                  {preview.domain}
                                </p>
                                <p className="text-[11px] text-white/45 truncate mt-0.5">
                                  {preview.url}
                                </p>
                              </div>
                            </button>
                            <div className="px-3 pb-2 flex items-center justify-between text-[11px] text-white/45">
                              <span>{formatTimeShort(item.createdAtMs)}</span>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => onShareItem(item)}
                                  className="hover:text-white"
                                >
                                  Chia sẻ
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDeleteItem(item)}
                                  className="text-rose-400 hover:text-rose-300"
                                >
                                  Xóa
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      }

                      if (item.kind === 'text') {
                        return (
                          <div
                            key={item.id}
                            className="rounded-2xl bg-[#0D0F14] border border-white/10 p-3.5 space-y-2"
                          >
                            <div className="flex items-start gap-2.5">
                              <FileText
                                strokeWidth={TAMI_ICON_STROKE}
                                className="w-4 h-4 text-sky-400 shrink-0 mt-0.5"
                              />
                              <p className="text-xs text-white/90 whitespace-pre-wrap break-words flex-1">
                                {item.content || item.name}
                              </p>
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-white/45 pt-1 border-t border-white/[0.06]">
                              <span>
                                {formatTimeShort(item.createdAtMs)} · {formatCloudBytes(item.size)}
                              </span>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => onCopyText(item.content || item.name)}
                                  className="inline-flex items-center gap-1 hover:text-white"
                                >
                                  <Copy className="w-3 h-3" />
                                  Sao chép
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onShareItem(item)}
                                  className="hover:text-white"
                                >
                                  Chia sẻ
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDeleteItem(item)}
                                  className="text-rose-400 hover:text-rose-300"
                                >
                                  Xóa
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      }

                      // Regular Document / Archive File
                      return (
                        <div
                          key={item.id}
                          className="rounded-2xl bg-[#0D0F14] border border-white/10 p-3 flex items-center justify-between gap-3"
                        >
                          <button
                            type="button"
                            onClick={() => onPreviewItem(item)}
                            className="flex items-center gap-3 min-w-0 flex-1 text-left"
                          >
                            <FileFormatSvgIcon
                              fileName={item.name}
                              mimeType={item.mimeType}
                              size={36}
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-white truncate">{item.name}</p>
                              <p className="text-[11px] text-white/50 tabular-nums truncate mt-0.5">
                                {(item.extension || 'FILE').toUpperCase()} · {formatCloudBytes(item.size)} ·{' '}
                                {formatTimeShort(item.createdAtMs)}
                              </p>
                            </div>
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => onDownloadItem(item)}
                              title="Tải xuống"
                              className="p-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-white"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onShareItem(item)}
                              title="Chia sẻ"
                              className="p-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-white/80"
                            >
                              <Forward className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onRenameItem(item)}
                              title="Đổi tên"
                              className="p-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-white/80"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteItem(item)}
                              title="Xóa"
                              className="p-2 rounded-xl bg-white/[0.06] hover:bg-rose-500/20 text-rose-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}
