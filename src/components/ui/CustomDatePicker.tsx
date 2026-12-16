import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, Calendar as CalendarIcon, Check } from 'lucide-react';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';

interface CustomDatePickerProps {
  value?: string; // YYYY-MM-DD or readable
  onChange: (dateStr: string) => void;
  onClose: () => void;
  title?: string;
}

export function CustomDatePicker({ value, onChange, onClose, title = 'Chọn ngày' }: CustomDatePickerProps) {
  // Parse initial date or default to current in Asia/Ho_Chi_Minh timezone
  const now = new Date();
  const [currentYear, setCurrentYear] = useState(() => {
    if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return parseInt(value.split('-')[0], 10);
    }
    return now.getFullYear();
  });
  const [currentMonth, setCurrentMonth] = useState(() => {
    if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return parseInt(value.split('-')[1], 10) - 1;
    }
    return now.getMonth();
  });
  const [selectedDay, setSelectedDay] = useState<number>(() => {
    if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return parseInt(value.split('-')[2], 10);
    }
    return now.getDate();
  });

  const monthNames = [
    'Tháng 1', 'Tháng 2', 'Tháng 3', 'Tháng 4',
    'Tháng 5', 'Tháng 6', 'Tháng 7', 'Tháng 8',
    'Tháng 9', 'Tháng 10', 'Tháng 11', 'Tháng 12'
  ];

  const getDaysInMonth = (year: number, month: number) => {
    return new Date(year, month + 1, 0).getDate();
  };

  const getFirstDayOfMonth = (year: number, month: number) => {
    let day = new Date(year, month, 1).getDay();
    // Adjust so Monday = 0, Sunday = 6
    return day === 0 ? 6 : day - 1;
  };

  const totalDays = getDaysInMonth(currentYear, currentMonth);
  const startDay = getFirstDayOfMonth(currentYear, currentMonth);

  const prevMonth = () => {
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear((y) => y - 1);
    } else {
      setCurrentMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear((y) => y + 1);
    } else {
      setCurrentMonth((m) => m + 1);
    }
  };

  const handleConfirm = () => {
    const mm = String(currentMonth + 1).padStart(2, '0');
    const dd = String(selectedDay).padStart(2, '0');
    const formatted = `${currentYear}-${mm}-${dd}`;
    onChange(formatted);
    onClose();
  };

  const handleToday = () => {
    setCurrentYear(now.getFullYear());
    setCurrentMonth(now.getMonth());
    setSelectedDay(now.getDate());
  };

  return (
    <div className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-3xl tami-glass-strong border border-[var(--tami-glass-border)] shadow-2xl p-6 space-y-5 animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-[var(--tami-text-primary)]">
            <CalendarIcon strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5 text-[#22C55E]" />
            <h3 className="font-bold text-base">{title}</h3>
          </div>
          <LiquidGlassCloseButton
            size="sm"
            onClick={onClose}
            ariaLabel="Đóng"
          />
        </div>

        {/* Month & Year Header */}
        <div className="flex items-center justify-between bg-[var(--tami-glass-subtle)] px-4 py-2.5 rounded-2xl">
          <button
            type="button"
            onClick={prevMonth}
            aria-label="Tháng trước"
            className="p-1 rounded-xl text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] hover:bg-white/10 transition-colors"
          >
            <ChevronLeft strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />
          </button>
          <span className="text-sm font-bold text-[var(--tami-text-primary)]">
            {monthNames[currentMonth]} {currentYear}
          </span>
          <button
            type="button"
            onClick={nextMonth}
            aria-label="Tháng sau"
            className="p-1 rounded-xl text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] hover:bg-white/10 transition-colors"
          >
            <ChevronRight strokeWidth={TAMI_ICON_STROKE} className="w-5 h-5" />
          </button>
        </div>

        {/* Weekdays */}
        <div className="grid grid-cols-7 text-center text-[11px] font-bold text-[var(--tami-text-muted)]">
          <span>T2</span>
          <span>T3</span>
          <span>T4</span>
          <span>T5</span>
          <span>T6</span>
          <span>T7</span>
          <span>CN</span>
        </div>

        {/* Days Grid */}
        <div className="grid grid-cols-7 gap-1.5 text-center">
          {Array.from({ length: startDay }).map((_, idx) => (
            <div key={`empty-${idx}`} />
          ))}
          {Array.from({ length: totalDays }).map((_, idx) => {
            const dayNum = idx + 1;
            const isSelected = dayNum === selectedDay;
            const isToday =
              dayNum === now.getDate() &&
              currentMonth === now.getMonth() &&
              currentYear === now.getFullYear();

            return (
              <button
                key={`day-${dayNum}`}
                type="button"
                onClick={() => setSelectedDay(dayNum)}
                className={`h-9 w-9 mx-auto rounded-2xl text-xs font-semibold flex items-center justify-center transition-all ${
                  isSelected
                    ? 'tami-gradient text-white shadow-md font-bold scale-105'
                    : isToday
                    ? 'border border-[#22C55E] text-[var(--tami-text-primary)] bg-[#16A34A]/15'
                    : 'text-[var(--tami-text-primary)] hover:bg-[var(--tami-glass-subtle)]'
                }`}
              >
                {dayNum}
              </button>
            );
          })}
        </div>

        {/* Actions */}
        <div className="flex items-center justify-between pt-2 border-t border-[var(--tami-divider)]">
          <button
            type="button"
            onClick={handleToday}
            className="px-3 py-1.5 rounded-xl text-xs font-bold text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] hover:bg-[var(--tami-glass-subtle)] transition-colors"
          >
            Hôm nay
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-bold text-[var(--tami-text-secondary)] hover:bg-[var(--tami-glass-subtle)] transition-colors"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              className="px-5 py-2 rounded-xl tami-gradient text-white text-xs font-bold shadow-sm hover:brightness-105 active:scale-95 transition-all"
            >
              Xác nhận
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
