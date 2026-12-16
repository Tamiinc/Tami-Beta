import React, { useState } from 'react';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import type { DeviceLockTombstone } from '@/src/lib/device/deviceId';

interface DeviceLostLockScreenProps {
  tombstone: DeviceLockTombstone;
  onCheckStatus: () => Promise<void>;
}

export function DeviceLostLockScreen({
  tombstone,
  onCheckStatus,
}: DeviceLostLockScreenProps) {
  const [checking, setChecking] = useState(false);

  const handleRefresh = async () => {
    setChecking(true);
    try {
      await onCheckStatus();
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100010] bg-[#07090F] text-white flex flex-col items-center justify-center px-6 py-10 select-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tami-lost-device-heading"
    >
      <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(circle_at_top,rgba(220,38,38,0.20),transparent_55%),radial-gradient(circle_at_bottom,rgba(22,163,74,0.14),transparent_55%)]" />

      <div className="relative z-10 w-full max-w-md rounded-3xl bg-[#111521]/95 border border-red-500/35 shadow-[0_24px_80px_rgba(0,0,0,0.75)] p-7 sm:p-9 text-center space-y-5">
        <div className="w-16 h-16 rounded-2xl mx-auto bg-gradient-to-br from-[#DC2626] to-[#991B1B] border border-red-400/40 flex items-center justify-center shadow-lg shadow-red-950/60">
          <ShieldAlert className="w-8 h-8 text-white" />
        </div>

        <div className="space-y-3">
          <h1
            id="tami-lost-device-heading"
            className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white"
          >
            Thiết bị này đã bị mất
          </h1>

          {tombstone.lostMessage?.trim() && (
            <div className="rounded-2xl bg-white/[0.06] border border-white/[0.10] px-4 py-3.5 text-sm sm:text-base font-medium text-[#E6EBF5] leading-relaxed break-words">
              {tombstone.lostMessage.trim()}
            </div>
          )}
        </div>

        <div className="pt-2 space-y-3">
          <p className="text-xs text-[#94A3B8] leading-relaxed">
            Chỉ có tài khoản và thiết bị đã thực hiện khóa mới có thể mở lại quyền truy cập cho thiết bị này.
          </p>

          <button
            type="button"
            disabled={checking}
            onClick={() => void handleRefresh()}
            className="inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.12] text-xs font-bold text-[#E2E8F0] transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            <span>{checking ? 'Đang kiểm tra...' : 'Kiểm tra trạng thái mở khóa'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
