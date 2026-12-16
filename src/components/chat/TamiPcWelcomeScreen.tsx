import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, MessageSquare, Monitor, Sparkles } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useLanguage } from '@/src/context/LanguageContext';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';

interface TamiPcWelcomeScreenProps {
  onSelectFirstChat?: () => void;
  className?: string;
}

interface WelcomeSlideData {
  id: string;
  imageSrc: string;
  imageAlt: string;
  title: string;
  subtitle: string;
  detail: string;
  badgeLabel?: string;
}

export function TamiPcWelcomeScreen({
  onSelectFirstChat,
  className = '',
}: TamiPcWelcomeScreenProps) {
  const { dict } = useLanguage();
  const [currentSlideIndex, setCurrentSlideIndex] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const touchStartXRef = useRef<number | null>(null);

  // 4 Independent slides using the exact new images provided by the user
  const slides: WelcomeSlideData[] = useMemo(
    () => [
      {
        id: 'device-sync',
        imageSrc: '/assets/aistudio/__ng_B___a_Thi_t_B__43f57105.png',
        imageAlt: 'Đồng bộ đa thiết bị trên Tami PC',
        title: dict.tamiPc.slide4Title,
        subtitle: dict.tamiPc.slide4Desc,
        detail: dict.tamiPc.slide4Detail,
        badgeLabel: 'Multi-device Sync',
      },
      {
        id: 'send-files',
        imageSrc: '/assets/aistudio/G_i_T_p_Dung_L__ng_L_n_23def81e.png',
        imageAlt: 'Gửi tệp dung lượng lớn trên Tami PC',
        title: dict.tamiPc.slide2Title,
        subtitle: dict.tamiPc.slide2Desc,
        detail: dict.tamiPc.slide2Detail,
        badgeLabel: '1GB+ Files',
      },
      {
        id: 'cloud-storage',
        imageSrc: '/assets/aistudio/L_u_Tr____m_M_y_253ece50.png',
        imageAlt: 'Lưu trữ đám mây trên Tami PC',
        title: dict.tamiPc.slide3Title,
        subtitle: dict.tamiPc.slide3Desc,
        detail: dict.tamiPc.slide3Detail,
        badgeLabel: 'Cloud Vault',
      },
      {
        id: 'messaging-calls',
        imageSrc: '/assets/aistudio/Nh_n_Tin_V__G_i__i_n_1fd51b79.png',
        imageAlt: 'Nhắn tin và gọi điện trên Tami PC',
        title: dict.tamiPc.slide1Title,
        subtitle: dict.tamiPc.slide1Desc,
        detail: dict.tamiPc.slide1Detail,
        badgeLabel: 'HD Audio & Video',
      },
    ],
    [dict]
  );

  const totalSlides = slides.length;

  const nextSlide = useCallback(() => {
    setCurrentSlideIndex((prev) => (prev + 1) % totalSlides);
  }, [totalSlides]);

  const prevSlide = useCallback(() => {
    setCurrentSlideIndex((prev) => (prev - 1 + totalSlides) % totalSlides);
  }, [totalSlides]);

  // Auto-play carousel every 5.2 seconds, pausing when user hovers or interacts
  useEffect(() => {
    if (isHovered) return;
    const timer = window.setInterval(() => {
      nextSlide();
    }, 5200);

    return () => window.clearInterval(timer);
  }, [isHovered, nextSlide]);

  // Keyboard navigation for desktop clients (ArrowLeft, ArrowRight)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.key === 'ArrowRight') {
        nextSlide();
      } else if (e.key === 'ArrowLeft') {
        prevSlide();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [nextSlide, prevSlide]);

  const activeSlide = slides[currentSlideIndex];

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      touchStartXRef.current = e.touches[0].clientX;
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null || e.changedTouches.length === 0) return;
    const diffX = e.changedTouches[0].clientX - touchStartXRef.current;
    touchStartXRef.current = null;
    if (Math.abs(diffX) > 40) {
      if (diffX < 0) {
        nextSlide();
      } else {
        prevSlide();
      }
    }
  };

  return (
    <div
      role="region"
      aria-label="Tami PC Welcome Screen"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className={`w-full h-full flex flex-col items-center justify-between p-4 sm:p-8 lg:p-10 select-none overflow-y-auto ${className}`}
    >
      {/* Top Welcome Title & Subtitle */}
      <div className="w-full max-w-xl text-center space-y-2 pt-2 sm:pt-4">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/[0.06] border border-white/[0.08] backdrop-blur-md text-xs font-semibold text-[#B8BFD0] shadow-sm">
          <Monitor strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-[#4ADE80]" />
          <span>{dict.tamiPc.desktopAppBadge}</span>
        </div>

        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--tami-text-primary)] whitespace-nowrap">
          Chào mừng đến với{' '}
          <span className="tami-gradient-text drop-shadow-[0_2px_10px_rgba(22,163,74,0.3)]">
            Tami PC
          </span>
          !
        </h1>

        <p className="text-xs sm:text-sm text-[var(--tami-text-muted)] leading-relaxed max-w-lg mx-auto">
          {dict.tamiPc.welcomeSubtitle}
        </p>
      </div>

      {/* Center Interactive Carousel Slide */}
      <div className="w-full max-w-xl flex-1 flex flex-col items-center justify-center my-4 sm:my-6 relative min-h-[340px]">
        {/* Left Arrow Button */}
        <button
          type="button"
          onClick={prevSlide}
          aria-label={dict.tamiPc.prevSlide}
          title={dict.tamiPc.prevSlide}
          className="absolute -left-2 sm:-left-6 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 border border-white/15 backdrop-blur-xl flex items-center justify-center text-[#F4F6FB] transition-all shadow-md group"
        >
          <ChevronLeft
            strokeWidth={TAMI_ICON_STROKE}
            className="w-5 h-5 group-hover:-translate-x-0.5 transition-transform"
          />
        </button>

        {/* Right Arrow Button */}
        <button
          type="button"
          onClick={nextSlide}
          aria-label={dict.tamiPc.nextSlide}
          title={dict.tamiPc.nextSlide}
          className="absolute -right-2 sm:-right-6 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 border border-white/15 backdrop-blur-xl flex items-center justify-center text-[#F4F6FB] transition-all shadow-md group"
        >
          <ChevronRight
            strokeWidth={TAMI_ICON_STROKE}
            className="w-5 h-5 group-hover:translate-x-0.5 transition-transform"
          />
        </button>

        {/* Slide Content with AnimatePresence */}
        <div className="w-full flex flex-col items-center justify-center text-center px-4">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeSlide.id}
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -12, scale: 0.98 }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
              className="w-full flex flex-col items-center"
            >
              {/* Artwork Image */}
              <div className="relative w-full max-w-[340px] sm:max-w-[400px] aspect-[4/3] flex items-center justify-center">
                <img
                  src={activeSlide.imageSrc}
                  alt={activeSlide.imageAlt}
                  referrerPolicy="no-referrer"
                  loading="eager"
                  className="max-h-[220px] sm:max-h-[260px] w-auto max-w-full object-contain drop-shadow-[0_16px_36px_rgba(0,0,0,0.55)] pointer-events-none select-none transition-transform duration-300"
                />
              </div>

              {/* Text Rendered as Actual Text in DOM (Strictly non-wrapped / single line where appropriate) */}
              <div className="mt-3 sm:mt-5 space-y-1.5 max-w-lg">
                <h2 className="text-lg sm:text-xl font-bold tracking-tight tami-gradient-text whitespace-nowrap">
                  {activeSlide.title}
                </h2>
                <p className="text-sm sm:text-base font-semibold text-[var(--tami-text-primary)] whitespace-nowrap">
                  {activeSlide.subtitle}
                </p>
                <p className="text-xs text-[var(--tami-text-muted)] leading-relaxed">
                  {activeSlide.detail}
                </p>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* Bottom Controls: Carousel Dot Indicators + Optional Start Chat Button */}
      <div className="w-full max-w-md flex flex-col items-center gap-4 pb-2 sm:pb-4">
        {/* Dot / Pill Indicators */}
        <div
          role="tablist"
          aria-label="Carousel pagination"
          className="flex items-center justify-center gap-2"
        >
          {slides.map((s, idx) => {
            const isActive = idx === currentSlideIndex;
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-label={`Go to slide ${idx + 1}: ${s.title}`}
                onClick={() => setCurrentSlideIndex(idx)}
                className={`transition-all duration-300 rounded-full ${
                  isActive
                    ? 'w-7 h-2 bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] shadow-[0_0_12px_rgba(22,163,74,0.6)]'
                    : 'w-2 h-2 bg-white/20 hover:bg-white/40'
                }`}
              />
            );
          })}
        </div>

        {/* Start Chatting / Quick Hint */}
        {onSelectFirstChat && (
          <button
            type="button"
            onClick={onSelectFirstChat}
            className="min-h-[38px] px-5 py-2 rounded-full tami-glass hover:bg-[var(--tami-glass-specular)] border border-[var(--tami-glass-border)] text-xs font-semibold text-[var(--tami-text-secondary)] hover:text-[var(--tami-text-primary)] inline-flex items-center gap-2 transition-all hover:scale-[1.02] active:scale-[0.98] shadow-sm whitespace-nowrap"
          >
            <MessageSquare strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-[#4ADE80]" />
            <span>{dict.tamiPc.selectChatPrompt}</span>
          </button>
        )}
      </div>
    </div>
  );
}
