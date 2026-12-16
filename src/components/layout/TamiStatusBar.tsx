import React, { useCallback, useEffect, useState } from 'react';

interface BatteryManagerLike extends EventTarget {
  level: number;
  charging: boolean;
}

export function TamiStatusBar() {
  const [batteryPct, setBatteryPct] = useState<number>(92);
  const [batteryCharging, setBatteryCharging] = useState<boolean>(false);
  const [isLowPowerMode, setIsLowPowerMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const saved = localStorage.getItem('tami_low_power_mode');
    if (saved !== null) return saved === 'true';
    const conn = (navigator as unknown as { connection?: { saveData?: boolean } }).connection;
    return Boolean(conn?.saveData);
  });
  const [statusHint, setStatusHint] = useState<string | null>(null);

  useEffect(() => {
    let batteryObj: BatteryManagerLike | null = null;
    const syncBattery = () => {
      if (!batteryObj) return;
      const pct = Math.max(1, Math.min(100, Math.round(batteryObj.level * 100)));
      setBatteryPct(pct);
      setBatteryCharging(Boolean(batteryObj.charging));
      // Tự động kích hoạt nhận diện tiết kiệm pin khi pin dưới hoặc bằng 20%
      if (pct <= 20 && !batteryObj.charging) {
        setIsLowPowerMode(true);
      }
    };

    const nav = navigator as Navigator & {
      getBattery?: () => Promise<BatteryManagerLike>;
    };
    if (typeof nav.getBattery === 'function') {
      nav
        .getBattery()
        .then((bat) => {
          batteryObj = bat;
          syncBattery();
          bat.addEventListener('levelchange', syncBattery);
          bat.addEventListener('chargingchange', syncBattery);
        })
        .catch(() => {});
    }

    return () => {
      if (batteryObj) {
        batteryObj.removeEventListener('levelchange', syncBattery);
        batteryObj.removeEventListener('chargingchange', syncBattery);
      }
    };
  }, []);

  // Lưu trạng thái tiết kiệm pin để đồng bộ
  useEffect(() => {
    try {
      localStorage.setItem('tami_low_power_mode', String(isLowPowerMode));
      window.dispatchEvent(
        new CustomEvent('tami:low-power-mode-change', {
          detail: { isLowPowerMode },
        })
      );
    } catch {}
  }, [isLowPowerMode]);

  // Click vào biểu tượng pin để chuyển đổi linh hoạt chế độ kiểm tra và sử dụng
  const handleBatteryClick = useCallback(() => {
    if (!batteryCharging && !isLowPowerMode) {
      // 1. Chuyển sang chế độ Tiết kiệm pin (Màu vàng)
      setIsLowPowerMode(true);
      setStatusHint('Chế độ tiết kiệm pin (Màu vàng)');
    } else if (isLowPowerMode && !batteryCharging) {
      // 2. Chuyển sang chế độ Đang sạc (Màu xanh + Tia sét 2 vạch)
      setIsLowPowerMode(false);
      setBatteryCharging(true);
      setStatusHint('Đang sạc (Màu xanh & Tia sét 2 vạch)');
    } else {
      // 3. Chuyển về chế độ Bình thường (Màu trắng)
      setIsLowPowerMode(false);
      setBatteryCharging(false);
      setStatusHint('Chế độ bình thường (Màu trắng)');
    }

    const timer = window.setTimeout(() => {
      setStatusHint(null);
    }, 2400);

    return () => window.clearTimeout(timer);
  }, [batteryCharging, isLowPowerMode]);

  // Màu sắc nhận diện theo yêu cầu:
  // - Đang sạc: Màu xanh lá + tia sét 2 vạch ở chính giữa cục pin
  // - Tiết kiệm pin: Màu vàng
  // - Bình thường: Màu trắng
  const isCharging = batteryCharging;
  const isSaving = !isCharging && (isLowPowerMode || batteryPct <= 20);

  const batColor = isCharging
    ? '#34d399'
    : isSaving
    ? '#ffd60a'
    : 'var(--sb-fg, #ffffff)';

  const modeLabel = isCharging
    ? 'Đang sạc (Màu xanh & Tia sét 2 vạch)'
    : isSaving
    ? 'Chế độ tiết kiệm pin (Màu vàng)'
    : 'Chế độ bình thường (Màu trắng)';

  return (
    <header
      id="statusBar"
      className="tami-status-bar"
      aria-label="Thanh trạng thái pin"
    >
      <div className="relative inline-flex items-center">
        {statusHint && (
          <div
            role="status"
            aria-live="polite"
            className="absolute right-full mr-2.5 top-1/2 -translate-y-1/2 px-2.5 py-1 rounded-full text-[11px] font-bold text-white bg-slate-900/90 backdrop-blur-md border border-white/15 shadow-xl whitespace-nowrap animate-in fade-in zoom-in-95 pointer-events-none z-30"
          >
            {statusHint}
          </div>
        )}

        <button
          type="button"
          id="sbBattery"
          onClick={handleBatteryClick}
          className={`sb-battery inline-flex items-center shrink-0 cursor-pointer ${
            isCharging ? 'is-charging' : ''
          } ${isSaving ? 'is-saving' : ''}`}
          title={`Pin ${batteryPct}% • ${modeLabel} (Nhấn để chuyển đổi)`}
          aria-label={`Pin ${batteryPct}%, ${modeLabel}`}
        >
          <span
            className="tami-sb-bat-icon"
            style={{
              borderColor: isCharging
                ? 'rgba(52, 211, 153, 0.45)'
                : isSaving
                ? 'rgba(255, 214, 10, 0.45)'
                : undefined,
            }}
          >
            {/* Thanh hiển thị dung lượng pin */}
            <span
              id="sbBatFill"
              className="tami-sb-bat-fill"
              style={{
                width: `${batteryPct}%`,
                background: batColor,
              }}
            />

            {/* Tia sét 2 vạch nằm ở chính giữa cục pin luôn khi đang sạc */}
            {isCharging && (
              <span className="tami-sb-bat-bolt" aria-hidden="true">
                <svg
                  viewBox="0 0 10 12"
                  width="7.5"
                  height="10.5"
                  fill="none"
                  className="block"
                >
                  {/* Tia sét đúng 2 vạch: Vạch 1 xiên từ trên phải xuống giữa, Vạch 2 xiên từ giữa xuống dưới trái */}
                  <path
                    d="M6 1.2 L2.4 5.8 H6.4 L2.8 10.8"
                    stroke="#ffffff"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
            )}
          </span>
        </button>
      </div>
    </header>
  );
}
