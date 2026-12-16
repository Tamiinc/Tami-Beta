import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  KeyRound,
  Lock,
  ShieldCheck,
  ShieldAlert,
  Smartphone,
  Upload,
} from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { IOSToggleSwitch } from '@/src/components/ui/IOSToggleSwitch';
import {
  ensureDeviceIdentity,
  exportEncryptedIdentityBackup,
  generateFingerprintFromJwk,
  getUserDevices,
  importEncryptedIdentityBackup,
  isFingerprintVerified,
  markFingerprintVerified,
  type DeviceIdentity,
  type RemoteDeviceInfo,
} from '@/src/lib/crypto/e2ee';
import { getUserProfile } from '@/src/lib/firebase/authService';
import type { ChatConversation } from '@/src/types/tami';

interface E2EEModalProps {
  open: boolean;
  onClose: () => void;
  currentUid: string;
  conversation: ChatConversation;
  onToggleE2EE: (enabled: boolean) => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

export function E2EEModal({
  open,
  onClose,
  currentUid,
  conversation,
  onToggleE2EE,
  onToast,
}: E2EEModalProps) {
  const [localIdentity, setLocalIdentity] = useState<DeviceIdentity | null>(null);
  const [myDevices, setMyDevices] = useState<RemoteDeviceInfo[]>([]);
  const [peerFingerprint, setPeerFingerprint] = useState<string | null>(null);
  const [peerVerified, setPeerVerified] = useState(false);
  const [loading, setLoading] = useState(false);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [backupOutput, setBackupOutput] = useState('');
  const [restoreInput, setRestoreInput] = useState('');

  const peerUid = !conversation.isGroup
    ? conversation.participantIds?.find((id) => id !== currentUid) || null
    : null;

  useEffect(() => {
    if (!open || !currentUid) return;
    let cancelled = false;

    async function loadE2EEState() {
      setLoading(true);
      try {
        const identity = await ensureDeviceIdentity(currentUid);
        if (cancelled) return;
        setLocalIdentity(identity);

        const devices = await getUserDevices(currentUid);
        if (!cancelled) setMyDevices(devices);

        if (peerUid && !peerUid.startsWith('conv-') && !peerUid.startsWith('user-')) {
          const peerProfile = await getUserProfile(peerUid);
          if (peerProfile?.publicKeyJwk) {
            const fp = await generateFingerprintFromJwk(peerProfile.publicKeyJwk);
            if (!cancelled) {
              setPeerFingerprint(fp);
              setPeerVerified(isFingerprintVerified(currentUid, peerUid, fp));
            }
          } else if (!cancelled) {
            setPeerFingerprint(null);
            setPeerVerified(false);
          }
        }
      } catch (err) {
        console.warn('[E2EE Modal Load Error]:', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadE2EEState();
    return () => {
      cancelled = true;
    };
  }, [open, currentUid, peerUid]);

  const handleVerifyPeer = () => {
    if (!peerUid || !peerFingerprint) return;
    markFingerprintVerified(currentUid, peerUid, peerFingerprint);
    setPeerVerified(true);
    onToast('Đã xác minh khóa bảo mật thiết bị đối phương.', 'success');
  };

  const handleExportBackup = async () => {
    if (backupPassphrase.trim().length < 6) {
      onToast('Mật khẩu sao lưu cần tối thiểu 6 ký tự.', 'warning');
      return;
    }
    try {
      const json = await exportEncryptedIdentityBackup(currentUid, backupPassphrase.trim());
      setBackupOutput(json);
      onToast('Đã tạo bản sao lưu khóa mã hóa (PBKDF2 + AES-GCM).', 'success');
    } catch (err: any) {
      onToast(err?.message || 'Không thể sao lưu khóa.', 'error');
    }
  };

  const handleRestoreBackup = async () => {
    if (!restoreInput.trim() || backupPassphrase.trim().length < 6) {
      onToast('Nhập chuỗi sao lưu và mật khẩu giải mã (≥ 6 ký tự).', 'warning');
      return;
    }
    try {
      const restored = await importEncryptedIdentityBackup(
        currentUid,
        restoreInput.trim(),
        backupPassphrase.trim()
      );
      setLocalIdentity(restored);
      setRestoreInput('');
      onToast('Đã khôi phục khóa thiết bị thành công.', 'success');
    } catch {
      onToast('Mật khẩu sai hoặc dữ liệu sao lưu không hợp lệ.', 'error');
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Mã hóa đầu cuối (E2EE)" darkSurface>
      <div className="space-y-4 max-h-[75dvh] overflow-y-auto pr-1">
        {/* Enable/Disable Toggle for Conversation */}
        <div className="p-3.5 rounded-2xl tami-glass-subtle flex items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl tami-gradient-soft flex items-center justify-center text-[#4ADE80] shrink-0">
              <Lock className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[var(--tami-text-primary)]">
                Bật E2EE cho hội thoại này
              </p>
              <p className="text-xs text-[var(--tami-text-secondary)]">
                Mã hóa tin nhắn, tệp và tin nhắn thoại bằng AES-GCM 256-bit trước khi gửi.
              </p>
            </div>
          </div>
          <IOSToggleSwitch
            checked={Boolean(conversation.e2eeEnabled)}
            onChange={(val) => {
              void onToggleE2EE(val);
            }}
            ariaLabel="Bật mã hóa đầu cuối"
            size="sm"
          />
        </div>

        {/* Peer Safety Number / Verification */}
        {peerUid && (
          <div className="p-3.5 rounded-2xl tami-glass-subtle space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[var(--tami-text-primary)] flex items-center gap-1.5">
                {peerVerified ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-500" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-amber-500" />
                )}
                <span>Khóa công khai của {conversation.participantName}</span>
              </span>
              {peerFingerprint && (
                <span
                  className={`text-[11px] font-bold ${
                    peerVerified ? 'text-emerald-500' : 'text-amber-500'
                  }`}
                >
                  {peerVerified ? 'Đã xác minh' : 'Chưa xác minh'}
                </span>
              )}
            </div>

            {loading ? (
              <p className="text-xs text-[var(--tami-text-muted)]">Đang kiểm tra khóa công khai...</p>
            ) : peerFingerprint ? (
              <>
                <p className="font-mono text-xs tracking-wider text-[#B8BFD0] bg-[#0D1018] border border-white/[0.08] p-2.5 rounded-xl select-all break-all">
                  {peerFingerprint}
                </p>
                {!peerVerified && (
                  <GradientButton size="sm" onClick={handleVerifyPeer}>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Xác nhận khớp mã an toàn</span>
                  </GradientButton>
                )}
              </>
            ) : (
              <p className="text-xs text-[var(--tami-text-muted)]">
                Người nhận chưa đăng nhập để khởi tạo khóa công khai ECDH P-256 trên thiết bị của họ.
              </p>
            )}
          </div>
        )}

        {/* Current Device Fingerprint */}
        <div className="p-3.5 rounded-2xl tami-glass-subtle space-y-2">
          <p className="text-xs font-bold text-[var(--tami-text-primary)] flex items-center gap-1.5">
            <KeyRound className="w-4 h-4 text-[var(--tami-accent-text)]" />
            <span>Vân tay khóa thiết bị của bạn (ECDH P-256)</span>
          </p>
          <p className="font-mono text-xs tracking-wider text-[#B8BFD0] bg-[#0D1018] border border-white/[0.08] p-2.5 rounded-xl select-all break-all">
            {localIdentity?.fingerprint || 'Đang khởi tạo...'}
          </p>
          <p className="text-[11px] text-[var(--tami-text-muted)]">
            Khóa riêng tư được giữ cục bộ trên thiết bị này, không bao giờ gửi hoặc lưu dạng văn bản rõ lên Firestore.
          </p>
        </div>

        {/* Registered Devices */}
        {myDevices.length > 0 && (
          <div className="p-3.5 rounded-2xl tami-glass-subtle space-y-2">
            <p className="text-xs font-bold text-[var(--tami-text-primary)] flex items-center gap-1.5">
              <Smartphone className="w-4 h-4 text-[var(--tami-accent-text)]" />
              <span>Thiết bị đã liên kết ({myDevices.length})</span>
            </p>
            <div className="divide-y divide-[var(--tami-divider)]">
              {myDevices.map((d) => (
                <div key={d.deviceId} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-[var(--tami-text-primary)] truncate">
                      {d.deviceName}
                      {d.deviceId === localIdentity?.deviceId ? ' (Thiết bị này)' : ''}
                    </p>
                    <p className="font-mono text-[10px] text-[var(--tami-text-muted)] truncate">
                      {d.fingerprint}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Multi-device Key Backup & Restore */}
        <div className="p-3.5 rounded-2xl tami-glass-subtle space-y-2.5">
          <p className="text-xs font-bold text-[var(--tami-text-primary)]">
            Đồng bộ khóa sang thiết bị mới (Sao lưu có mật khẩu)
          </p>
          <input
            type="password"
            value={backupPassphrase}
            onChange={(e) => setBackupPassphrase(e.target.value)}
            placeholder="Nhập mật khẩu bảo vệ bản sao lưu (≥ 6 ký tự)"
            className="w-full min-h-[38px] px-3 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleExportBackup}
              className="min-h-[36px] px-3 rounded-xl tami-glass-btn text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Xuất khóa mã hóa</span>
            </button>
          </div>
          {backupOutput && (
            <textarea
              readOnly
              rows={3}
              value={backupOutput}
              onClick={(e) => (e.target as HTMLTextAreaElement).select()}
              className="w-full p-2.5 rounded-xl bg-black/20 font-mono text-[11px] text-[var(--tami-text-secondary)]"
            />
          )}
          <div className="pt-2 border-t border-[var(--tami-divider)] space-y-2">
            <textarea
              rows={2}
              value={restoreInput}
              onChange={(e) => setRestoreInput(e.target.value)}
              placeholder="Dán chuỗi sao lưu JSON vào đây để khôi phục trên thiết bị mới..."
              className="w-full p-2.5 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleRestoreBackup}
              className="min-h-[36px] px-3 rounded-xl tami-glass-btn text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Khôi phục khóa</span>
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
