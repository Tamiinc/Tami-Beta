import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Bell,
  ChevronRight,
  Eye,
  FileText,
  Languages,
  Loader2,
  LogIn,
  LogOut,
  MessageSquare,
  Moon,
  Play,
  RotateCcw,
  Save,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Square,
  Sun,
  Sunset,
  User,
  UserPlus,
  Volume2,
} from 'lucide-react';
import { motion } from 'motion/react';
import { GlassCard } from '@/src/components/ui/GlassCard';
import { Avatar } from '@/src/components/ui/Avatar';
import { IOSToggleSwitch } from '@/src/components/ui/IOSToggleSwitch';
import { LiquidGlassSegmentedDock } from '@/src/components/ui/LiquidGlassSegmentedDock';
import { Modal } from '@/src/components/ui/Modal';
import { PWAInstallButton } from '@/src/components/ui/PWAInstallButton';
import { SolidPhoneSvgIcon } from '@/src/components/ui/TamiIcons';
import { AccountVerificationSection } from '@/src/components/settings/AccountVerificationSection';
import { AccountLifecycleSection } from '@/src/components/settings/AccountLifecycleSection';
import { TamiOsVersionCard } from '@/src/components/settings/TamiOsVersionCard';
import { PolicyModal } from '@/src/components/legal/PolicyModal';
import type { PolicyDocumentId } from '@/src/data/policies';
import { useTheme } from '@/src/context/ThemeContext';
import { useLanguage } from '@/src/context/LanguageContext';
import { SUPPORTED_LANGUAGES } from '@/src/i18n/translations';
import { useAppState } from '@/src/context/AppStateContext';
import {
  callAudioManager,
  DEFAULT_CALL_RINGTONE_SETTINGS,
} from '@/src/lib/audio/callAudioManager';
import {
  chatTtsManager,
  loadChatTtsSettings,
  saveChatTtsSettings,
  type ChatTtsSettings,
} from '@/src/lib/audio/chatTtsManager';
import {
  loadMessageFilterSettings,
  saveMessageFilterSettings,
  subscribeMessageFilterSettings,
  type MessageFilterMode,
  type MessageFilterSettings,
} from '@/src/lib/chat/messageSafetyFilter';
import {
  inspectWebPushStatus,
  subscribeIncomingCallWebPush,
  unsubscribeIncomingCallWebPush,
  type WebPushCapabilityStatus,
} from '@/src/lib/call/pushManager';
import { getUserProfile } from '@/src/lib/firebase/authService';
import type {
  CallRingtoneSettings,
  PresencePrivacy,
  UserProfile,
} from '@/src/types/tami';

type SettingsTabId = 'chung' | 'tin_nhan' | 'am_thanh' | 'bao_mat' | 'phap_ly';

const TTS_PREVIEW_ID = 'settings-tts-preview';

export function SettingsPage() {
  const { theme, setTheme } = useTheme();
  const { language, setLanguage, dict } = useLanguage();
  const {
    currentUser,
    isAuthenticated,
    unreadNotificationsCount,
    notificationPermission,
    requestBrowserNotifications,
    navigate,
    openUserProfile,
    logoutSession,
    logoutAllDevices,
    updateProfile,
    compactFeed,
    setCompactFeed,
    blockedUserIds,
    unblockUserAccount,
    resolveDisplayName,
    pushToast,
  } = useAppState();

  const [activeTab, setActiveTab] = useState<SettingsTabId>('chung');
  const [savedRingtoneSettings, setSavedRingtoneSettings] = useState<CallRingtoneSettings>(() =>
    callAudioManager.getSettings()
  );
  const [draftRingtoneSettings, setDraftRingtoneSettings] = useState<CallRingtoneSettings>(() =>
    callAudioManager.getSettings()
  );
  const [previewingSound, setPreviewingSound] = useState<string | null>(null);
  const [msgFilterSettings, setMsgFilterSettings] = useState<MessageFilterSettings>(() =>
    loadMessageFilterSettings()
  );
  const [ttsSettings, setTtsSettings] = useState<ChatTtsSettings>(() => loadChatTtsSettings());
  const [isPreviewingTts, setIsPreviewingTts] = useState(false);
  const [webPushStatus, setWebPushStatus] = useState<WebPushCapabilityStatus | null>(null);
  const [isPushBusy, setIsPushBusy] = useState(false);
  const [blockedProfilesMap, setBlockedProfilesMap] = useState<Record<string, UserProfile>>({});
  const [policyModalTab, setPolicyModalTab] = useState<PolicyDocumentId | null>(null);
  const [logoutAllOpen, setLogoutAllOpen] = useState(false);
  const [isRevokingAll, setIsRevokingAll] = useState(false);
  const [logoutAllError, setLogoutAllError] = useState<string | null>(null);

  useEffect(() => {
    void inspectWebPushStatus().then(setWebPushStatus);
    return () => {
      callAudioManager.stopAll();
      if (chatTtsManager.getActiveMessageId() === TTS_PREVIEW_ID) {
        chatTtsManager.stop();
      }
    };
  }, [notificationPermission]);

  useEffect(() => {
    const unsubFilter = subscribeMessageFilterSettings(setMsgFilterSettings);
    const unsubTts = chatTtsManager.subscribe((activeId) => {
      setIsPreviewingTts(activeId === TTS_PREVIEW_ID);
    });
    return () => {
      unsubFilter();
      unsubTts();
    };
  }, []);

  useEffect(() => {
    if (blockedUserIds.length === 0) return;
    let cancelled = false;
    Promise.all(
      blockedUserIds.map(async (uid) => {
        if (blockedProfilesMap[uid]) return blockedProfilesMap[uid];
        return getUserProfile(uid);
      })
    ).then((profiles) => {
      if (cancelled) return;
      const next: Record<string, UserProfile> = {};
      for (const p of profiles) {
        if (p) next[p.id] = p;
      }
      setBlockedProfilesMap((prev) => ({ ...prev, ...next }));
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [blockedUserIds]);

  const [avatarProtection, setAvatarProtection] = useState<boolean>(() => {
    if (typeof currentUser.protectProfileMedia === 'boolean') {
      return currentUser.protectProfileMedia;
    }
    try {
      return localStorage.getItem('tami_avatar_protection') !== 'false';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    if (typeof currentUser.protectProfileMedia === 'boolean') {
      setAvatarProtection(currentUser.protectProfileMedia);
      try {
        localStorage.setItem(
          'tami_avatar_protection',
          currentUser.protectProfileMedia ? 'true' : 'false'
        );
      } catch {}
    }
  }, [currentUser.protectProfileMedia]);

  const [enterToSend, setEnterToSend] = useState<boolean>(() => {
    try {
      return localStorage.getItem('tami_enter_to_send') !== 'false';
    } catch {
      return true;
    }
  });

  const [autoDownload, setAutoDownload] = useState<boolean>(() => {
    try {
      return localStorage.getItem('tami_auto_download') !== 'false';
    } catch {
      return true;
    }
  });

  const [defaultDisappearingSec, setDefaultDisappearingSec] = useState<number>(() => {
    try {
      return Number(localStorage.getItem('tami_default_disappearing') || '0');
    } catch {
      return 0;
    }
  });

  const toggleAvatarProtection = (val: boolean) => {
    setAvatarProtection(val);
    try {
      localStorage.setItem('tami_avatar_protection', val ? 'true' : 'false');
    } catch {}
    void updateProfile({ protectProfileMedia: val });
  };

  const toggleEnterToSend = (val: boolean) => {
    setEnterToSend(val);
    try {
      localStorage.setItem('tami_enter_to_send', val ? 'true' : 'false');
    } catch {}
  };

  const toggleAutoDownload = (val: boolean) => {
    setAutoDownload(val);
    try {
      localStorage.setItem('tami_auto_download', val ? 'true' : 'false');
    } catch {}
  };

  const selectDefaultDisappearing = (sec: number) => {
    setDefaultDisappearingSec(sec);
    try {
      localStorage.setItem('tami_default_disappearing', String(sec));
    } catch {}
    pushToast(
      sec > 0
        ? `Đã đặt thời gian tự hủy mặc định: ${sec === 86400 ? '24 giờ' : sec === 604800 ? '7 ngày' : '30 ngày'}.`
        : 'Đã tắt tự hủy tin nhắn mặc định.',
      'success'
    );
  };

  const updateMsgFilter = (patch: Partial<MessageFilterSettings>) => {
    const merged = saveMessageFilterSettings(patch);
    setMsgFilterSettings(merged);
  };

  const updateTtsSettings = (patch: Partial<ChatTtsSettings>) => {
    const merged = saveChatTtsSettings(patch);
    setTtsSettings(merged);
  };

  const handleToggleTtsPreview = () => {
    if (isPreviewingTts) {
      chatTtsManager.stop();
      return;
    }
    if (!chatTtsManager.isSupported()) {
      pushToast('Trình duyệt hiện tại chưa hỗ trợ đọc văn bản thành giọng nói.', 'warning');
      return;
    }
    const sampleText = ttsSettings.preferVietnamese
      ? 'Xin chào, đây là giọng đọc thử cho tính năng chuyển văn bản sang giọng nói trên Tami Chat.'
      : 'Hello, this is a voice preview for text to speech inside Tami Chat.';
    chatTtsManager.speak(TTS_PREVIEW_ID, sampleText, {
      rate: ttsSettings.rate,
      preferVietnamese: ttsSettings.preferVietnamese,
      onError: (reason) => pushToast(reason, 'warning'),
    });
  };

  const handleSaveRingtoneSettings = async () => {
    const committed = callAudioManager.saveSettings(draftRingtoneSettings);
    setSavedRingtoneSettings(committed);
    setDraftRingtoneSettings(committed);
    pushToast('Đã lưu cài đặt âm thanh và rung cuộc gọi.', 'success');
  };

  const handleResetRingtoneDefaults = async () => {
    callAudioManager.stopAll();
    setPreviewingSound(null);
    const defaults = await callAudioManager.resetDefaultSettings();
    setSavedRingtoneSettings(defaults);
    setDraftRingtoneSettings({ ...DEFAULT_CALL_RINGTONE_SETTINGS });
    pushToast('Đã khôi phục cài đặt âm thanh mặc định.', 'info');
  };

  const handlePreviewPreset = (which: 'rooftop' | 'waiting') => {
    const key = `preset:${which}`;
    if (previewingSound === key) {
      callAudioManager.stopAll();
      setPreviewingSound(null);
      return;
    }
    setPreviewingSound(key);
    void callAudioManager.previewRingtoneConfig({
      presetId: which === 'waiting' ? 'chime' : 'rooftop',
      volume: draftRingtoneSettings.volume,
      onEnded: () => setPreviewingSound(null),
    });
  };

  const handlePreviewToneCue = (
    cueId: 'busy' | 'rejected' | 'missed' | 'ended' | 'failed' | 'ringback'
  ) => {
    const key = `cue:${cueId}`;
    if (previewingSound === key) {
      callAudioManager.stopAll();
      setPreviewingSound(null);
      return;
    }
    setPreviewingSound(key);
    switch (cueId) {
      case 'busy':
        callAudioManager.playBusyTone();
        window.setTimeout(() => setPreviewingSound((p) => (p === key ? null : p)), 1400);
        break;
      case 'rejected':
        callAudioManager.playRejectedTone();
        window.setTimeout(() => setPreviewingSound((p) => (p === key ? null : p)), 850);
        break;
      case 'missed':
        callAudioManager.playMissedTone();
        window.setTimeout(() => setPreviewingSound((p) => (p === key ? null : p)), 950);
        break;
      case 'ended':
        callAudioManager.playEndedTone();
        window.setTimeout(() => setPreviewingSound((p) => (p === key ? null : p)), 700);
        break;
      case 'failed':
        callAudioManager.playFailedTone();
        window.setTimeout(() => setPreviewingSound((p) => (p === key ? null : p)), 1000);
        break;
      case 'ringback':
        callAudioManager.previewSound('unavailableWaiting');
        break;
    }
  };

  const hasUnsavedRingtoneChanges =
    Math.abs(draftRingtoneSettings.volume - savedRingtoneSettings.volume) > 0.001 ||
    draftRingtoneSettings.vibrationEnabled !== savedRingtoneSettings.vibrationEnabled ||
    draftRingtoneSettings.incomingSoundEnabled !== savedRingtoneSettings.incomingSoundEnabled;

  const handleToggleBrowserNotifications = async (next: boolean) => {
    setIsPushBusy(true);
    try {
      if (!next) {
        await unsubscribeIncomingCallWebPush();
        const st = await inspectWebPushStatus();
        setWebPushStatus(st);
        pushToast('Đã hủy đăng ký thông báo đẩy Web Push cho thiết bị này.', 'info');
        return;
      }
      const res = await requestBrowserNotifications();
      const pushRes = res === 'granted' ? await subscribeIncomingCallWebPush() : null;
      const st = await inspectWebPushStatus();
      setWebPushStatus(st);
      if (res === 'granted') {
        pushToast(
          pushRes?.ok
            ? 'Đã bật thông báo cuộc gọi đến & tin nhắn nền (Web Push).'
            : pushRes?.reason || dict.notifications.permissionEnableBtn,
          pushRes?.ok ? 'success' : 'info'
        );
      } else if (res === 'denied') {
        pushToast(dict.notifications.permissionPromptDesc, 'warning');
      } else if (res === 'unsupported') {
        pushToast(dict.calls.failedMsg, 'warning');
      }
    } finally {
      setIsPushBusy(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="max-w-3xl mx-auto space-y-5 pb-32 sm:pb-36"
    >
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight tami-gradient-text">
            {dict.settings.title}
          </h1>
          <p className="text-sm text-[var(--tami-text-secondary)] mt-1">
            {dict.settings.subtitle}
          </p>
        </div>

        {/* Clean Category Switcher */}
        <div className="overflow-x-auto no-scrollbar -mx-1 px-1 pb-0.5">
          <LiquidGlassSegmentedDock<SettingsTabId>
            ariaLabel="Danh mục cài đặt"
            size="sm"
            fullWidth={false}
            equalWidth={false}
            value={activeTab}
            onChange={(nextTab) => {
              callAudioManager.stopAll();
              setPreviewingSound(null);
              if (chatTtsManager.getActiveMessageId() === TTS_PREVIEW_ID) {
                chatTtsManager.stop();
              }
              setActiveTab(nextTab);
            }}
            options={[
              { id: 'chung', label: 'Chung' },
              { id: 'tin_nhan', label: 'Tin nhắn' },
              { id: 'am_thanh', label: 'Âm thanh' },
              { id: 'bao_mat', label: 'Bảo mật' },
              { id: 'phap_ly', label: 'Pháp lý' },
            ]}
          />
        </div>
      </div>

      {/* TAB 1: CHUNG (Tài khoản, Giao diện, Ngôn ngữ) */}
      {activeTab === 'chung' && (
        <div className="space-y-4">
          <GlassCard padding="md" className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <Avatar src={currentUser.avatarUrl} name={currentUser.name} size="md" />
                <div className="min-w-0">
                  <p className="text-base font-bold text-[var(--tami-text-primary)] truncate">
                    {isAuthenticated ? currentUser.name : dict.brandName}
                  </p>
                  <p className="text-xs text-[var(--tami-text-muted)] truncate">
                    {isAuthenticated ? `@${currentUser.username}` : dict.auth.loginSubtitle}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {isAuthenticated ? (
                  <>
                    <button
                      type="button"
                      onClick={() => openUserProfile(currentUser.id)}
                      className="min-h-[38px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-primary)] hover:bg-[var(--tami-glass)] inline-flex items-center gap-1.5 transition-colors"
                    >
                      <User className="w-3.5 h-3.5 text-[var(--tami-accent-text)]" />
                      <span>{dict.nav.profile}</span>
                    </button>
                    <button
                      type="button"
                      onClick={logoutSession}
                      className="min-h-[38px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)] hover:text-red-500 inline-flex items-center gap-1.5 transition-colors"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>{dict.nav.logout}</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => navigate('login')}
                      className="min-h-[38px] px-4 rounded-full tami-gradient text-white text-xs font-bold inline-flex items-center gap-1.5 hover:brightness-105 transition-all"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      <span>{dict.nav.login}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate('register')}
                      className="min-h-[38px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-primary)] hover:bg-[var(--tami-glass)] inline-flex items-center gap-1.5 transition-colors"
                    >
                      <UserPlus className="w-3.5 h-3.5 text-[var(--tami-accent-text)]" />
                      <span>{dict.auth.switchToRegister}</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="pt-3 border-t border-[var(--tami-divider)] flex flex-wrap items-center justify-between gap-2.5">
              <p className="text-xs text-[var(--tami-text-muted)]">
                Cài đặt Tami Chat như ứng dụng gốc trên màn hình chính.
              </p>
              <PWAInstallButton compact />
            </div>
          </GlassCard>

          <GlassCard padding="md" className="space-y-4">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[var(--tami-accent-text)] shrink-0" />
              <h2 className="text-base font-bold text-[var(--tami-text-primary)]">
                {dict.settings.appearanceTitle}
              </h2>
            </div>

            <div className="space-y-2">
              <LiquidGlassSegmentedDock<'dark' | 'light' | 'night'>
                ariaLabel="Chọn giao diện hiển thị"
                size="md"
                value={theme}
                onChange={(nextTheme) => setTheme(nextTheme)}
                options={[
                  { id: 'dark', label: dict.settings.darkLabel, icon: <Moon className="w-4 h-4" /> },
                  { id: 'light', label: dict.settings.lightLabel, icon: <Sun className="w-4 h-4" /> },
                  { id: 'night', label: dict.settings.nightLabel, icon: <Sunset className="w-4 h-4" /> },
                ]}
              />
              <p className="text-xs text-[var(--tami-text-muted)] px-1">
                {theme === 'dark'
                  ? 'Nền tối hiện đại, tương phản sắc nét.'
                  : theme === 'light'
                    ? 'Giao diện nền sáng trang nhã.'
                    : 'Tông ấm dịu mắt, giảm ánh sáng xanh.'}
              </p>
            </div>

            <div className="pt-3 border-t border-[var(--tami-divider)] flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[var(--tami-text-primary)]">
                  {dict.settings.compactFeedLabel}
                </p>
                <p className="text-xs text-[var(--tami-text-muted)]">
                  Thu gọn khoảng cách giữa các bài đăng trên bảng tin.
                </p>
              </div>
              <IOSToggleSwitch
                checked={compactFeed}
                onChange={setCompactFeed}
                ariaLabel={dict.settings.compactFeedLabel}
                size="md"
              />
            </div>
          </GlassCard>

          <GlassCard padding="md" className="space-y-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Languages className="w-4 h-4 text-[var(--tami-accent-text)] shrink-0" />
                <h2 className="text-base font-bold text-[var(--tami-text-primary)]">
                  {dict.settings.languageTitle}
                </h2>
              </div>
              <span className="text-xs text-[var(--tami-text-muted)]">
                {SUPPORTED_LANGUAGES.find((l) => l.code === language)?.nativeName}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {SUPPORTED_LANGUAGES.map((item) => {
                const active = language === item.code;
                return (
                  <button
                    key={item.code}
                    type="button"
                    onClick={() => {
                      setLanguage(item.code);
                      pushToast(`${dict.common.languageLabel}: ${item.nativeName}`, 'success');
                    }}
                    className={`min-h-[48px] px-3 py-2 rounded-2xl text-left flex items-center justify-between gap-2 transition-colors ${
                      active
                        ? 'bg-[var(--tami-canvas-elevated)] text-[var(--tami-text-primary)] border border-[#22C55E] ring-1 ring-[#22C55E]/30'
                        : 'tami-glass-subtle text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] border border-[var(--tami-glass-border)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[var(--tami-text-primary)] truncate">
                        {item.nativeName}
                      </p>
                      <p className="text-[10px] text-[var(--tami-text-muted)] truncate">
                        {item.englishName}
                      </p>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${
                        active
                          ? 'tami-gradient text-white'
                          : 'bg-black/10 dark:bg-white/10 text-[var(--tami-text-muted)]'
                      }`}
                    >
                      {item.shortCode}
                    </span>
                  </button>
                );
              })}
            </div>
          </GlassCard>
        </div>
      )}

      {/* TAB 2: TIN NHẮN (Bộ lọc an toàn, TTS, Hành vi trò chuyện) */}
      {activeTab === 'tin_nhan' && (
        <div className="space-y-4">
          {/* Message Safety / Profanity Filter */}
          <GlassCard padding="md" className="divide-y divide-[var(--tami-divider)]">
            <div className="pb-3.5 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-[var(--tami-text-primary)] flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-[var(--tami-accent-text)] shrink-0" />
                  <span>Bộ lọc tin nhắn an toàn</span>
                </h2>
                <p className="text-xs text-[var(--tami-text-muted)] leading-relaxed mt-1">
                  Tự động nhận diện từ ngữ thô tục, ngôn từ quấy rối, đe dọa và dấu hiệu lừa đảo ngay trên thiết bị của bạn.
                </p>
              </div>
              <IOSToggleSwitch
                checked={msgFilterSettings.enabled}
                onChange={(val) => {
                  updateMsgFilter({ enabled: val });
                  pushToast(
                    val ? 'Đã bật bộ lọc tin nhắn an toàn.' : 'Đã tắt bộ lọc tin nhắn an toàn.',
                    'info'
                  );
                }}
                ariaLabel="Bật hoặc tắt bộ lọc tin nhắn an toàn"
                size="md"
              />
            </div>

            {msgFilterSettings.enabled && (
              <div className="pt-3.5 space-y-2.5">
                <p className="text-sm font-semibold text-[var(--tami-text-primary)]">
                  Cách xử lý tin nhắn bị cảnh báo
                </p>
                <LiquidGlassSegmentedDock<MessageFilterMode>
                  ariaLabel="Chế độ lọc tin nhắn"
                  size="sm"
                  value={msgFilterSettings.mode}
                  onChange={(mode) => {
                    updateMsgFilter({ mode });
                    pushToast(
                      mode === 'hide'
                        ? 'Đã chuyển sang chế độ ẩn toàn bộ tin nhắn nhạy cảm.'
                        : 'Đã chuyển sang chế độ che từ nhạy cảm bằng dấu ***.',
                      'success'
                    );
                  }}
                  options={[
                    { id: 'hide', label: 'Ẩn toàn bộ' },
                    { id: 'mask', label: 'Che từ (***)' },
                  ]}
                />
                <p className="text-xs text-[var(--tami-text-muted)] leading-relaxed">
                  {msgFilterSettings.mode === 'hide'
                    ? 'Ẩn nội dung tin nhắn có chứa từ khóa không an toàn; chạm vào để tạm mở xem.'
                    : 'Giữ nguyên ngữ cảnh câu và chỉ thay thế các từ khóa nhạy cảm bằng dấu sao (***).'}
                </p>
              </div>
            )}
          </GlassCard>

          {/* Text-to-Speech (TTS) */}
          <GlassCard padding="md" className="divide-y divide-[var(--tami-divider)]">
            <div className="pb-3.5 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-[var(--tami-text-primary)] flex items-center gap-2">
                  <Volume2 className="w-4 h-4 text-[var(--tami-accent-text)] shrink-0" />
                  <span>Đọc tin nhắn bằng giọng nói (TTS)</span>
                </h2>
                <p className="text-xs text-[var(--tami-text-muted)] leading-relaxed mt-1">
                  Nhấn biểu tượng loa cạnh mỗi tin nhắn hoặc trong menu nhấn giữ để nghe đọc trực tiếp bằng giọng nói trình duyệt.
                </p>
              </div>
            </div>

            <div className="py-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-[var(--tami-text-primary)]">
                  Tốc độ đọc
                </p>
                <span className="text-xs font-bold text-[var(--tami-accent-text)] tabular-nums">
                  {ttsSettings.rate.toFixed(2).replace(/\.00$/, '.0')}x
                </span>
              </div>
              <LiquidGlassSegmentedDock<string>
                ariaLabel="Chọn tốc độ đọc văn bản"
                size="sm"
                value={String(ttsSettings.rate)}
                onChange={(val) => updateTtsSettings({ rate: Number(val) })}
                options={[
                  { id: '0.85', label: '0.85x' },
                  { id: '1', label: '1.0x' },
                  { id: '1.2', label: '1.2x' },
                  { id: '1.4', label: '1.4x' },
                ]}
              />
            </div>

            <div className="py-3.5 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-[var(--tami-text-primary)]">
                  Ưu tiên giọng đọc tiếng Việt
                </p>
                <p className="text-xs text-[var(--tami-text-muted)]">
                  Tự chọn giọng tiếng Việt có sẵn trên thiết bị khi đọc tin nhắn.
                </p>
              </div>
              <IOSToggleSwitch
                checked={ttsSettings.preferVietnamese}
                onChange={(val) => updateTtsSettings({ preferVietnamese: val })}
                ariaLabel="Ưu tiên giọng đọc tiếng Việt"
                size="md"
              />
            </div>

            <div className="pt-3.5 flex items-center justify-between gap-3">
              <p className="text-xs text-[var(--tami-text-muted)]">
                {chatTtsManager.isSupported()
                  ? 'Sẵn sàng phát giọng đọc trên trình duyệt này.'
                  : 'Trình duyệt hiện tại không hỗ trợ Web Speech API.'}
              </p>
              <button
                type="button"
                onClick={handleToggleTtsPreview}
                className="min-h-[38px] px-4 rounded-full tami-glass-subtle hover:bg-[var(--tami-glass)] text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-1.5 shrink-0 transition-colors"
              >
                {isPreviewingTts ? (
                  <>
                    <Square className="w-3.5 h-3.5 text-red-500" />
                    <span>Dừng đọc</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 text-[var(--tami-accent-text)]" />
                    <span>Nghe thử giọng đọc</span>
                  </>
                )}
              </button>
            </div>
          </GlassCard>

          {/* Chat Behavior */}
          <GlassCard padding="md" className="divide-y divide-[var(--tami-divider)]">
            <div className="pb-3.5 space-y-2.5">
              <h2 className="text-base font-bold text-[var(--tami-text-primary)] flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[var(--tami-accent-text)] shrink-0" />
                <span>{dict.settings.chatSectionTitle}</span>
              </h2>
              <div>
                <p className="text-sm font-semibold text-[var(--tami-text-primary)]">
                  Thời gian tự hủy tin nhắn mặc định
                </p>
                <p className="text-xs text-[var(--tami-text-muted)] mt-0.5 mb-2.5">
                  Áp dụng thời gian tự xóa mặc định cho các cuộc trò chuyện mới.
                </p>
                <LiquidGlassSegmentedDock<string>
                  ariaLabel="Thời gian tự hủy tin nhắn mặc định"
                  size="sm"
                  value={String(defaultDisappearingSec)}
                  onChange={(val) => selectDefaultDisappearing(Number(val))}
                  options={[
                    { id: '0', label: 'Tắt' },
                    { id: '86400', label: '24 giờ' },
                    { id: '604800', label: '7 ngày' },
                    { id: '2592000', label: '30 ngày' },
                  ]}
                />
              </div>
            </div>

            <div className="py-3.5 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-[var(--tami-text-primary)]">
                  Nhấn Enter để gửi tin nhắn
                </p>
                <p className="text-xs text-[var(--tami-text-muted)]">
                  Tự động gửi khi nhấn Enter, Shift + Enter để xuống dòng.
                </p>
              </div>
              <IOSToggleSwitch
                checked={enterToSend}
                onChange={toggleEnterToSend}
                ariaLabel="Nhấn Enter để gửi tin nhắn"
                size="md"
              />
            </div>

            <div className="pt-3.5 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-[var(--tami-text-primary)]">
                  Tự động tải phương tiện (Hình ảnh & Video)
                </p>
                <p className="text-xs text-[var(--tami-text-muted)]">
                  Tải ảnh và video tự động khi có kết nối mạng ổn định.
                </p>
              </div>
              <IOSToggleSwitch
                checked={autoDownload}
                onChange={toggleAutoDownload}
                ariaLabel="Tự động tải phương tiện"
                size="md"
              />
            </div>
          </GlassCard>
        </div>
      )}

      {/* TAB 3: ÂM THANH & THÔNG BÁO */}
      {activeTab === 'am_thanh' && (
        <div className="space-y-4">
          <GlassCard padding="md" className="divide-y divide-[var(--tami-divider)]">
            <div className="pb-3.5 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--tami-text-primary)]">
                  {dict.settings.notificationSwitchLabel}
                </p>
                <p className="text-xs text-[var(--tami-text-muted)] leading-relaxed mt-0.5">
                  {notificationPermission === 'granted'
                    ? dict.common.onLabel
                    : notificationPermission === 'denied'
                      ? dict.notifications.permissionPromptDesc
                      : dict.notifications.permissionPromptTitle}
                </p>
              </div>
              <IOSToggleSwitch
                checked={notificationPermission === 'granted'}
                onChange={(val) => void handleToggleBrowserNotifications(val)}
                ariaLabel={dict.settings.notificationSwitchLabel}
                size="md"
              />
            </div>

            <div className="pt-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--tami-text-primary)]">
                  Thông báo cuộc gọi nền (Web Push)
                </p>
                <p className="text-xs text-[var(--tami-text-muted)] mt-0.5 leading-relaxed">
                  {webPushStatus?.subscribed
                    ? 'Thiết bị đã đăng ký nhận thông báo cuộc gọi đến khi ứng dụng chạy nền.'
                    : webPushStatus?.limitationNote ||
                      'Bật quyền thông báo để nhận cảnh báo cuộc gọi đến khi chuyển ứng dụng.'}
                </p>
              </div>
              <button
                type="button"
                disabled={isPushBusy}
                onClick={() => void handleToggleBrowserNotifications(!webPushStatus?.subscribed)}
                className="min-h-[38px] px-4 rounded-full tami-glass-subtle hover:bg-[var(--tami-glass)] text-xs font-bold text-[var(--tami-text-primary)] shrink-0 disabled:opacity-50"
              >
                {isPushBusy
                  ? 'Đang xử lý...'
                  : webPushStatus?.subscribed
                    ? 'Hủy Push'
                    : 'Kích hoạt'}
              </button>
            </div>

            <div className="pt-3.5 flex items-center justify-between gap-2.5">
              <span className="text-xs text-[var(--tami-text-muted)]">
                Xem lịch sử thông báo và tương tác gần đây.
              </span>
              <button
                type="button"
                onClick={() => navigate('notifications')}
                className="min-h-[38px] px-4 rounded-full tami-glass-subtle hover:bg-[var(--tami-glass)] text-xs font-bold text-[var(--tami-text-primary)] inline-flex items-center gap-2 shrink-0 transition-colors"
              >
                <Bell className="w-3.5 h-3.5 text-[var(--tami-accent-text)]" />
                <span>{dict.nav.notifications}</span>
                {unreadNotificationsCount > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full tami-gradient text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                    {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                  </span>
                )}
                <ChevronRight className="w-3.5 h-3.5 text-[var(--tami-text-muted)]" />
              </button>
            </div>
          </GlassCard>

          <GlassCard padding="md" className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[var(--tami-text-primary)] flex items-center gap-2">
                  <SolidPhoneSvgIcon size={16} className="w-4 h-4 text-[var(--tami-accent-text)]" />
                  <span>{dict.settings.audioSectionTitle}</span>
                </h2>
                <p className="text-xs text-[var(--tami-text-muted)] mt-0.5">
                  Rock Top Lemonade (cuộc gọi đến) & Clear Morning Time (chờ gọi đi).
                </p>
              </div>
              <Volume2 className="w-4 h-4 text-[var(--tami-accent-text)] shrink-0 mt-0.5" />
            </div>

            <div className="divide-y divide-[var(--tami-divider)]">
              <div className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[var(--tami-text-primary)] truncate">
                    Rock Top Lemonade
                  </p>
                  <p className="text-xs text-[var(--tami-text-muted)] truncate">
                    Nhạc chuông cuộc gọi đến
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handlePreviewPreset('rooftop')}
                  aria-label={
                    previewingSound === 'preset:rooftop'
                      ? 'Dừng nghe thử Rock Top Lemonade'
                      : 'Nghe thử Rock Top Lemonade'
                  }
                  className="min-h-[36px] px-3.5 rounded-full tami-glass-subtle text-xs font-bold inline-flex items-center gap-1.5 shrink-0 hover:bg-[var(--tami-glass)]"
                >
                  {previewingSound === 'preset:rooftop' ? (
                    <Square className="w-3.5 h-3.5 text-red-500" />
                  ) : (
                    <Play className="w-3.5 h-3.5 text-[var(--tami-accent-text)]" />
                  )}
                  <span>{previewingSound === 'preset:rooftop' ? 'Dừng' : 'Nghe thử'}</span>
                </button>
              </div>

              <div className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[var(--tami-text-primary)] truncate">
                    Clear Morning Time
                  </p>
                  <p className="text-xs text-[var(--tami-text-muted)] truncate">
                    Nhạc chuông chờ gọi đi
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handlePreviewPreset('waiting')}
                  aria-label={
                    previewingSound === 'preset:waiting'
                      ? 'Dừng nghe thử Clear Morning Time'
                      : 'Nghe thử Clear Morning Time'
                  }
                  className="min-h-[36px] px-3.5 rounded-full tami-glass-subtle text-xs font-bold inline-flex items-center gap-1.5 shrink-0 hover:bg-[var(--tami-glass)]"
                >
                  {previewingSound === 'preset:waiting' ? (
                    <Square className="w-3.5 h-3.5 text-red-500" />
                  ) : (
                    <Play className="w-3.5 h-3.5 text-emerald-400" />
                  )}
                  <span>{previewingSound === 'preset:waiting' ? 'Dừng' : 'Nghe thử'}</span>
                </button>
              </div>
            </div>

            <div className="pt-3 border-t border-[var(--tami-divider)] space-y-3.5">
              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <label htmlFor="tami-ringtone-volume" className="font-semibold text-[var(--tami-text-primary)]">
                    Âm lượng chuông & tín hiệu cuộc gọi
                  </label>
                  <span className="font-bold text-[var(--tami-accent-text)] tabular-nums">
                    {Math.round(draftRingtoneSettings.volume * 100)}%
                  </span>
                </div>
                <input
                  id="tami-ringtone-volume"
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round(draftRingtoneSettings.volume * 100)}
                  onChange={(e) =>
                    setDraftRingtoneSettings((prev) => ({
                      ...prev,
                      volume: Number(e.target.value) / 100,
                    }))
                  }
                  className="w-full accent-[#16A34A] cursor-pointer h-2 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-[var(--tami-text-primary)]">
                    Phát âm thanh khi có cuộc gọi đến
                  </p>
                  <p className="text-xs text-[var(--tami-text-muted)]">
                    Tách biệt hoàn toàn với âm thông báo tin nhắn.
                  </p>
                </div>
                <IOSToggleSwitch
                  checked={draftRingtoneSettings.incomingSoundEnabled}
                  onChange={(val) =>
                    setDraftRingtoneSettings((prev) => ({ ...prev, incomingSoundEnabled: val }))
                  }
                  ariaLabel="Bật hoặc tắt âm thanh cuộc gọi đến"
                  size="md"
                />
              </div>

              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-[var(--tami-text-primary)]">
                    Rung thiết bị khi có cuộc gọi đến
                  </p>
                  <p className="text-xs text-[var(--tami-text-muted)]">
                    Tự động dừng rung khi nhận, từ chối hoặc kết thúc cuộc gọi.
                  </p>
                </div>
                <IOSToggleSwitch
                  checked={draftRingtoneSettings.vibrationEnabled}
                  onChange={(val) =>
                    setDraftRingtoneSettings((prev) => ({ ...prev, vibrationEnabled: val }))
                  }
                  ariaLabel="Bật hoặc tắt rung cuộc gọi đến"
                  size="md"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => void handleResetRingtoneDefaults()}
                  className="min-h-[38px] px-4 rounded-full tami-glass-subtle hover:bg-[var(--tami-glass)] text-xs font-bold text-[var(--tami-text-secondary)] inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Khôi phục mặc định</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleSaveRingtoneSettings()}
                  className={`min-h-[38px] px-5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition-all ${
                    hasUnsavedRingtoneChanges
                      ? 'tami-gradient text-white shadow-md hover:brightness-105'
                      : 'tami-glass-subtle text-[var(--tami-text-primary)]'
                  }`}
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {hasUnsavedRingtoneChanges ? 'Lưu cài đặt' : 'Đã lưu'}
                  </span>
                </button>
              </div>
            </div>

            <div className="pt-3 border-t border-[var(--tami-divider)] space-y-2">
              <p className="text-xs font-bold text-[var(--tami-text-muted)]">
                Tín hiệu trạng thái cuộc gọi
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                {(
                  [
                    { id: 'ringback', label: 'Nhạc chờ gọi đi' },
                    { id: 'busy', label: 'Âm báo máy bận' },
                    { id: 'rejected', label: 'Bị từ chối' },
                    { id: 'missed', label: 'Cuộc gọi nhỡ' },
                    { id: 'ended', label: 'Kết thúc cuộc gọi' },
                    { id: 'failed', label: 'Lỗi kết nối' },
                  ] as const
                ).map((cue) => {
                  const active = previewingSound === `cue:${cue.id}`;
                  return (
                    <button
                      key={cue.id}
                      type="button"
                      onClick={() => handlePreviewToneCue(cue.id)}
                      className="min-h-[36px] px-3 rounded-2xl tami-glass-subtle hover:bg-[var(--tami-glass)] flex items-center justify-between gap-2 font-semibold text-[var(--tami-text-primary)]"
                    >
                      <span className="truncate">{cue.label}</span>
                      {active ? (
                        <Square className="w-3 h-3 text-red-500 shrink-0" />
                      ) : (
                        <Play className="w-3 h-3 text-[var(--tami-accent-text)] shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </GlassCard>
        </div>
      )}

      {/* TAB 4: BẢO MẬT & QUYỀN RIÊNG TƯ */}
      {activeTab === 'bao_mat' && (
        <div className="space-y-4">
          <GlassCard padding="md" className="divide-y divide-[var(--tami-divider)]">
            <div className="pb-3.5 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-[var(--tami-text-primary)] flex items-center gap-2 mb-1">
                  <Shield className="w-4 h-4 text-[var(--tami-accent-text)] shrink-0" />
                  <span>{dict.settings.privacySectionTitle}</span>
                </h2>
                <p className="text-sm font-semibold text-[var(--tami-text-primary)]">
                  Bảo vệ ảnh đại diện & ảnh bìa
                </p>
                <p className="text-xs text-[var(--tami-text-muted)] leading-relaxed">
                  Ngăn người khác chụp màn hình và tải xuống ảnh đại diện hoặc ảnh bìa của bạn.
                </p>
              </div>
              <IOSToggleSwitch
                checked={avatarProtection}
                onChange={toggleAvatarProtection}
                ariaLabel="Bảo vệ ảnh đại diện và ảnh bìa"
                size="md"
              />
            </div>

            <div className="py-3.5 space-y-2.5">
              <div>
                <p className="text-sm font-semibold text-[var(--tami-text-primary)] flex items-center gap-1.5">
                  <Eye className="w-4 h-4 text-[var(--tami-accent-text)]" />
                  <span>Trạng thái hoạt động & truy cập gần nhất</span>
                </p>
                <p className="text-xs text-[var(--tami-text-muted)] leading-relaxed mt-0.5">
                  {(() => {
                    const tier: PresencePrivacy =
                      currentUser.presencePrivacy ||
                      (currentUser.showLastSeen === false ? 'nobody' : 'everyone');
                    if (tier === 'everyone') return 'Mọi người đều có thể xem trạng thái hoạt động của bạn.';
                    if (tier === 'followers') return 'Chỉ người kết nối / theo dõi bạn mới xem được.';
                    return 'Ẩn hoàn toàn trạng thái trực tuyến và truy cập gần nhất.';
                  })()}
                </p>
              </div>
              <LiquidGlassSegmentedDock<PresencePrivacy>
                ariaLabel="Trạng thái hoạt động"
                size="md"
                value={
                  currentUser.presencePrivacy ||
                  (currentUser.showLastSeen === false ? 'nobody' : 'everyone')
                }
                onChange={(tier) => {
                  const labelMap: Record<PresencePrivacy, string> = {
                    everyone: 'Bật',
                    followers: 'Người theo dõi',
                    nobody: 'Tắt',
                  };
                  void updateProfile({
                    presencePrivacy: tier,
                    showLastSeen: tier !== 'nobody',
                  });
                  pushToast(`Đã cập nhật trạng thái hoạt động: ${labelMap[tier]}.`, 'success');
                }}
                options={[
                  { id: 'everyone', label: 'Bật' },
                  { id: 'followers', label: 'Người theo dõi' },
                  { id: 'nobody', label: 'Tắt' },
                ]}
              />
            </div>

            <div className="py-3.5 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-[var(--tami-text-primary)]">
                  Cho phép tìm kiếm bằng Email
                </p>
                <p className="text-xs text-[var(--tami-text-muted)] leading-relaxed">
                  Người dùng khác có thể tìm thấy tài khoản qua địa chỉ email đăng ký.
                </p>
              </div>
              <IOSToggleSwitch
                checked={currentUser.allowEmailSearch ?? false}
                onChange={(val) => updateProfile({ allowEmailSearch: val })}
                ariaLabel="Cho phép tìm kiếm tài khoản bằng Email"
                size="md"
              />
            </div>

            <div className="pt-3.5 space-y-2.5">
              <div>
                <p className="text-sm font-semibold text-[var(--tami-text-primary)] flex items-center gap-1.5">
                  <Ban className="w-4 h-4 text-red-500" />
                  <span>Danh sách người dùng đã chặn ({blockedUserIds.length})</span>
                </p>
                <p className="text-xs text-[var(--tami-text-muted)] leading-relaxed mt-0.5">
                  Người bị chặn không thể nhắn tin, gọi điện hoặc xem trạng thái hoạt động của bạn.
                </p>
              </div>

              {blockedUserIds.length === 0 ? (
                <p className="text-xs text-[var(--tami-text-muted)] italic py-1">
                  Bạn chưa chặn tài khoản nào.
                </p>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {blockedUserIds.map((uid) => {
                    const prof = blockedProfilesMap[uid];
                    const label = resolveDisplayName(uid, prof?.name || uid);
                    return (
                      <div
                        key={uid}
                        className="px-3 py-2 rounded-2xl tami-glass-subtle flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar src={prof?.avatarUrl} name={label} size="sm" />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[var(--tami-text-primary)] truncate">
                              {label}
                            </p>
                            <p className="text-[11px] text-[var(--tami-text-muted)] truncate">
                              {prof?.username ? `@${prof.username}` : uid}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void unblockUserAccount(uid)}
                          className="min-h-[32px] px-3.5 rounded-full bg-red-500/15 hover:bg-red-500/25 text-red-500 text-xs font-bold shrink-0 transition-colors"
                        >
                          Bỏ chặn
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {isAuthenticated && (
              <div className="pt-3.5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-[var(--tami-text-primary)]">
                    Quản lý phiên đăng nhập
                  </p>
                  <p className="text-xs text-[var(--tami-text-muted)]">
                    Buộc mọi thiết bị khác đăng xuất khỏi tài khoản của bạn ngay lập tức.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setLogoutAllError(null);
                    setLogoutAllOpen(true);
                  }}
                  className="min-h-[38px] px-4 rounded-full bg-red-500/12 hover:bg-red-500/20 border border-red-500/30 text-xs font-bold text-red-500 inline-flex items-center gap-1.5 shrink-0 transition-colors"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>Đăng xuất tất cả</span>
                </button>
              </div>
            )}
          </GlassCard>

          <AccountVerificationSection />

          <AccountLifecycleSection />
        </div>
      )}

      {/* TAB 5: PHÁP LÝ & PHIÊN BẢN */}
      {activeTab === 'phap_ly' && (
        <div className="space-y-4">
          <TamiOsVersionCard />

          <GlassCard padding="md" className="space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[var(--tami-text-primary)] flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[var(--tami-accent-text)] shrink-0" />
                  <span>{dict.settings.legalSectionTitle}</span>
                </h2>
                <p className="text-xs text-[var(--tami-text-muted)] mt-1">
                  Phiên bản 27.0 – Official Release · Hiệu lực 05/12/2026 · Hệ sinh thái TamiOS 27.0 · TimeSO™
                </p>
              </div>
              <ShieldCheck className="w-5 h-5 text-[var(--tami-accent-text)] shrink-0" />
            </div>

            <div className="divide-y divide-[var(--tami-divider)]">
              <button
                type="button"
                onClick={() => setPolicyModalTab('terms')}
                className="w-full py-3 text-left flex items-center justify-between gap-3 hover:opacity-85 transition-opacity"
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[var(--tami-text-primary)]">
                    Điều khoản dịch vụ & Chính sách sử dụng
                  </p>
                  <p className="text-[11px] text-[var(--tami-text-muted)] mt-0.5">
                    Chương I–XII · Điều 1–39 · Phiên bản 27.0
                  </p>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--tami-text-muted)] shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => setPolicyModalTab('privacy')}
                className="w-full py-3 text-left flex items-center justify-between gap-3 hover:opacity-85 transition-opacity"
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[var(--tami-text-primary)]">
                    Chính sách quyền riêng tư
                  </p>
                  <p className="text-[11px] text-[var(--tami-text-muted)] mt-0.5">
                    Chương I–XIII · Điều 1–29 · Bảo mật TimeSO™
                  </p>
                </div>
                <ChevronRight className="w-4 h-4 text-[var(--tami-text-muted)] shrink-0" />
              </button>
            </div>

            <p className="text-xs text-[var(--tami-text-muted)] pt-2 border-t border-[var(--tami-divider)]">
              Đơn vị phát triển: Tami Inc. · Hỗ trợ chính thức: tami.inc.os@gmail.com
            </p>
          </GlassCard>
        </div>
      )}

      <PolicyModal
        open={policyModalTab !== null}
        initialTab={policyModalTab ?? 'terms'}
        onClose={() => setPolicyModalTab(null)}
      />

      <Modal
        open={logoutAllOpen}
        onClose={() => {
          if (!isRevokingAll) setLogoutAllOpen(false);
        }}
        title="Đăng xuất tất cả thiết bị"
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/30 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
            <div className="text-xs text-[var(--tami-text-primary)] space-y-1 leading-relaxed">
              <p className="font-bold">Thu hồi toàn bộ phiên đăng nhập hiện có</p>
              <p className="text-[var(--tami-text-secondary)]">
                Thao tác này sẽ thu hồi mã làm mới Firebase Auth và buộc tất cả các thiết bị, trình duyệt hoặc tab khác đang đăng nhập tài khoản của bạn phải đăng xuất ngay lập tức.
              </p>
            </div>
          </div>

          {logoutAllError && (
            <div className="p-3 rounded-2xl bg-red-500/12 border border-red-500/35 text-xs text-red-500 font-semibold">
              {logoutAllError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={isRevokingAll}
              onClick={() => setLogoutAllOpen(false)}
              className="min-h-[40px] px-4 rounded-full tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] transition-colors disabled:opacity-50"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={isRevokingAll}
              onClick={async () => {
                setLogoutAllError(null);
                setIsRevokingAll(true);
                try {
                  await logoutAllDevices();
                  setLogoutAllOpen(false);
                } catch (err: any) {
                  setLogoutAllError(
                    err?.message || 'Không thể thu hồi phiên trên các thiết bị. Vui lòng thử lại.'
                  );
                } finally {
                  setIsRevokingAll(false);
                }
              }}
              className="min-h-[40px] px-5 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-2 transition-colors disabled:opacity-50"
            >
              {isRevokingAll && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Xác nhận đăng xuất tất cả</span>
            </button>
          </div>
        </div>
      </Modal>
    </motion.div>
  );
}
