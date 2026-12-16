import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Compass,
  Crown,
  Megaphone,
  MessageSquare,
  Plus,
  ScrollText,
  Search,
  ShieldAlert,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { GlassCard } from '@/src/components/ui/GlassCard';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { SmartImage } from '@/src/components/ui/SmartImage';
import { EmptyState } from '@/src/components/ui/EmptyState';
import { Modal } from '@/src/components/ui/Modal';
import { LiquidGlassSegmentedDock } from '@/src/components/ui/LiquidGlassSegmentedDock';
import { PostCard } from '@/src/components/feed/PostCard';
import { useAppState } from '@/src/context/AppStateContext';
import { useLanguage } from '@/src/context/LanguageContext';
import {
  callGroupsApi,
  formatCommunityRoleLabel,
  getClientCommunityRole,
  isClientCommunityManager,
  subscribeCommunityAnnouncements,
  subscribeCommunityAuditLogs,
  subscribeCommunityJoinRequests,
} from '@/src/lib/firebase/groupCommunityService';
import type {
  CommunityAnnouncement,
  CommunityGroup,
  GroupAuditLogEntry,
  GroupJoinRequest,
} from '@/src/types/tami';

type CategoryFilter = 'all' | CommunityGroup['category'];

export function CommunityPage() {
  const {
    currentUser,
    isAuthenticated,
    communities,
    conversations,
    toggleJoinCommunity,
    posts,
    focusedCommunityId,
    setFocusedCommunityId,
    setActiveConversationId,
    navigate,
    pushToast,
    resolveDisplayName,
  } = useAppState();
  const { language, dict } = useLanguage();

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [commName, setCommName] = useState('');
  const [commCategory, setCommCategory] = useState<CommunityGroup['category']>('tech');
  const [commDesc, setCommDesc] = useState('');
  const [commRules, setCommRules] = useState('');
  const [commApproval, setCommApproval] = useState(false);

  const [selectedCommunityId, setSelectedCommunityId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'announcements' | 'subgroups' | 'members' | 'logs'>('announcements');
  const [announcements, setAnnouncements] = useState<CommunityAnnouncement[]>([]);
  const [joinRequests, setJoinRequests] = useState<GroupJoinRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<GroupAuditLogEntry[]>([]);
  const [announcementTitle, setAnnouncementTitle] = useState('');
  const [announcementBody, setAnnouncementBody] = useState('');
  const [subgroupName, setSubgroupName] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  const selectedCommunity = useMemo(
    () => communities.find((c) => c.id === selectedCommunityId) ?? null,
    [communities, selectedCommunityId]
  );

  const myCommunityRole = useMemo(
    () => (selectedCommunity ? getClientCommunityRole(selectedCommunity, currentUser.id) : null),
    [selectedCommunity, currentUser.id]
  );
  const isManager = useMemo(
    () => (selectedCommunity ? isClientCommunityManager(selectedCommunity, currentUser.id) : false),
    [selectedCommunity, currentUser.id]
  );

  useEffect(() => {
    if (!selectedCommunity) {
      setAnnouncements([]);
      setJoinRequests([]);
      setAuditLogs([]);
      return;
    }
    const u1 = subscribeCommunityAnnouncements(selectedCommunity.id, setAnnouncements);
    let u2 = () => {};
    let u3 = () => {};
    if (isManager) {
      u2 = subscribeCommunityJoinRequests(selectedCommunity.id, setJoinRequests);
      u3 = subscribeCommunityAuditLogs(selectedCommunity.id, setAuditLogs);
    }
    return () => {
      u1();
      u2();
      u3();
    };
  }, [selectedCommunity?.id, isManager]);

  const linkedSubgroups = useMemo(() => {
    if (!selectedCommunity) return [];
    const idSet = new Set(selectedCommunity.subGroupIds || []);
    return conversations.filter(
      (c) => c.isGroup && (c.communityId === selectedCommunity.id || idSet.has(c.id))
    );
  }, [selectedCommunity, conversations]);

  const filteredCommunities = useMemo(() => {
    const q = search.trim().toLowerCase();
    return communities.filter((comm) => {
      const matchCategory = category === 'all' || comm.category === category;
      const desc = language === 'vi' ? comm.descriptionVi : comm.descriptionEn;
      const matchQuery =
        !q || comm.name.toLowerCase().includes(q) || desc.toLowerCase().includes(q);
      return matchCategory && matchQuery;
    });
  }, [communities, category, search, language]);

  const communityPosts = useMemo(() => {
    const withCommunity = posts.filter((p) => Boolean(p.communityId));
    if (focusedCommunityId) {
      return withCommunity.filter((p) => p.communityId === focusedCommunityId);
    }
    return withCommunity.slice(0, 4);
  }, [posts, focusedCommunityId]);

  const focusedCommunity = useMemo(
    () => communities.find((c) => c.id === focusedCommunityId) ?? null,
    [communities, focusedCommunityId]
  );

  const handleCreateCommunity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      pushToast('Vui lòng đăng nhập để tạo cộng đồng mới.', 'warning');
      navigate('login');
      return;
    }
    if (!commName.trim()) return;
    setCreating(true);
    try {
      const res = await callGroupsApi<{ communityId: string }>('POST', {
        entity: 'community',
        action: 'create_community',
        name: commName.trim(),
        category: commCategory,
        descriptionVi: commDesc.trim(),
        descriptionEn: commDesc.trim(),
        rules: commRules.trim(),
        requireApproval: commApproval,
        actorName: currentUser.name,
        actorUsername: currentUser.username,
        actorAvatar: currentUser.avatarUrl,
      });
      setCommName('');
      setCommDesc('');
      setCommRules('');
      setCommApproval(false);
      setCreateOpen(false);
      setSelectedCommunityId(res.communityId);
      pushToast('Đã tạo cộng đồng mới thành công!', 'success');
    } catch (err: any) {
      pushToast(err?.message || 'Không thể tạo cộng đồng.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handlePostAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCommunity || !announcementTitle.trim() || !announcementBody.trim()) return;
    setBusyAction(true);
    try {
      await callGroupsApi('POST', {
        entity: 'community',
        action: 'add_announcement',
        communityId: selectedCommunity.id,
        title: announcementTitle.trim(),
        content: announcementBody.trim(),
        authorName: currentUser.name,
      });
      setAnnouncementTitle('');
      setAnnouncementBody('');
      pushToast('Đã đăng thông báo cộng đồng.', 'success');
    } catch (err: any) {
      pushToast(err?.message || 'Không thể đăng thông báo.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateSubgroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCommunity || !subgroupName.trim()) return;
    setBusyAction(true);
    try {
      const res = await callGroupsApi<{ groupId: string }>('POST', {
        entity: 'community',
        action: 'create_subgroup',
        communityId: selectedCommunity.id,
        name: subgroupName.trim(),
        actorName: currentUser.name,
        actorUsername: currentUser.username,
        actorAvatar: currentUser.avatarUrl,
      });
      setSubgroupName('');
      pushToast('Đã tạo nhóm chat con mới trong cộng đồng!', 'success');
      if (res.groupId) {
        setActiveConversationId(res.groupId);
      }
    } catch (err: any) {
      pushToast(err?.message || 'Không thể tạo nhóm chat con.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight tami-gradient-text">
            {dict.community.title}
          </h1>
          <p className="text-sm text-[var(--tami-text-secondary)] mt-1">
            {dict.community.subtitle}
          </p>
        </div>

        <GradientButton
          size="sm"
          onClick={() => {
            if (!isAuthenticated) {
              pushToast('Vui lòng đăng nhập để tạo cộng đồng mới.', 'warning');
              navigate('login');
              return;
            }
            setCreateOpen(true);
          }}
        >
          <Plus className="w-4 h-4" />
          <span>Tạo cộng đồng</span>
        </GradientButton>
      </div>

      {/* Search + Category Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[var(--tami-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={dict.community.searchPlaceholder}
            className="w-full min-h-[42px] pl-10 pr-4 rounded-xl tami-glass-subtle text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
          />
        </div>

        <LiquidGlassSegmentedDock<CategoryFilter>
          ariaLabel="Lọc danh mục cộng đồng"
          size="sm"
          fullWidth={false}
          equalWidth={false}
          className="max-w-full overflow-x-auto no-scrollbar"
          value={category}
          onChange={setCategory}
          options={[
            { id: 'all', label: dict.community.catAll },
            { id: 'design', label: dict.community.catDesign },
            { id: 'tech', label: dict.community.catTech },
            { id: 'lifestyle', label: dict.community.catLifestyle },
            { id: 'music', label: dict.community.catMusic },
          ]}
        />
      </div>

      {/* Communities Grid */}
      {filteredCommunities.length === 0 ? (
        <EmptyState
          icon={<Compass className="w-5 h-5" />}
          title={dict.community.emptyTitle}
          description={dict.community.emptyDesc}
          actionLabel={dict.home.resetFilter}
          onAction={() => {
            setSearch('');
            setCategory('all');
          }}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {filteredCommunities.map((comm) => {
            const isPending = Boolean(comm.pendingMemberIds?.includes(currentUser.id));
            return (
              <GlassCard key={comm.id} padding="none" className="overflow-hidden flex flex-col">
                <div className="relative h-40 overflow-hidden">
                  <SmartImage
                    src={comm.coverUrl}
                    alt={comm.name}
                    className="w-full h-full object-cover"
                    fallbackLabel={comm.name}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
                  <div className="absolute bottom-3 left-4 right-4 text-white">
                    <h2 className="text-lg font-bold leading-snug truncate">{comm.name}</h2>
                    <p className="text-xs text-white/80 tabular-nums">
                      {comm.membersCount.toLocaleString()} {dict.common.members} ·{' '}
                      {comm.activeTopicsCount} {dict.common.topics}
                    </p>
                  </div>
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <p className="text-sm text-[var(--tami-text-secondary)] leading-relaxed">
                    {language === 'vi' ? comm.descriptionVi : comm.descriptionEn}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--tami-divider)]">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          setFocusedCommunityId(focusedCommunityId === comm.id ? null : comm.id)
                        }
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--tami-text-muted)] hover:text-[var(--tami-accent-text)] transition-colors"
                      >
                        <Users className="w-4 h-4" />
                        <span>{dict.community.viewDiscussions}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCommunityId(comm.id);
                          setDetailTab('announcements');
                        }}
                        className="inline-flex items-center gap-1 text-xs font-bold text-[var(--tami-accent-text)] hover:underline"
                      >
                        <Megaphone className="w-3.5 h-3.5" />
                        <span>Chi tiết</span>
                      </button>
                    </div>

                    {comm.isJoined ? (
                      <button
                        type="button"
                        onClick={() => void toggleJoinCommunity(comm.id)}
                        className="min-h-[38px] px-4 rounded-xl tami-glass-subtle text-xs font-bold text-[var(--tami-text-primary)] hover:border-[#22C55E] transition-colors whitespace-nowrap"
                      >
                        {dict.common.joined}
                      </button>
                    ) : isPending ? (
                      <span className="min-h-[38px] px-4 rounded-xl bg-amber-500/15 text-amber-500 text-xs font-bold inline-flex items-center">
                        Đang chờ duyệt
                      </span>
                    ) : (
                      <GradientButton size="sm" onClick={() => void toggleJoinCommunity(comm.id)}>
                        {dict.common.join}
                      </GradientButton>
                    )}
                  </div>
                </div>
              </GlassCard>
            );
          })}
        </div>
      )}

      {/* Recent Discussions Preview */}
      <section className="space-y-4 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-[var(--tami-text-primary)]">
            {focusedCommunity
              ? `${dict.community.recentDiscussions} · ${focusedCommunity.name}`
              : dict.community.recentDiscussions}
          </h2>
          {focusedCommunity && (
            <button
              type="button"
              onClick={() => setFocusedCommunityId(null)}
              className="text-xs font-bold text-[var(--tami-accent-text)] hover:underline whitespace-nowrap"
            >
              {dict.community.allDiscussions}
            </button>
          )}
        </div>
        {communityPosts.length === 0 ? (
          <EmptyState
            icon={<Compass className="w-5 h-5" />}
            title={dict.home.emptyTitle}
            description={dict.home.emptyDesc}
            actionLabel={dict.community.allDiscussions}
            onAction={() => setFocusedCommunityId(null)}
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {communityPosts.map((post) => (
              <PostCard key={post.id} post={post} compact />
            ))}
          </div>
        )}
      </section>

      {/* Create Community Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Tạo cộng đồng Tami mới"
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleCreateCommunity} className="space-y-3.5">
          <div>
            <label className="text-xs font-bold text-[var(--tami-text-secondary)] block mb-1">
              Tên cộng đồng
            </label>
            <input
              type="text"
              required
              maxLength={80}
              value={commName}
              onChange={(e) => setCommName(e.target.value)}
              placeholder="Ví dụ: Cộng đồng Thiết kế Liquid Glass"
              className="w-full min-h-[40px] px-3.5 rounded-2xl tami-glass-subtle text-sm text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
            />
          </div>

          <div>
            <label className="text-xs font-bold text-[var(--tami-text-secondary)] block mb-1">
              Chủ đề
            </label>
            <select
              value={commCategory}
              onChange={(e) => setCommCategory(e.target.value as CommunityGroup['category'])}
              className="w-full min-h-[40px] px-3.5 rounded-2xl tami-glass-subtle text-sm text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
            >
              <option value="tech">Công nghệ</option>
              <option value="design">Thiết kế</option>
              <option value="lifestyle">Đời sống</option>
              <option value="music">Âm nhạc</option>
            </select>
          </div>

          <div>
            <label className="text-xs font-bold text-[var(--tami-text-secondary)] block mb-1">
              Mô tả cộng đồng
            </label>
            <textarea
              rows={2}
              value={commDesc}
              onChange={(e) => setCommDesc(e.target.value)}
              placeholder="Giới thiệu ngắn gọn về cộng đồng..."
              className="w-full p-3 rounded-2xl tami-glass-subtle text-sm text-[var(--tami-text-primary)] resize-none focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
            />
          </div>

          <div>
            <label className="text-xs font-bold text-[var(--tami-text-secondary)] block mb-1">
              Nội quy cộng đồng
            </label>
            <textarea
              rows={2}
              value={commRules}
              onChange={(e) => setCommRules(e.target.value)}
              placeholder="Ví dụ: Tôn trọng thành viên, không spam..."
              className="w-full p-3 rounded-2xl tami-glass-subtle text-sm text-[var(--tami-text-primary)] resize-none focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
            />
          </div>

          <label className="flex items-center gap-2.5 text-xs font-semibold text-[var(--tami-text-primary)] cursor-pointer">
            <input
              type="checkbox"
              checked={commApproval}
              onChange={(e) => setCommApproval(e.target.checked)}
              className="accent-[#16A34A]"
            />
            <span>Yêu cầu phê duyệt khi thành viên mới tham gia</span>
          </label>

          <GradientButton fullWidth size="md" type="submit" disabled={!commName.trim() || creating}>
            {creating ? 'Đang tạo cộng đồng...' : 'Tạo cộng đồng'}
          </GradientButton>
        </form>
      </Modal>

      {/* Community Details & RBAC Modal */}
      {selectedCommunity && (
        <Modal
          open={Boolean(selectedCommunity)}
          onClose={() => setSelectedCommunityId(null)}
          title={selectedCommunity.name}
          maxWidthClass="max-w-2xl"
        >
          <div className="space-y-4">
            <div className="p-3.5 rounded-2xl tami-glass-subtle space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-[var(--tami-text-primary)]">
                  {selectedCommunity.membersCount.toLocaleString()} thành viên
                  {myCommunityRole && (
                    <span className="ml-2 px-2 py-0.5 rounded-full tami-gradient text-white text-[10px] font-bold">
                      {myCommunityRole === 'community_leader'
                        ? 'Trưởng cộng đồng'
                        : myCommunityRole === 'community_deputy'
                          ? 'Phó cộng đồng'
                          : 'Thành viên'}
                    </span>
                  )}
                </p>
                {selectedCommunity.isJoined ? (
                  <button
                    type="button"
                    onClick={() => void toggleJoinCommunity(selectedCommunity.id)}
                    className="min-h-[32px] px-3 rounded-xl tami-glass text-xs font-bold text-[var(--tami-text-secondary)]"
                  >
                    Rời cộng đồng
                  </button>
                ) : (
                  <GradientButton size="sm" onClick={() => void toggleJoinCommunity(selectedCommunity.id)}>
                    {selectedCommunity.pendingMemberIds?.includes(currentUser.id)
                      ? 'Đang chờ duyệt'
                      : 'Tham gia cộng đồng'}
                  </GradientButton>
                )}
              </div>
              {selectedCommunity.rules && (
                <p className="text-xs text-[var(--tami-text-secondary)] leading-relaxed border-t border-[var(--tami-divider)] pt-2">
                  <strong className="text-[var(--tami-text-primary)]">Nội quy:</strong>{' '}
                  {selectedCommunity.rules}
                </p>
              )}
            </div>

            <LiquidGlassSegmentedDock<'announcements' | 'subgroups' | 'members' | 'logs'>
              ariaLabel="Chi tiết cộng đồng"
              size="sm"
              fullWidth={false}
              equalWidth={false}
              className="max-w-full overflow-x-auto no-scrollbar"
              value={detailTab}
              onChange={setDetailTab}
              options={[
                { id: 'announcements', label: 'Thông báo', icon: <Megaphone className="w-3.5 h-3.5" /> },
                {
                  id: 'subgroups',
                  label: `Nhóm con (${linkedSubgroups.length})`,
                  icon: <MessageSquare className="w-3.5 h-3.5" />,
                },
                ...(isManager
                  ? [
                      {
                        id: 'members' as const,
                        label: `Thành viên (${selectedCommunity.memberIds?.length || 0})`,
                        icon: <Users className="w-3.5 h-3.5" />,
                      },
                      { id: 'logs' as const, label: 'Nhật ký', icon: <ScrollText className="w-3.5 h-3.5" /> },
                    ]
                  : []),
              ]}
            />

            {detailTab === 'announcements' && (
              <div className="space-y-3">
                {isManager && (
                  <form onSubmit={handlePostAnnouncement} className="p-3 rounded-2xl tami-glass-subtle space-y-2">
                    <input
                      type="text"
                      value={announcementTitle}
                      onChange={(e) => setAnnouncementTitle(e.target.value)}
                      placeholder="Tiêu đề thông báo..."
                      className="w-full min-h-[38px] px-3 rounded-xl tami-glass text-xs text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                    />
                    <textarea
                      rows={2}
                      value={announcementBody}
                      onChange={(e) => setAnnouncementBody(e.target.value)}
                      placeholder="Nội dung thông báo gửi đến toàn cộng đồng..."
                      className="w-full p-3 rounded-xl tami-glass text-xs text-[var(--tami-text-primary)] resize-none focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                    />
                    <div className="flex justify-end">
                      <GradientButton
                        size="sm"
                        type="submit"
                        disabled={!announcementTitle.trim() || !announcementBody.trim() || busyAction}
                      >
                        Đăng thông báo
                      </GradientButton>
                    </div>
                  </form>
                )}

                {announcements.length === 0 ? (
                  <p className="text-xs text-[var(--tami-text-muted)] text-center py-6">
                    Chưa có thông báo chính thức nào trong cộng đồng này.
                  </p>
                ) : (
                  <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                    {announcements.map((a) => (
                      <div key={a.id} className="p-3 rounded-2xl tami-glass-subtle space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-bold text-[var(--tami-text-primary)]">{a.title}</p>
                          <span className="text-[10px] text-[var(--tami-text-muted)]">
                            {new Date(a.createdAtMs).toLocaleDateString('vi-VN')}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--tami-text-secondary)] whitespace-pre-wrap">
                          {a.content}
                        </p>
                        <p className="text-[10px] text-[var(--tami-accent-text)] font-semibold">
                          Đăng bởi {resolveDisplayName(a.authorId, a.authorName)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {detailTab === 'subgroups' && (
              <div className="space-y-3">
                <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-500 leading-relaxed">
                  <strong>Phân tách quyền hạn:</strong> Quyền Trưởng/Phó cộng đồng không tự động cấp quyền Quản trị viên trong từng nhóm chat con. Quản trị nhóm con được phân riêng theo từng nhóm.
                </div>

                {isManager && (
                  <form onSubmit={handleCreateSubgroup} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={subgroupName}
                      onChange={(e) => setSubgroupName(e.target.value)}
                      placeholder="Tên nhóm chat con mới..."
                      className="flex-1 min-h-[40px] px-3.5 rounded-2xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                    />
                    <GradientButton size="sm" type="submit" disabled={!subgroupName.trim() || busyAction}>
                      <Plus className="w-3.5 h-3.5" />
                      <span>Tạo nhóm con</span>
                    </GradientButton>
                  </form>
                )}

                {linkedSubgroups.length === 0 ? (
                  <p className="text-xs text-[var(--tami-text-muted)] text-center py-6">
                    Chưa có nhóm chat con nào được liên kết.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto">
                    {linkedSubgroups.map((sg) => (
                      <div
                        key={sg.id}
                        className="p-3 rounded-2xl tami-glass-subtle flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[var(--tami-text-primary)] truncate">
                            {sg.participantName}
                          </p>
                          <p className="text-[11px] text-[var(--tami-text-muted)] truncate">
                            {sg.participantIds?.length || 0} thành viên · {sg.lastMessage || 'Nhóm chat cộng đồng'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCommunityId(null);
                            setActiveConversationId(sg.id);
                            navigate('chat');
                          }}
                          className="min-h-[34px] px-3 rounded-xl tami-gradient text-white text-xs font-bold shrink-0"
                        >
                          Mở chat
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {detailTab === 'members' && isManager && (
              <div className="space-y-4">
                {joinRequests.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-bold text-amber-500">
                      Yêu cầu tham gia chờ duyệt ({joinRequests.length})
                    </p>
                    {joinRequests.map((req) => (
                      <div
                        key={req.id}
                        className="p-2.5 rounded-2xl tami-glass-subtle flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold truncate">
                            {resolveDisplayName(req.requesterId, req.requesterName)}
                          </p>
                          <p className="text-[10px] text-[var(--tami-text-muted)]">
                            @{req.requesterUsername || req.requesterId}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              await callGroupsApi('POST', {
                                entity: 'community',
                                action: 'review_community_join',
                                communityId: selectedCommunity.id,
                                targetUid: req.requesterId,
                                decision: 'approve',
                              });
                              pushToast('Đã duyệt thành viên vào cộng đồng.', 'success');
                            }}
                            className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-500"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await callGroupsApi('POST', {
                                entity: 'community',
                                action: 'review_community_join',
                                communityId: selectedCommunity.id,
                                targetUid: req.requesterId,
                                decision: 'reject',
                              });
                            }}
                            className="p-1.5 rounded-lg bg-red-500/15 text-red-500"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {(selectedCommunity.memberIds || []).map((uid) => {
                    const role = getClientCommunityRole(selectedCommunity, uid);
                    const isSelf = uid === currentUser.id;
                    return (
                      <div
                        key={uid}
                        className="p-2.5 rounded-2xl tami-glass-subtle flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[var(--tami-text-primary)] truncate">
                            {resolveDisplayName(uid, uid === currentUser.id ? currentUser.name : uid)}
                          </p>
                          <p className="text-[10px] text-[var(--tami-text-muted)]">
                            {formatCommunityRoleLabel(role, language)}
                          </p>
                        </div>

                        {myCommunityRole === 'community_leader' && !isSelf && (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                const nextRole =
                                  role === 'community_deputy' ? 'member' : 'community_deputy';
                                await callGroupsApi('POST', {
                                  entity: 'community',
                                  action: 'assign_community_role',
                                  communityId: selectedCommunity.id,
                                  targetUid: uid,
                                  role: nextRole,
                                });
                                pushToast('Đã cập nhật vai trò cộng đồng.', 'success');
                              }}
                              className="min-h-[28px] px-2 rounded-xl tami-glass text-[10px] font-bold text-[var(--tami-accent-text)] inline-flex items-center gap-1"
                            >
                              <Crown className="w-3 h-3" />
                              <span>{role === 'community_deputy' ? 'Gỡ Phó' : 'Bổ nhiệm Phó'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const nextRole =
                                  role === 'community_admin' ? 'member' : 'community_admin';
                                await callGroupsApi('POST', {
                                  entity: 'community',
                                  action: 'assign_community_role',
                                  communityId: selectedCommunity.id,
                                  targetUid: uid,
                                  role: nextRole,
                                });
                                pushToast('Đã cập nhật vai trò quản trị viên cộng đồng.', 'success');
                              }}
                              className="min-h-[28px] px-2 rounded-xl tami-glass text-[10px] font-bold text-emerald-400 inline-flex items-center gap-1"
                            >
                              <span>{role === 'community_admin' ? 'Gỡ QTV' : 'Bổ nhiệm QTV'}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {detailTab === 'logs' && isManager && (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {auditLogs.length === 0 ? (
                  <p className="text-xs text-[var(--tami-text-muted)] text-center py-6">
                    Chưa có nhật ký quản trị cộng đồng.
                  </p>
                ) : (
                  auditLogs.map((log) => (
                    <div key={log.id} className="p-2.5 rounded-2xl tami-glass-subtle text-xs">
                      <p className="font-bold text-[var(--tami-text-primary)]">
                        {log.actorName || log.actorUid} · {log.action}
                      </p>
                      {log.details && (
                        <p className="text-[11px] text-[var(--tami-text-secondary)] mt-0.5">
                          {log.details}
                        </p>
                      )}
                      <p className="text-[10px] text-[var(--tami-text-muted)] mt-0.5 tabular-nums">
                        {new Date(log.createdAtMs).toLocaleString('vi-VN')}
                      </p>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </Modal>
      )}
    </motion.div>
  );
}
