import React, { useMemo, useState } from 'react';
import { Film, Image as ImageIcon } from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { LiquidGlassSegmentedDock } from '@/src/components/ui/LiquidGlassSegmentedDock';
import { EmptyState } from '@/src/components/ui/EmptyState';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import type { JournalItem, PostItem } from '@/src/types/tami';

interface ProfileMediaTabProps {
  posts: PostItem[];
  journals: JournalItem[];
}

interface MediaGalleryEntry {
  id: string;
  url: string;
  type: 'image' | 'video';
  sourceType: 'post' | 'journal';
  caption: string;
  timestampMs: number;
  timeLabel: string;
}

export function ProfileMediaTab({ posts, journals }: ProfileMediaTabProps) {
  const [filter, setFilter] = useState<'all' | 'image' | 'video'>('all');
  const [previewItem, setPreviewItem] = useState<MediaGalleryEntry | null>(null);

  const items = useMemo<MediaGalleryEntry[]>(() => {
    const out: MediaGalleryEntry[] = [];
    const seenUrls = new Set<string>();

    for (const p of posts) {
      const media = p.media && p.media.length > 0
        ? p.media
        : p.imageUrl
          ? [{ id: `${p.id}_img`, url: p.imageUrl, type: 'image' as const }]
          : [];
      for (const m of media) {
        if ((m.type !== 'image' && m.type !== 'video') || !m.url) continue;
        if (seenUrls.has(m.url)) continue;
        seenUrls.add(m.url);
        out.push({
          id: `${p.id}_${m.id}`,
          url: m.url,
          type: m.type,
          sourceType: 'post',
          caption: p.content || '',
          timestampMs: p.createdAtMs || 0,
          timeLabel: p.createdAt,
        });
      }
    }

    for (const j of journals) {
      if (j.status === 'archived') continue;
      for (const m of j.media_assets || []) {
        if ((m.type !== 'image' && m.type !== 'video') || !m.url) continue;
        if (seenUrls.has(m.url)) continue;
        seenUrls.add(m.url);
        out.push({
          id: `${j.id}_${m.id}`,
          url: m.url,
          type: m.type,
          sourceType: 'journal',
          caption: j.content || '',
          timestampMs: j.createdAtMs || 0,
          timeLabel: new Date(j.createdAtMs).toLocaleDateString('vi-VN'),
        });
      }
    }

    return out.sort((a, b) => b.timestampMs - a.timestampMs);
  }, [posts, journals]);

  const filtered = useMemo(() => {
    if (filter === 'all') return items;
    return items.filter((item) => item.type === filter);
  }, [items, filter]);

  return (
    <div className="space-y-4">
      {items.length > 0 && (
        <LiquidGlassSegmentedDock<'all' | 'image' | 'video'>
          ariaLabel="Lọc ảnh và video"
          size="xs"
          fullWidth={false}
          equalWidth={false}
          value={filter}
          onChange={setFilter}
          options={[
            { id: 'all', label: `Tất cả (${items.length})` },
            {
              id: 'image',
              label: `Ảnh (${items.filter((i) => i.type === 'image').length})`,
            },
            {
              id: 'video',
              label: `Video (${items.filter((i) => i.type === 'video').length})`,
            },
          ]}
        />
      )}

      {filtered.length === 0 ? (
        <EmptyState
          icon={<ImageIcon strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />}
          title="Chưa có ảnh hoặc video"
          description="Hình ảnh và video từ các bài viết hoặc nhật ký hiển thị trên hồ sơ sẽ xuất hiện tại đây."
        />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
          {filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setPreviewItem(item)}
              className="group relative aspect-square rounded-2xl overflow-hidden border border-[var(--tami-glass-border)] bg-black/25 text-left"
            >
              {item.type === 'video' ? (
                <>
                  <video
                    src={item.url}
                    muted
                    playsInline
                    preload="metadata"
                    className="w-full h-full object-cover"
                  />
                  <span className="absolute top-2 right-2 px-2 py-1 rounded-lg bg-black/70 text-white text-[10px] font-bold inline-flex items-center gap-1">
                    <Film className="w-3 h-3" />
                    <span>Video</span>
                  </span>
                </>
              ) : (
                <img
                  src={item.url}
                  alt={item.caption || 'Ảnh hồ sơ'}
                  loading="lazy"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
              )}
              <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/75 via-black/30 to-transparent opacity-0 group-hover:opacity-100 transition-opacity">
                <p className="text-[10px] font-bold text-white truncate">
                  {item.sourceType === 'journal' ? 'Nhật ký' : 'Bài viết'} · {item.timeLabel}
                </p>
              </div>
            </button>
          ))}
        </div>
      )}

      <Modal
        open={Boolean(previewItem)}
        onClose={() => setPreviewItem(null)}
        title={previewItem?.sourceType === 'journal' ? 'Ảnh / Video từ Nhật ký' : 'Ảnh / Video từ Bài viết'}
        maxWidthClass="max-w-2xl"
      >
        {previewItem && (
          <div className="space-y-3 max-h-[75vh] overflow-y-auto pr-1">
            <div className="rounded-2xl overflow-hidden bg-black border border-[var(--tami-glass-border)]">
              {previewItem.type === 'video' ? (
                <video
                  src={previewItem.url}
                  controls
                  autoPlay
                  playsInline
                  className="w-full max-h-[60vh] object-contain"
                />
              ) : (
                <img
                  src={previewItem.url}
                  alt={previewItem.caption || 'Xem trước'}
                  className="w-full max-h-[60vh] object-contain mx-auto"
                />
              )}
            </div>
            {previewItem.caption && (
              <p className="text-sm text-[var(--tami-text-primary)] whitespace-pre-wrap leading-relaxed">
                {previewItem.caption}
              </p>
            )}
            <p className="text-xs text-[var(--tami-text-muted)] tabular-nums">
              {previewItem.timeLabel}
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}
