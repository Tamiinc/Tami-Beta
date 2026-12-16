import React, { useEffect, useState } from 'react';
import {
  Building2,
  Link2,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { LiquidGlassSegmentedDock } from '@/src/components/ui/LiquidGlassSegmentedDock';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { Avatar } from '@/src/components/ui/Avatar';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import {
  clampName,
  normalizeUsername,
  sanitizeProfileHttpUrl,
  searchRegisteredUsers,
} from '@/src/lib/firebase/authService';
import type {
  BusinessAdminMember,
  BusinessAdminRole,
  ProfileLinkItem,
  ProfileLinkKind,
  UserProfile,
} from '@/src/types/tami';

interface ProfileEditModalProps {
  open: boolean;
  initialSection?: 'info' | 'links' | 'business';
  onClose: () => void;
  profile: UserProfile;
  onSave: (patch: {
    name: string;
    username: string;
    accountKind: 'personal' | 'business';
    category: string;
    roleLabel: string;
    bio: string;
    location: string;
    publicContact: string;
    website: string;
    links: ProfileLinkItem[];
    featuredLink: ProfileLinkItem | null;
    importantNotice: string;
    businessAdmins: BusinessAdminMember[];
  }) => Promise<void>;
}

export function ProfileEditModal({
  open,
  initialSection = 'info',
  onClose,
  profile,
  onSave,
}: ProfileEditModalProps) {
  const [section, setSection] = useState<'info' | 'links' | 'business'>(initialSection);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [accountKind, setAccountKind] = useState<'personal' | 'business'>('personal');
  const [category, setCategory] = useState('');
  const [bio, setBio] = useState('');
  const [location, setLocation] = useState('');
  const [publicContact, setPublicContact] = useState('');
  const [website, setWebsite] = useState('');
  const [links, setLinks] = useState<ProfileLinkItem[]>([]);
  const [featuredLinkLabel, setFeaturedLinkLabel] = useState('');
  const [featuredLinkUrl, setFeaturedLinkUrl] = useState('');
  const [importantNotice, setImportantNotice] = useState('');
  const [businessAdmins, setBusinessAdmins] = useState<BusinessAdminMember[]>([]);

  // New link draft
  const [newLinkLabel, setNewLinkLabel] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');
  const [newLinkKind, setNewLinkKind] = useState<ProfileLinkKind>('website');

  // Admin search
  const [adminQuery, setAdminQuery] = useState('');
  const [adminSearchResults, setAdminSearchResults] = useState<UserProfile[]>([]);
  const [searchingAdmins, setSearchingAdmins] = useState(false);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!open) return;
    setSection(initialSection);
    setName(profile.name || '');
    setUsername(profile.username || '');
    setAccountKind(
      profile.accountKind || (profile.verificationType === 'business' ? 'business' : 'personal')
    );
    setCategory(profile.category || profile.roleLabel || '');
    setBio(profile.bio || '');
    setLocation(profile.location || '');
    setPublicContact(profile.publicContact || '');
    setWebsite(profile.website || '');
    setLinks(profile.links ? [...profile.links] : []);
    setFeaturedLinkLabel(profile.featuredLink?.label || '');
    setFeaturedLinkUrl(profile.featuredLink?.url || '');
    setImportantNotice(profile.importantNotice || '');
    setBusinessAdmins(profile.businessAdmins ? [...profile.businessAdmins] : []);
    setAdminQuery('');
    setAdminSearchResults([]);
    setErrorMsg('');
  }, [open, initialSection, profile]);

  useEffect(() => {
    if (!open || section !== 'business') return;
    const clean = adminQuery.trim();
    if (!clean) {
      setAdminSearchResults([]);
      return;
    }
    let cancelled = false;
    setSearchingAdmins(true);
    const timer = window.setTimeout(() => {
      searchRegisteredUsers(clean, profile.id, { maxResults: 12 })
        .then((users) => {
          if (!cancelled) setAdminSearchResults(users);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setSearchingAdmins(false);
        });
    }, 260);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, section, adminQuery, profile.id]);

  const handleAddLink = () => {
    setErrorMsg('');
    const cleanUrl = sanitizeProfileHttpUrl(newLinkUrl);
    if (!cleanUrl) {
      setErrorMsg('Liên kết phải là địa chỉ web hợp lệ (bắt đầu bằng https:// hoặc http://).');
      return;
    }
    if (links.length >= 8) {
      setErrorMsg('Tối đa 8 liên kết công khai trên hồ sơ.');
      return;
    }
    const label =
      newLinkLabel.trim() ||
      cleanUrl.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0] ||
      'Liên kết';
    setLinks((prev) => [
      ...prev,
      {
        id: `lnk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        label: label.slice(0, 60),
        url: cleanUrl,
        kind: newLinkKind,
      },
    ]);
    setNewLinkLabel('');
    setNewLinkUrl('');
  };

  const handleAddAdmin = (user: UserProfile, role: BusinessAdminRole = 'admin') => {
    if (user.id === profile.id) return;
    if (businessAdmins.some((a) => a.uid === user.id)) return;
    setBusinessAdmins((prev) => [
      ...prev,
      {
        uid: user.id,
        role,
        name: user.name,
        username: user.username,
        avatarUrl: user.avatarUrl,
        addedAtMs: Date.now(),
        addedBy: profile.id,
      },
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!name.trim() || !username.trim()) {
      setErrorMsg('Tên hiển thị và @username không được để trống.');
      return;
    }

    const websiteTrimmed = website.trim();
    if (websiteTrimmed && !sanitizeProfileHttpUrl(websiteTrimmed)) {
      setErrorMsg('Website không hợp lệ. Vui lòng nhập URL đầy đủ (ví dụ: https://example.com).');
      return;
    }

    const featUrlTrimmed = featuredLinkUrl.trim();
    let featuredLink: ProfileLinkItem | null = null;
    if (featUrlTrimmed) {
      const cleanFeat = sanitizeProfileHttpUrl(featUrlTrimmed);
      if (!cleanFeat) {
        setErrorMsg('Liên kết nổi bật phải là URL hợp lệ.');
        return;
      }
      featuredLink = {
        id: 'featured_link',
        label:
          featuredLinkLabel.trim() ||
          cleanFeat.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0] ||
          'Liên kết nổi bật',
        url: cleanFeat,
        kind: accountKind === 'business' ? 'business' : 'website',
      };
    }

    setSaving(true);
    try {
      await onSave({
        name: clampName(name, profile.name),
        username: normalizeUsername(username, profile.username),
        accountKind,
        category: category.trim().slice(0, 100),
        roleLabel: category.trim().slice(0, 80) || profile.roleLabel || 'Thành viên Tami',
        bio: bio.trim().slice(0, 500),
        location: location.trim().slice(0, 100),
        publicContact: publicContact.trim().slice(0, 120),
        website: websiteTrimmed ? sanitizeProfileHttpUrl(websiteTrimmed) || '' : '',
        links,
        featuredLink,
        importantNotice: importantNotice.trim().slice(0, 320),
        businessAdmins,
      });
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể lưu thay đổi hồ sơ.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={() => !saving && onClose()} title="Chỉnh sửa hồ sơ" maxWidthClass="max-w-xl">
      <form onSubmit={handleSubmit} className="space-y-4 max-h-[75vh] overflow-y-auto pr-1 text-xs">
        {/* Section Tabs */}
        <LiquidGlassSegmentedDock<'info' | 'links' | 'business'>
          ariaLabel="Mục chỉnh sửa hồ sơ"
          size="xs"
          fullWidth={false}
          equalWidth={false}
          className="max-w-full overflow-x-auto no-scrollbar"
          value={section}
          onChange={setSection}
          options={[
            { id: 'info', label: 'Thông tin chung' },
            { id: 'links', label: 'Liên kết & Nổi bật' },
            {
              id: 'business',
              label: 'Trang doanh nghiệp',
              icon: <Building2 className="w-3.5 h-3.5 text-[#16A34A] dark:text-[#4ADE80]" />,
            },
          ]}
        />

        {section === 'info' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block font-bold text-[var(--tami-text-secondary)]">
                  Tên hiển thị *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl tami-glass-subtle text-sm text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-bold text-[var(--tami-text-secondary)]">
                  Tên người dùng (@username) *
                </label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl tami-glass-subtle text-sm text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block font-bold text-[var(--tami-text-secondary)]">
                  Loại trang
                </label>
                <select
                  value={accountKind}
                  onChange={(e) => setAccountKind(e.target.value as 'personal' | 'business')}
                  className="w-full min-h-[38px] px-3 rounded-xl tami-glass-subtle text-xs font-bold text-[var(--tami-text-primary)]"
                >
                  <option value="personal">Trang cá nhân</option>
                  <option value="business">Trang doanh nghiệp / Thương hiệu</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="block font-bold text-[var(--tami-text-secondary)]">
                  {accountKind === 'business' ? 'Ngành nghề / Lĩnh vực' : 'Nghề nghiệp / Danh mục'}
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="Ví dụ: Công nghệ, Thiết kế, Nhà sáng tạo..."
                  className="w-full min-h-[38px] px-3 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block font-bold text-[var(--tami-text-secondary)]">
                Giới thiệu
              </label>
              <textarea
                rows={3}
                maxLength={500}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Giới thiệu ngắn gọn về bạn hoặc doanh nghiệp..."
                className="w-full p-3 rounded-xl tami-glass-subtle text-sm text-[var(--tami-text-primary)] resize-none focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block font-bold text-[var(--tami-text-secondary)]">
                  Khu vực / Địa chỉ (để trống để ẩn)
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="TP. Hồ Chí Minh"
                  className="w-full min-h-[38px] px-3 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-bold text-[var(--tami-text-secondary)]">
                  Liên hệ công khai (Email / Hotline)
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={publicContact}
                  onChange={(e) => setPublicContact(e.target.value)}
                  placeholder="contact@example.com"
                  className="w-full min-h-[38px] px-3 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                />
              </div>
            </div>
          </div>
        )}

        {section === 'links' && (
          <div className="space-y-4">
            <div className="space-y-1">
              <label className="block font-bold text-[var(--tami-text-secondary)]">
                Website chính
              </label>
              <input
                type="url"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                placeholder="https://website-cua-ban.com"
                className="w-full min-h-[38px] px-3 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
              />
            </div>

            <div className="p-3 rounded-2xl tami-glass-subtle space-y-2.5">
              <p className="font-bold text-[var(--tami-text-primary)] flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-[#16A34A] dark:text-[#4ADE80]" />
                <span>Danh sách liên kết công khai ({links.length}/8)</span>
              </p>

              {links.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 p-2 rounded-xl bg-black/15"
                >
                  <div className="min-w-0">
                    <p className="font-bold truncate">{item.label}</p>
                    <p className="text-[11px] text-[var(--tami-text-muted)] truncate">{item.url}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLinks((prev) => prev.filter((l) => l.id !== item.id))}
                    className="p-1.5 text-red-400 hover:bg-red-500/10 rounded-lg"
                    aria-label="Xóa liên kết"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <input
                  type="text"
                  value={newLinkLabel}
                  onChange={(e) => setNewLinkLabel(e.target.value)}
                  placeholder="Tên hiển thị"
                  className="min-h-[34px] px-2.5 rounded-xl tami-glass text-xs"
                />
                <input
                  type="text"
                  value={newLinkUrl}
                  onChange={(e) => setNewLinkUrl(e.target.value)}
                  placeholder="https://..."
                  className="min-h-[34px] px-2.5 rounded-xl tami-glass text-xs"
                />
                <div className="flex gap-1.5">
                  <select
                    value={newLinkKind}
                    onChange={(e) => setNewLinkKind(e.target.value as ProfileLinkKind)}
                    className="flex-1 min-h-[34px] px-2 rounded-xl tami-glass text-xs font-semibold"
                  >
                    <option value="website">Website</option>
                    <option value="social">MXH</option>
                    <option value="business">Doanh nghiệp</option>
                    <option value="other">Khác</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleAddLink}
                    className="min-h-[34px] px-3 rounded-xl tami-gradient text-white font-bold inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="p-3 rounded-2xl tami-glass-subtle space-y-2.5">
              <p className="font-bold text-[var(--tami-text-primary)]">Nội dung nổi bật</p>
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-[var(--tami-text-muted)]">
                  Thông báo quan trọng (để trống để ẩn)
                </label>
                <textarea
                  rows={2}
                  maxLength={320}
                  value={importantNotice}
                  onChange={(e) => setImportantNotice(e.target.value)}
                  placeholder="Ví dụ: Lịch làm việc Tết / Thông báo mới nhất..."
                  className="w-full p-2.5 rounded-xl tami-glass text-xs resize-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={featuredLinkLabel}
                  onChange={(e) => setFeaturedLinkLabel(e.target.value)}
                  placeholder="Tiêu đề liên kết nổi bật"
                  className="min-h-[34px] px-2.5 rounded-xl tami-glass text-xs"
                />
                <input
                  type="text"
                  value={featuredLinkUrl}
                  onChange={(e) => setFeaturedLinkUrl(e.target.value)}
                  placeholder="URL liên kết nổi bật (https://...)"
                  className="min-h-[34px] px-2.5 rounded-xl tami-glass text-xs"
                />
              </div>
            </div>
          </div>
        )}

        {section === 'business' && (
          <div className="space-y-3">
            <div className="p-3 rounded-2xl tami-gradient-soft border border-[#22C55E]/25 space-y-2">
              <p className="font-bold text-[var(--tami-text-primary)] flex items-center gap-1.5">
                <Building2 className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80]" />
                <span>Chế độ Trang Doanh Nghiệp</span>
              </p>
              <p className="text-[11px] text-[var(--tami-text-secondary)] leading-relaxed">
                Khi bật chế độ Trang doanh nghiệp, bạn có thể chỉ định thêm quản trị viên hoặc biên tập viên để hỗ trợ đăng bài viết, nhật ký và sự kiện trên trang này.
              </p>
              <select
                value={accountKind}
                onChange={(e) => setAccountKind(e.target.value as 'personal' | 'business')}
                className="w-full min-h-[36px] px-3 rounded-xl tami-glass text-xs font-bold"
              >
                <option value="personal">Trang cá nhân</option>
                <option value="business">Trang doanh nghiệp</option>
              </select>
            </div>

            {accountKind === 'business' && (
              <div className="p-3 rounded-2xl tami-glass-subtle space-y-3">
                <p className="font-bold text-[var(--tami-text-primary)] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>Phân quyền quản trị trang ({businessAdmins.length})</span>
                </p>

                {businessAdmins.length > 0 && (
                  <div className="divide-y divide-[var(--tami-divider)]">
                    {businessAdmins.map((admin) => (
                      <div
                        key={admin.uid}
                        className="py-2 flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Avatar
                            src={admin.avatarUrl}
                            name={admin.name || admin.uid}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <p className="font-bold truncate">{admin.name || admin.uid}</p>
                            {admin.username && (
                              <p className="text-[11px] text-[var(--tami-text-muted)] truncate">
                                @{admin.username}
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <select
                            value={admin.role}
                            onChange={(e) => {
                              const nextRole = e.target.value as BusinessAdminRole;
                              setBusinessAdmins((prev) =>
                                prev.map((a) =>
                                  a.uid === admin.uid ? { ...a, role: nextRole } : a
                                )
                              );
                            }}
                            className="min-h-[30px] px-2 rounded-lg tami-glass text-[11px] font-bold"
                          >
                            <option value="admin">Quản trị viên</option>
                            <option value="editor">Biên tập viên</option>
                          </select>
                          <button
                            type="button"
                            onClick={() =>
                              setBusinessAdmins((prev) =>
                                prev.filter((a) => a.uid !== admin.uid)
                              )
                            }
                            className="p-1.5 text-red-400 hover:bg-red-500/10 rounded-lg"
                            aria-label="Gỡ quản trị viên"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-2 pt-1 border-t border-[var(--tami-divider)]">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[var(--tami-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={adminQuery}
                      onChange={(e) => setAdminQuery(e.target.value)}
                      placeholder="Tìm thành viên theo tên hoặc @username để cấp quyền..."
                      className="w-full min-h-[34px] pl-8 pr-3 rounded-xl tami-glass text-xs"
                    />
                  </div>

                  {searchingAdmins && (
                    <p className="text-[11px] text-[var(--tami-text-muted)]">
                      Đang tìm thành viên...
                    </p>
                  )}

                  {adminSearchResults.length > 0 && (
                    <div className="max-h-36 overflow-y-auto divide-y divide-[var(--tami-divider)]">
                      {adminSearchResults.map((u) => {
                        const already = businessAdmins.some((a) => a.uid === u.id);
                        return (
                          <div
                            key={u.id}
                            className="py-2 flex items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Avatar src={u.avatarUrl} name={u.name} size="sm" />
                              <div className="min-w-0">
                                <p className="font-bold truncate">{u.name}</p>
                                <p className="text-[11px] text-[var(--tami-text-muted)] truncate">
                                  @{u.username}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={already}
                              onClick={() => handleAddAdmin(u, 'admin')}
                              className="min-h-[30px] px-2.5 rounded-lg tami-gradient text-white font-bold inline-flex items-center gap-1 disabled:opacity-45"
                            >
                              <UserPlus strokeWidth={TAMI_ICON_STROKE} className="w-3 h-3" />
                              <span>{already ? 'Đã thêm' : 'Cấp quyền'}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {errorMsg && (
          <p className="text-xs font-semibold text-red-500" role="alert">
            {errorMsg}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--tami-divider)]">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="min-h-[38px] px-4 rounded-full tami-glass-subtle font-bold text-[var(--tami-text-secondary)]"
          >
            Hủy
          </button>
          <GradientButton type="submit" size="sm" disabled={saving}>
            {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
          </GradientButton>
        </div>
      </form>
    </Modal>
  );
}
