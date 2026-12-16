import React, { useEffect, useState } from 'react';
import {
  Calendar,
  CalendarPlus,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Image as ImageIcon,
  MapPin,
  Sparkles,
  Star,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import { GlassCard } from '@/src/components/ui/GlassCard';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { Modal } from '@/src/components/ui/Modal';
import { EmptyState } from '@/src/components/ui/EmptyState';
import { IOSToggleSwitch } from '@/src/components/ui/IOSToggleSwitch';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import {
  createProfileEvent,
  deleteProfileEvent,
  rsvpProfileEvent,
  updateProfileEvent,
} from '@/src/lib/firebase/eventService';
import { sanitizeProfileHttpUrl } from '@/src/lib/firebase/authService';
import { uploadImageToCloudinary } from '@/src/lib/firebase/mediaService';
import { useAppState } from '@/src/context/AppStateContext';
import type { ProfileEventItem, UserProfile } from '@/src/types/tami';

interface ProfileEventsTabProps {
  events: ProfileEventItem[];
  loading: boolean;
  targetProfile: UserProfile;
  canManage: boolean;
  isBusinessAdmin: boolean;
  openCreateSignal?: number;
  onEventsChange: React.Dispatch<React.SetStateAction<ProfileEventItem[]>>;
}

function toDatetimeLocalValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export function ProfileEventsTab({
  events,
  loading,
  targetProfile,
  canManage,
  isBusinessAdmin,
  openCreateSignal = 0,
  onEventsChange,
}: ProfileEventsTabProps) {
  const { currentUser, isAuthenticated, pushToast, navigate } = useAppState();

  const [modalOpen, setModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<ProfileEventItem | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startStr, setStartStr] = useState('');
  const [endStr, setEndStr] = useState('');
  const [location, setLocation] = useState('');
  const [onlineUrl, setOnlineUrl] = useState('');
  const [coverUrl, setCoverUrl] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'followers'>('public');
  const [isFeatured, setIsFeatured] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [rsvpBusyId, setRsvpBusyId] = useState<string | null>(null);

  const openCreateModal = () => {
    setEditingEvent(null);
    setTitle('');
    setDescription('');
    const nextHour = Date.now() + 2 * 3600 * 1000;
    setStartStr(toDatetimeLocalValue(nextHour));
    setEndStr('');
    setLocation('');
    setOnlineUrl('');
    setCoverUrl('');
    setVisibility('public');
    setIsFeatured(false);
    setFormError('');
    setModalOpen(true);
  };

  useEffect(() => {
    if (openCreateSignal > 0 && canManage) {
      openCreateModal();
    }
  }, [openCreateSignal, canManage]);

  const openEditModal = (ev: ProfileEventItem) => {
    setEditingEvent(ev);
    setTitle(ev.title);
    setDescription(ev.description);
    setStartStr(toDatetimeLocalValue(ev.startAtMs));
    setEndStr(ev.endAtMs ? toDatetimeLocalValue(ev.endAtMs) : '');
    setLocation(ev.location || '');
    setOnlineUrl(ev.onlineUrl || '');
    setCoverUrl(ev.coverUrl || '');
    setVisibility(ev.visibility || 'public');
    setIsFeatured(Boolean(ev.isFeatured));
    setFormError('');
    setModalOpen(true);
  };

  const handleCoverPick = async (file?: File) => {
    if (!file) return;
    setUploadingCover(true);
    setFormError('');
    try {
      const res = await uploadImageToCloudinary({
        file,
        fileName: file.name,
        targetType: 'cover',
      });
      setCoverUrl(res.secure_url);
    } catch (err: any) {
      setFormError(err?.message || 'Không thể tải ảnh bìa sự kiện.');
    } finally {
      setUploadingCover(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!title.trim()) {
      setFormError('Vui lòng nhập tên sự kiện.');
      return;
    }
    const startAtMs = Date.parse(startStr);
    if (!Number.isFinite(startAtMs) || startAtMs <= 0) {
      setFormError('Thời gian bắt đầu không hợp lệ.');
      return;
    }
    const endAtMs = endStr.trim() ? Date.parse(endStr) : null;
    if (endAtMs !== null && (!Number.isFinite(endAtMs) || endAtMs < startAtMs)) {
      setFormError('Thời gian kết thúc phải sau thời gian bắt đầu.');
      return;
    }

    const trimmedOnlineUrl = onlineUrl.trim();
    if (trimmedOnlineUrl && !sanitizeProfileHttpUrl(trimmedOnlineUrl)) {
      setFormError('Liên kết trực tuyến phải là URL http:// hoặc https:// hợp lệ.');
      return;
    }

    setSaving(true);
    try {
      if (editingEvent) {
        const updated = await updateProfileEvent({
          eventId: editingEvent.id,
          title: title.trim(),
          description: description.trim(),
          startAtMs,
          endAtMs,
          location: location.trim() || null,
          onlineUrl: sanitizeProfileHttpUrl(trimmedOnlineUrl) || null,
          coverUrl: coverUrl || null,
          visibility,
          isFeatured,
        });
        onEventsChange((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
        pushToast('Đã cập nhật sự kiện.', 'success');
      } else {
        const created = await createProfileEvent({
          authorId: isBusinessAdmin ? targetProfile.id : undefined,
          title: title.trim(),
          description: description.trim(),
          startAtMs,
          endAtMs,
          location: location.trim() || undefined,
          onlineUrl: sanitizeProfileHttpUrl(trimmedOnlineUrl) || undefined,
          coverUrl: coverUrl || undefined,
          visibility,
          isFeatured,
        });
        onEventsChange((prev) => [created, ...prev]);
        pushToast('Đã tạo sự kiện mới.', 'success');
      }
      setModalOpen(false);
    } catch (err: any) {
      setFormError(err?.message || 'Không thể lưu sự kiện.');
    } finally {
      setSaving(false);
    }
  };

  const handleRsvp = async (ev: ProfileEventItem, nextStatus: 'going' | 'interested' | 'none') => {
    if (!isAuthenticated) {
      pushToast('Vui lòng đăng nhập để đăng ký tham gia sự kiện.', 'warning');
      navigate('login');
      return;
    }
    setRsvpBusyId(ev.id);
    try {
      const updated = await rsvpProfileEvent(ev.id, nextStatus);
      onEventsChange((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    } catch (err: any) {
      pushToast(err?.message || 'Không thể cập nhật trạng thái tham gia.', 'error');
    } finally {
      setRsvpBusyId(null);
    }
  };

  const handleDelete = async (eventId: string) => {
    try {
      await deleteProfileEvent(eventId);
      onEventsChange((prev) => prev.filter((x) => x.id !== eventId));
      setConfirmDeleteId(null);
      pushToast('Đã xóa sự kiện.', 'info');
    } catch (err: any) {
      pushToast(err?.message || 'Không thể xóa sự kiện.', 'error');
    }
  };

  return (
    <div className="space-y-4">
      {canManage && events.length > 0 && (
        <div className="flex justify-end">
          <GradientButton size="sm" onClick={openCreateModal}>
            <CalendarPlus strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
            <span>Tạo sự kiện mới</span>
          </GradientButton>
        </div>
      )}

      {loading && events.length === 0 ? (
        <GlassCard padding="md" className="text-center text-xs text-[var(--tami-text-muted)]">
          Đang tải danh sách sự kiện...
        </GlassCard>
      ) : events.length === 0 ? (
        <EmptyState
          icon={<Calendar strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />}
          title="Chưa có sự kiện nào"
          description={
            canManage
              ? 'Tạo sự kiện, buổi ra mắt sản phẩm hoặc lịch hẹn để người theo dõi cùng tham gia.'
              : 'Tài khoản này hiện chưa tổ chức sự kiện nào.'
          }
          actionLabel={canManage ? 'Tạo sự kiện đầu tiên' : undefined}
          onAction={canManage ? openCreateModal : undefined}
        />
      ) : (
        <div className="space-y-3">
          {events.map((ev) => {
            const d = new Date(ev.startAtMs);
            const monthLabel = `Tháng ${d.getMonth() + 1}`;
            const dayNum = d.getDate();
            const isGoing = isAuthenticated && ev.attendeeIds.includes(currentUser.id);
            const isInterested = isAuthenticated && ev.interestedIds.includes(currentUser.id);
            const safeOnlineUrl = sanitizeProfileHttpUrl(ev.onlineUrl);
            const isCancelled = ev.status === 'cancelled';

            return (
              <GlassCard
                key={ev.id}
                padding="none"
                className="overflow-hidden border border-[var(--tami-glass-border)]"
              >
                {ev.coverUrl && (
                  <div className="h-36 sm:h-44 overflow-hidden bg-black/25">
                    <img
                      src={ev.coverUrl}
                      alt={ev.title}
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}

                <div className="p-4 sm:p-5 space-y-3">
                  <div className="flex items-start gap-3.5">
                    {/* Calendar Date Block */}
                    <div className="w-14 h-14 rounded-2xl tami-gradient-soft border border-[#22C55E]/25 flex flex-col items-center justify-center shrink-0 tabular-nums">
                      <span className="text-[10px] font-bold uppercase text-[#16A34A] dark:text-[#4ADE80]">
                        {monthLabel}
                      </span>
                      <span className="text-lg font-extrabold text-[var(--tami-text-primary)] leading-none mt-0.5">
                        {dayNum}
                      </span>
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {ev.isFeatured && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-500 text-[10px] font-bold inline-flex items-center gap-1">
                            <Sparkles className="w-3 h-3" />
                            <span>Nổi bật</span>
                          </span>
                        )}
                        {isCancelled && (
                          <span className="px-2 py-0.5 rounded-md bg-red-500/15 text-red-400 text-[10px] font-bold">
                            Đã hủy
                          </span>
                        )}
                        <span className="text-[11px] font-semibold text-[var(--tami-text-muted)]">
                          {ev.visibility === 'followers' ? 'Chỉ người theo dõi' : 'Công khai'}
                        </span>
                      </div>

                      <h3 className="text-base font-bold text-[var(--tami-text-primary)] break-words">
                        {ev.title}
                      </h3>

                      <p className="text-xs text-[var(--tami-text-muted)] tabular-nums">
                        {d.toLocaleString('vi-VN', {
                          weekday: 'short',
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                        {ev.endAtMs
                          ? ` — ${new Date(ev.endAtMs).toLocaleTimeString('vi-VN', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}`
                          : ''}
                      </p>
                    </div>
                  </div>

                  {ev.description && (
                    <p className="text-sm text-[var(--tami-text-secondary)] whitespace-pre-wrap leading-relaxed">
                      {ev.description}
                    </p>
                  )}

                  {(ev.location || safeOnlineUrl) && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[var(--tami-text-muted)]">
                      {ev.location && (
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 shrink-0" />
                          <span>{ev.location}</span>
                        </span>
                      )}
                      {safeOnlineUrl && (
                        <a
                          href={safeOnlineUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[var(--tami-accent-text)] font-semibold hover:underline"
                        >
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          <span>Tham gia trực tuyến</span>
                        </a>
                      )}
                    </div>
                  )}

                  <div className="pt-2.5 border-t border-[var(--tami-divider)] flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex items-center gap-3 text-xs text-[var(--tami-text-muted)] tabular-nums">
                      <span className="inline-flex items-center gap-1 font-semibold">
                        <Users className="w-3.5 h-3.5" />
                        <span>{ev.attendeeIds.length} sẽ tham gia</span>
                      </span>
                      <span>· {ev.interestedIds.length} quan tâm</span>
                    </div>

                    {!isCancelled && (
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          disabled={rsvpBusyId === ev.id}
                          onClick={() => void handleRsvp(ev, isGoing ? 'none' : 'going')}
                          className={`min-h-[34px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all ${
                            isGoing
                              ? 'tami-gradient text-white'
                              : 'tami-glass-subtle text-[var(--tami-text-primary)] hover:bg-[var(--tami-glass)]'
                          }`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{isGoing ? 'Sẽ tham gia' : 'Tham gia'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={rsvpBusyId === ev.id}
                          onClick={() =>
                            void handleRsvp(ev, isInterested ? 'none' : 'interested')
                          }
                          className={`min-h-[34px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all ${
                            isInterested
                              ? 'bg-amber-500/20 text-amber-400 border border-amber-500/35'
                              : 'tami-glass-subtle text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)]'
                          }`}
                        >
                          <Star className="w-3.5 h-3.5" />
                          <span>Quan tâm</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {canManage && (
                    <div className="pt-2 border-t border-[var(--tami-divider)] flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(ev)}
                          className="min-h-[30px] px-2.5 rounded-lg tami-glass-subtle font-semibold inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>Sửa</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const updated = await updateProfileEvent({
                              eventId: ev.id,
                              status: isCancelled ? 'active' : 'cancelled',
                            });
                            onEventsChange((prev) =>
                              prev.map((x) => (x.id === updated.id ? updated : x))
                            );
                          }}
                          className="min-h-[30px] px-2.5 rounded-lg tami-glass-subtle font-semibold inline-flex items-center gap-1"
                        >
                          <XCircle className="w-3 h-3" />
                          <span>{isCancelled ? 'Mở lại sự kiện' : 'Hủy sự kiện'}</span>
                        </button>
                      </div>

                      {confirmDeleteId === ev.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleDelete(ev.id)}
                            className="min-h-[30px] px-2.5 rounded-lg bg-red-600 text-white font-bold"
                          >
                            Xác nhận xóa
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[30px] px-2.5 rounded-lg tami-glass-subtle font-semibold"
                          >
                            Đóng
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(ev.id)}
                          className="min-h-[30px] px-2.5 rounded-lg text-red-400 hover:bg-red-500/10 font-semibold inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Xóa</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </GlassCard>
            );
          })}
        </div>
      )}

      {/* Event Create / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => !saving && setModalOpen(false)}
        title={editingEvent ? 'Chỉnh sửa sự kiện' : 'Tạo sự kiện mới'}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSubmit} className="space-y-3.5 max-h-[75vh] overflow-y-auto pr-1 text-xs">
          <div className="space-y-1">
            <label className="block font-bold text-[var(--tami-text-secondary)]">
              Tên sự kiện *
            </label>
            <input
              type="text"
              required
              maxLength={140}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ví dụ: Workshop ra mắt Tami Chat..."
              className="w-full min-h-[40px] px-3 rounded-xl tami-glass-subtle text-sm text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block font-bold text-[var(--tami-text-secondary)]">
                Bắt đầu *
              </label>
              <input
                type="datetime-local"
                required
                value={startStr}
                onChange={(e) => setStartStr(e.target.value)}
                className="w-full min-h-[38px] px-3 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
              />
            </div>

            <div className="space-y-1">
              <label className="block font-bold text-[var(--tami-text-secondary)]">
                Kết thúc (tùy chọn)
              </label>
              <input
                type="datetime-local"
                value={endStr}
                onChange={(e) => setEndStr(e.target.value)}
                className="w-full min-h-[38px] px-3 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block font-bold text-[var(--tami-text-secondary)]">
              Địa điểm (tùy chọn)
            </label>
            <input
              type="text"
              maxLength={160}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Quận 1, TP. Hồ Chí Minh"
              className="w-full min-h-[38px] px-3 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
            />
          </div>

          <div className="space-y-1">
            <label className="block font-bold text-[var(--tami-text-secondary)]">
              Liên kết tham gia trực tuyến (tùy chọn)
            </label>
            <input
              type="url"
              value={onlineUrl}
              onChange={(e) => setOnlineUrl(e.target.value)}
              placeholder="https://..."
              className="w-full min-h-[38px] px-3 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
            />
          </div>

          <div className="space-y-1">
            <label className="block font-bold text-[var(--tami-text-secondary)]">
              Mô tả chi tiết
            </label>
            <textarea
              rows={3}
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Giới thiệu nội dung, lịch trình sự kiện..."
              className="w-full p-3 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] resize-y focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl tami-glass-subtle">
            <label className="cursor-pointer inline-flex items-center gap-1.5 font-bold text-[var(--tami-text-primary)]">
              <ImageIcon className="w-4 h-4 text-sky-400" />
              <span>{uploadingCover ? 'Đang tải ảnh bìa...' : coverUrl ? 'Đổi ảnh bìa' : 'Thêm ảnh bìa sự kiện'}</span>
              <input
                type="file"
                accept="image/jpeg,image/jpg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  void handleCoverPick(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>

            <select
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as 'public' | 'followers')}
              className="min-h-[32px] px-2.5 rounded-lg tami-glass text-xs font-bold text-[var(--tami-text-primary)]"
            >
              <option value="public">Công khai</option>
              <option value="followers">Người theo dõi</option>
            </select>
          </div>

          {coverUrl && (
            <div className="relative h-28 rounded-xl overflow-hidden border border-[var(--tami-glass-border)]">
              <img src={coverUrl} alt="Ảnh bìa sự kiện" className="w-full h-full object-cover" />
              <button
                type="button"
                onClick={() => setCoverUrl('')}
                className="absolute top-1.5 right-1.5 px-2 py-0.5 rounded-md bg-black/70 text-white text-[10px] font-bold"
              >
                Gỡ ảnh
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 p-3 rounded-xl tami-glass-subtle">
            <span className="font-bold text-[var(--tami-text-primary)]">
              Gắn làm sự kiện nổi bật trên hồ sơ
            </span>
            <IOSToggleSwitch checked={isFeatured} onChange={setIsFeatured} size="sm" ariaLabel="Sự kiện nổi bật" />
          </div>

          {formError && (
            <p className="text-xs font-semibold text-red-500" role="alert">
              {formError}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--tami-divider)]">
            <button
              type="button"
              disabled={saving}
              onClick={() => setModalOpen(false)}
              className="min-h-[36px] px-4 rounded-full tami-glass-subtle font-bold text-[var(--tami-text-secondary)]"
            >
              Hủy
            </button>
            <GradientButton type="submit" size="sm" disabled={saving || uploadingCover}>
              {saving ? 'Đang lưu...' : editingEvent ? 'Cập nhật sự kiện' : 'Tạo sự kiện'}
            </GradientButton>
          </div>
        </form>
      </Modal>
    </div>
  );
}
