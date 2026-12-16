import React, { useCallback, useEffect, useRef, useState } from 'react';

const TRACK_PADDING_Y = 6;
const MIN_THUMB_HEIGHT = 44;

export function TamiScrollbar() {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);

  const [visible, setVisible] = useState(false);
  const [dragging, setDragging] = useState(false);

  const metricsRef = useRef({
    scrollHeight: 0,
    clientHeight: 0,
    maxScroll: 0,
    trackHeight: 0,
    thumbHeight: MIN_THUMB_HEIGHT,
    thumbTop: 0,
    visible: false,
  });

  const dragRef = useRef({
    active: false,
    startY: 0,
    startScrollTop: 0,
  });

  const rafRef = useRef<number | null>(null);

  const syncMetricsNow = useCallback(() => {
    const doc = document.documentElement;
    const scrollHeight = Math.max(doc.scrollHeight, document.body?.scrollHeight ?? 0);
    const clientHeight = window.innerHeight || doc.clientHeight;
    const maxScroll = Math.max(0, scrollHeight - clientHeight);
    const isScrollable = maxScroll > 2;

    if (metricsRef.current.visible !== isScrollable) {
      metricsRef.current.visible = isScrollable;
      setVisible(isScrollable);
      document.body.classList.toggle('has-tami-scrollbar', isScrollable);
    }

    if (!isScrollable) return;

    const trackEl = trackRef.current;
    const thumbEl = thumbRef.current;
    const fullTrackH = trackEl?.clientHeight || clientHeight;
    const usableTrackH = Math.max(MIN_THUMB_HEIGHT, fullTrackH - TRACK_PADDING_Y * 2);

    const ratio = clientHeight / scrollHeight;
    const thumbHeight = Math.max(
      MIN_THUMB_HEIGHT,
      Math.min(usableTrackH, Math.round(usableTrackH * ratio))
    );
    const scrollableTrack = Math.max(1, usableTrackH - thumbHeight);
    const scrollProgress = Math.min(1, Math.max(0, window.scrollY / maxScroll));
    const thumbTop = TRACK_PADDING_Y + scrollProgress * scrollableTrack;

    const prevHeight = metricsRef.current.thumbHeight;
    const prevTop = metricsRef.current.thumbTop;

    metricsRef.current.scrollHeight = scrollHeight;
    metricsRef.current.clientHeight = clientHeight;
    metricsRef.current.maxScroll = maxScroll;
    metricsRef.current.trackHeight = usableTrackH;
    metricsRef.current.thumbHeight = thumbHeight;
    metricsRef.current.thumbTop = thumbTop;

    if (thumbEl) {
      if (Math.abs(prevHeight - thumbHeight) > 0.5 || !thumbEl.style.height) {
        thumbEl.style.height = `${thumbHeight}px`;
      }
      if (Math.abs(prevTop - thumbTop) > 0.5 || !thumbEl.style.transform) {
        thumbEl.style.transform = `translate3d(0, ${thumbTop.toFixed(1)}px, 0)`;
      }
    }
  }, []);

  const scheduleSync = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      syncMetricsNow();
    });
  }, [syncMetricsNow]);

  useEffect(() => {
    syncMetricsNow();

    window.addEventListener('scroll', scheduleSync, { passive: true });
    window.addEventListener('resize', scheduleSync, { passive: true });

    const resizeObserver = new ResizeObserver(scheduleSync);
    if (document.body) {
      resizeObserver.observe(document.body);
    }

    const mutationObserver = new MutationObserver((mutations) => {
      for (const m of mutations) {
        const target = m.target as HTMLElement | null;
        if (!target) continue;
        if (
          target === document.body &&
          m.type === 'attributes' &&
          m.attributeName === 'class'
        ) {
          continue;
        }
        if (
          target.closest?.('.tami-scrollbar-track') ||
          target.closest?.('.tami-bottom-bar-wrap') ||
          target.closest?.('.tami-ambient-canvas')
        ) {
          continue;
        }
        scheduleSync();
        break;
      }
    });
    const observeTarget = document.getElementById('root') || document.body || document.documentElement;
    mutationObserver.observe(observeTarget, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style'],
    });

    return () => {
      window.removeEventListener('scroll', scheduleSync);
      window.removeEventListener('resize', scheduleSync);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
      document.body.classList.remove('has-tami-scrollbar');
    };
  }, [scheduleSync, syncMetricsNow]);

  useEffect(() => {
    if (visible) {
      syncMetricsNow();
    }
  }, [visible, syncMetricsNow]);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (!dragRef.current.active) return;
      const m = metricsRef.current;
      const usableRange = Math.max(1, m.trackHeight - m.thumbHeight);
      const deltaY = e.clientY - dragRef.current.startY;
      const scrollDelta = (deltaY / usableRange) * m.maxScroll;
      window.scrollTo({
        top: Math.min(m.maxScroll, Math.max(0, dragRef.current.startScrollTop + scrollDelta)),
        behavior: 'auto',
      });
    };

    const onPointerUp = () => {
      if (!dragRef.current.active) return;
      dragRef.current.active = false;
      setDragging(false);
      document.body.style.userSelect = '';
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      document.body.style.userSelect = '';
    };
  }, []);

  const handleThumbPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    e.preventDefault();
    dragRef.current = {
      active: true,
      startY: e.clientY,
      startScrollTop: window.scrollY,
    };
    setDragging(true);
    document.body.style.userSelect = 'none';
  };

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const trackEl = trackRef.current;
    if (!trackEl) return;
    const rect = trackEl.getBoundingClientRect();
    const m = metricsRef.current;
    const clickY = e.clientY - rect.top - TRACK_PADDING_Y - m.thumbHeight / 2;
    const usableRange = Math.max(1, m.trackHeight - m.thumbHeight);
    const ratio = Math.min(1, Math.max(0, clickY / usableRange));
    window.scrollTo({
      top: ratio * m.maxScroll,
      behavior: 'smooth',
    });
  };

  if (!visible) return null;

  return (
    <div
      ref={trackRef}
      role="scrollbar"
      aria-orientation="vertical"
      aria-label="Page scrollbar"
      onPointerDown={handleTrackPointerDown}
      className={`tami-scrollbar-track ${dragging ? 'is-dragging' : ''}`}
    >
      <div
        ref={thumbRef}
        onPointerDown={handleThumbPointerDown}
        className={`tami-scrollbar-thumb ${dragging ? 'is-dragging' : ''}`}
      />
    </div>
  );
}
