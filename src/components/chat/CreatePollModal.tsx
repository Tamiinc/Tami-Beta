import React, { useState } from 'react';
import { BarChart3, Plus, Trash2 } from 'lucide-react';
import { Modal } from '@/src/components/ui/Modal';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { IOSToggleSwitch } from '@/src/components/ui/IOSToggleSwitch';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import { callGroupsApi } from '@/src/lib/firebase/groupCommunityService';
import { useAppState } from '@/src/context/AppStateContext';

interface CreatePollModalProps {
  open: boolean;
  onClose: () => void;
  conversationId: string;
}

export function CreatePollModal({ open, onClose, conversationId }: CreatePollModalProps) {
  const { currentUser, pushToast } = useAppState();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleOptionChange = (idx: number, val: string) => {
    setOptions((prev) => prev.map((item, i) => (i === idx ? val : item)));
  };

  const addOption = () => {
    if (options.length >= 8) return;
    setOptions((prev) => [...prev, '']);
  };

  const removeOption = (idx: number) => {
    if (options.length <= 2) return;
    setOptions((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanQ = question.trim();
    const cleanOpts = options.map((o) => o.trim()).filter(Boolean);
    if (!cleanQ || cleanOpts.length < 2) {
      pushToast('Vui lòng nhập câu hỏi và tối thiểu 2 lựa chọn hợp lệ.', 'warning');
      return;
    }
    setSubmitting(true);
    try {
      await callGroupsApi('POST', {
        entity: 'group',
        action: 'create_poll',
        groupId: conversationId,
        question: cleanQ,
        options: cleanOpts,
        allowMultiple,
        actorName: currentUser.name,
        actorAvatar: currentUser.avatarUrl || null,
      });
      pushToast('Đã tạo bình chọn trong nhóm.', 'success');
      setQuestion('');
      setOptions(['', '']);
      setAllowMultiple(false);
      onClose();
    } catch (err: any) {
      pushToast(err?.message || 'Không thể tạo bình chọn.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Tạo bình chọn nhóm" maxWidthClass="max-w-md" darkSurface>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-[var(--tami-text-secondary)] flex items-center gap-1.5">
            <BarChart3 strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-[#4ADE80]" />
            <span>Câu hỏi bình chọn</span>
          </label>
          <input
            type="text"
            required
            maxLength={240}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ví dụ: Cuối tuần này nhóm mình họp lúc mấy giờ?"
            className="w-full min-h-[42px] px-3.5 rounded-2xl tami-glass-subtle text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[var(--tami-text-secondary)]">
              Các phương án ({options.length}/8)
            </span>
            {options.length < 8 && (
              <button
                type="button"
                onClick={addOption}
                className="text-xs font-bold text-[var(--tami-accent-text)] inline-flex items-center gap-1 hover:underline"
              >
                <Plus strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                <span>Thêm lựa chọn</span>
              </button>
            )}
          </div>

          <div className="space-y-2 max-h-60 overflow-y-auto pr-0.5">
            {options.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={120}
                  value={opt}
                  onChange={(e) => handleOptionChange(idx, e.target.value)}
                  placeholder={`Lựa chọn ${idx + 1}`}
                  className="flex-1 min-h-[40px] px-3.5 rounded-xl tami-glass-subtle text-sm text-[var(--tami-text-primary)] placeholder:text-[var(--tami-text-muted)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    onClick={() => removeOption(idx)}
                    aria-label="Xóa lựa chọn"
                    className="w-9 h-9 rounded-xl tami-glass-subtle text-[var(--tami-text-muted)] hover:text-red-400 flex items-center justify-center shrink-0"
                  >
                    <Trash2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="p-3 rounded-2xl tami-glass-subtle flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold text-[var(--tami-text-primary)]">
              Cho phép chọn nhiều phương án
            </p>
            <p className="text-[11px] text-[var(--tami-text-muted)]">
              Thành viên có thể bỏ phiếu cho nhiều lựa chọn cùng lúc.
            </p>
          </div>
          <IOSToggleSwitch
            checked={allowMultiple}
            onChange={setAllowMultiple}
            ariaLabel="Cho phép chọn nhiều phương án"
            size="sm"
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 rounded-xl tami-glass-subtle text-xs font-bold text-[var(--tami-text-secondary)]"
          >
            Hủy
          </button>
          <GradientButton type="submit" size="sm" disabled={submitting}>
            {submitting ? 'Đang tạo...' : 'Đăng bình chọn'}
          </GradientButton>
        </div>
      </form>
    </Modal>
  );
}
