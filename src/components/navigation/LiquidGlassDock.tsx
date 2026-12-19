import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useAppState } from '@/src/context/AppStateContext';
import { useLanguage } from '@/src/context/LanguageContext';
import { useTheme } from '@/src/context/ThemeContext';
import {
  DockWebGLSurface,
  type DockWebGLSurfaceHandle,
  type PointerUniformState,
} from '@/src/components/navigation/DockWebGLSurface';
import { SolidPhoneSvgIcon } from '@/src/components/ui/TamiIcons';
import type { RouteId } from '@/src/types/tami';

type DockTabId = 'chat' | 'calls' | 'location' | 'settings';

interface DockTabConfig {
  id: DockTabId;
  label: string;
  badge?: number;
  renderIcon: (active: boolean) => React.ReactNode;
}

interface TabSlotMetric {
  id: DockTabId;
  left: number;
  width: number;
  center: number;
}

function DockSvgIcon({
  children,
  active,
  isDark,
}: {
  children: React.ReactNode;
  active: boolean;
  isDark: boolean;
}) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke={active ? (isDark ? '#FFFFFF' : '#15803D') : 'currentColor'}
      strokeWidth={active ? 2.15 : 1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="dock-item-icon shrink-0"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function LiquidGlassDock() {
  const {
    route,
    navigate,
    unreadChatsCount,
    isChatThreadOpen,
    isChatSidebarCollapsed,
  } = useAppState();
  const { dict } = useLanguage();
  const { theme } = useTheme();
  const isDark = theme === 'dark' || theme === 'night' || route === 'chat';

  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const dockIconGradientId = `tami-dock-grad-${safeId}`;

  const dockRef = useRef<HTMLElement | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const shellSurfaceRef = useRef<DockWebGLSurfaceHandle | null>(null);
  const pillSurfaceRef = useRef<DockWebGLSurfaceHandle | null>(null);

  const itemRefs = useRef<Record<DockTabId, HTMLButtonElement | null>>({
    chat: null,
    calls: null,
    location: null,
    settings: null,
  });

  const [pillWidth, setPillWidth] = useState(74);
  const [isDragging, setIsDragging] = useState(false);
  const [isHeld, setIsHeld] = useState(false);
  const [isLensActive, setIsLensActive] = useState(false);
  const [dragHoverTab, setDragHoverTab] = useState<DockTabId | null>(null);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const [dockWebGLReady, setDockWebGLReady] = useState(true);
  const [pillWebGLReady, setPillWebGLReady] = useState(true);

  const pointerStateRef = useRef<PointerUniformState>({
    active: false,
    localX: 0,
    localY: 0,
  });

  const syncDockPointer = useCallback((next: PointerUniformState) => {
    pointerStateRef.current = next;
    shellSurfaceRef.current?.syncPointer(next);
    pillSurfaceRef.current?.syncPointer(next);
  }, []);

  const lensTimerRef = useRef<number | null>(null);
  const hasPositionedRef = useRef(false);
  const routeRef = useRef<RouteId>(route);
  const navigateRef = useRef(navigate);
  routeRef.current = route;
  navigateRef.current = navigate;

  const dragRef = useRef({
    active: false,
    pointerId: -1,
    startX: 0,
    startLeft: 4,
    downTabId: null as DockTabId | null,
    moved: false,
    minLeft: 4,
    maxLeft: 220,
    slots: [] as TabSlotMetric[],
  });

  const springRef = useRef({
    left: 4,
    targetLeft: 4,
    velLeft: 0,
    trailLeft: 4,
    velTrail: 0,
    scale: 1,
    targetScale: 1,
    velScale: 0,
    width: 74,
    lensBoost: 0,
    targetLens: 0,
    barExpand: 0,
    targetBarExpand: 0,
    velBarExpand: 0,
    sinkOffset: 0,
    velSink: 0,
    visible: false,
    rafId: null as number | null,
    lastTime: 0,
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const tabs: DockTabConfig[] = useMemo(
    () => [
      {
        id: 'chat',
        label: dict.nav.chat,
        badge: unreadChatsCount,
        renderIcon: (active) => (
          <DockSvgIcon active={active} isDark={isDark}>
            <path d="M4.5 11.5C4.5 7.63 7.86 4.5 12 4.5C16.14 4.5 19.5 7.63 19.5 11.5C19.5 15.37 16.14 18.5 12 18.5C10.72 18.5 9.51 18.2 8.46 17.68L4.75 19L5.65 15.48C4.92 14.32 4.5 12.96 4.5 11.5Z" />
          </DockSvgIcon>
        ),
      },
      {
        id: 'calls',
        label: dict.nav.calls,
        renderIcon: () => (
          <SolidPhoneSvgIcon size={18} className="dock-item-icon" />
        ),
      },
      {
        id: 'location',
        label: dict.nav.location,
        renderIcon: (active) => (
          <DockSvgIcon active={active} isDark={isDark}>
            <path d="M12 21s-6.5-5.65-6.5-11a6.5 6.5 0 1113 0c0 5.35-6.5 11-6.5 11z" />
            <circle cx="12" cy="10" r="2.3" />
          </DockSvgIcon>
        ),
      },
      {
        id: 'settings',
        label: dict.nav.settings,
        renderIcon: (active) => (
          <DockSvgIcon active={active} isDark={isDark}>
            <circle cx="12" cy="12" r="3.1" />
            <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-2 2 2 2 0 01-2-2v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83 0 2 2 0 010-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 01-2-2 2 2 0 012-2h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 010-2.83 2 2 0 012.83 0l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 012-2 2 2 0 012 2v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 0 2 2 0 010 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 012 2 2 2 0 01-2 2h-.09a1.65 1.65 0 00-1.51 1z" />
          </DockSvgIcon>
        ),
      },
    ],
    [dict.nav.chat, dict.nav.calls, dict.nav.location, dict.nav.settings, unreadChatsCount, isDark]
  );

  const isDockRoute = (value: RouteId): value is DockTabId =>
    value === 'chat' || value === 'calls' || value === 'location' || value === 'settings';

  const activeDockTab: DockTabId | null = dragHoverTab ?? (isDockRoute(route) ? route : null);

  const measureSlots = useCallback((): TabSlotMetric[] => {
    const dockEl = dockRef.current;
    if (!dockEl) return [];
    const dockRect = dockEl.getBoundingClientRect();
    const borderLeft = dockEl.clientLeft || 0;
    return tabs.map((tab) => {
      const btn = itemRefs.current[tab.id];
      if (!btn) return { id: tab.id, left: 4, width: 74, center: 41 };
      const btnRect = btn.getBoundingClientRect();
      const left = btnRect.left - dockRect.left - borderLeft;
      return {
        id: tab.id,
        left,
        width: btnRect.width,
        center: left + btnRect.width * 0.5,
      };
    });
  }, [tabs]);

  const applyPillVisual = useCallback(() => {
    const s = springRef.current;
    const dockEl = dockRef.current;
    const pillEl = pillRef.current;

    const delta = s.left - s.trailLeft;
    const absDelta = Math.abs(delta);
    const velNorm = Math.max(-1, Math.min(1, s.velLeft / 820 + delta / 88));
    const absVel = Math.abs(velNorm);

    const stretchFactor = Math.min(0.18, absDelta / 120 + absVel * 0.11);
    const sx = s.scale * (1 + stretchFactor + s.sinkOffset * 0.02);
    const sy = s.scale * (1 - stretchFactor * 0.14 + s.sinkOffset * 0.025);

    const dispersionAngle = 115 + velNorm * 52 + s.left * 0.35;

    if (dockEl) {
      const dockScaleX = 1 + s.barExpand * 0.024;
      const dockScaleY = 1 + s.barExpand * 0.042;
      dockEl.style.transform = `scale(${dockScaleX.toFixed(4)}, ${dockScaleY.toFixed(4)})`;
    }

    if (pillEl) {
      pillEl.style.opacity = s.visible ? '1' : '0';
      pillEl.style.width = `${s.width.toFixed(1)}px`;
      pillEl.style.transform = `translate3d(${s.left.toFixed(2)}px, 0, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
      pillEl.style.setProperty('--dock-lens-pulse', s.lensBoost.toFixed(3));
      pillEl.style.setProperty('--dock-lens-angle', `${dispersionAngle.toFixed(1)}deg`);
      pillEl.style.setProperty('--dock-lens-vel', absVel.toFixed(3));
    }

    pillSurfaceRef.current?.syncRender(s.lensBoost, velNorm);
  }, []);

  const triggerLensPulse = useCallback((durationMs = 420) => {
    setIsLensActive(true);
    if (lensTimerRef.current !== null) {
      window.clearTimeout(lensTimerRef.current);
    }
    lensTimerRef.current = window.setTimeout(() => {
      if (!dragRef.current.active) {
        setIsLensActive(false);
      }
      lensTimerRef.current = null;
    }, durationMs);
  }, []);

  const stopSpringLoop = useCallback(() => {
    if (springRef.current.rafId !== null) {
      window.cancelAnimationFrame(springRef.current.rafId);
      springRef.current.rafId = null;
      springRef.current.lastTime = 0;
    }
  }, []);

  const runSpringLoop = useCallback(() => {
    if (springRef.current.rafId !== null) return;
    const updateSpring = (now: number) => {
      const s = springRef.current;
      if (!s.lastTime) s.lastTime = now;
      const dt = Math.min(0.032, Math.max(0.004, (now - s.lastTime) / 1000));
      s.lastTime = now;

      if (prefersReducedMotion) {
        s.left = s.targetLeft;
        s.trailLeft = s.targetLeft;
        s.scale = s.targetScale;
        s.lensBoost = s.targetLens;
        s.barExpand = s.targetBarExpand;
        s.sinkOffset = 0;
        s.velLeft = 0;
        s.velTrail = 0;
        s.velScale = 0;
        s.velBarExpand = 0;
        s.velSink = 0;
        applyPillVisual();
        s.rafId = null;
        s.lastTime = 0;
        return;
      }

      const stiffness = dragRef.current.active ? 540 : 350;
      const damping = dragRef.current.active ? 32 : 21;
      const forceLeft = (s.targetLeft - s.left) * stiffness - s.velLeft * damping;
      s.velLeft += forceLeft * dt;
      s.left += s.velLeft * dt;

      const trailStiffness = dragRef.current.active ? 180 : 150;
      const trailDamping = dragRef.current.active ? 18 : 16;
      const forceTrail = (s.left - s.trailLeft) * trailStiffness - s.velTrail * trailDamping;
      s.velTrail += forceTrail * dt;
      s.trailLeft += s.velTrail * dt;

      const scaleStiffness = dragRef.current.active ? 420 : 310;
      const scaleDamping = dragRef.current.active ? 26 : 19;
      const forceScale = (s.targetScale - s.scale) * scaleStiffness - s.velScale * scaleDamping;
      s.velScale += forceScale * dt;
      s.scale += s.velScale * dt;

      const barForce = (s.targetBarExpand - s.barExpand) * 260 - s.velBarExpand * 22;
      s.velBarExpand += barForce * dt;
      s.barExpand = Math.max(0, Math.min(1.1, s.barExpand + s.velBarExpand * dt));

      const sinkForce = (0 - s.sinkOffset) * 220 - s.velSink * 20;
      s.velSink += sinkForce * dt;
      s.sinkOffset += s.velSink * dt;

      const lensRate = s.targetLens > s.lensBoost ? 14.0 : 6.8;
      s.lensBoost += (s.targetLens - s.lensBoost) * Math.min(1, dt * lensRate);
      if (Math.abs(s.targetLens - s.lensBoost) < 0.005 && s.targetLens === 0) {
        s.lensBoost = 0;
      }

      applyPillVisual();

      const leftDone = Math.abs(s.targetLeft - s.left) < 0.12 && Math.abs(s.velLeft) < 0.6;
      const trailDone = Math.abs(s.left - s.trailLeft) < 0.25 && Math.abs(s.velTrail) < 0.8;
      const scaleDone = Math.abs(s.targetScale - s.scale) < 0.0015 && Math.abs(s.velScale) < 0.03;
      const lensDone = Math.abs(s.targetLens - s.lensBoost) < 0.005;
      const expandDone = Math.abs(s.targetBarExpand - s.barExpand) < 0.005 && Math.abs(s.velBarExpand) < 0.02;
      const sinkDone = Math.abs(s.sinkOffset) < 0.01 && Math.abs(s.velSink) < 0.05;

      if (!dragRef.current.active && leftDone && trailDone && scaleDone && lensDone && expandDone && sinkDone) {
        s.left = s.targetLeft;
        s.trailLeft = s.targetLeft;
        s.scale = s.targetScale;
        s.lensBoost = s.targetLens;
        s.barExpand = s.targetBarExpand;
        s.sinkOffset = 0;
        s.velLeft = 0;
        s.velTrail = 0;
        s.velScale = 0;
        s.velBarExpand = 0;
        s.velSink = 0;
        applyPillVisual();
        s.rafId = null;
        s.lastTime = 0;
      } else {
        s.rafId = window.requestAnimationFrame(updateSpring);
      }
    };
    springRef.current.rafId = window.requestAnimationFrame(updateSpring);
  }, [applyPillVisual, prefersReducedMotion]);

  const updateTargetForTab = useCallback(
    (tabId: DockTabId | null, immediate = false, withMotionPulse = false) => {
      const s = springRef.current;
      const slots = measureSlots();
      if (slots.length === 0) return;

      if (!tabId) {
        s.visible = false;
        applyPillVisual();
        return;
      }

      const slot = slots.find((item) => item.id === tabId);
      if (!slot) {
        s.visible = false;
        applyPillVisual();
        return;
      }

      const distanceMoved = Math.abs(slot.left - s.left);
      s.visible = true;
      s.width = slot.width;
      setPillWidth(slot.width);
      s.targetLeft = slot.left;
      s.targetScale = 1.0;
      s.targetLens = 0;

      if (immediate || prefersReducedMotion) {
        s.left = slot.left;
        s.trailLeft = slot.left;
        s.scale = 1;
        s.lensBoost = 0;
        s.velLeft = 0;
        s.velTrail = 0;
        s.velScale = 0;
        applyPillVisual();
      } else {
        if (withMotionPulse && distanceMoved > 8) {
          s.scale = Math.max(s.scale, 1.06);
          s.lensBoost = Math.max(s.lensBoost, 0.72);
          triggerLensPulse(380);
        }
        runSpringLoop();
      }
    },
    [applyPillVisual, measureSlots, prefersReducedMotion, runSpringLoop, triggerLensPulse]
  );

  useLayoutEffect(() => {
    if (!dragRef.current.active) {
      updateTargetForTab(activeDockTab, !hasPositionedRef.current, hasPositionedRef.current);
      hasPositionedRef.current = true;
    }
  }, [activeDockTab, updateTargetForTab]);

  useEffect(() => {
    const dockEl = dockRef.current;
    if (!dockEl) return;

    const syncSlotMetrics = () => {
      if (!dragRef.current.active && activeDockTab) {
        updateTargetForTab(activeDockTab, true);
      }
    };

    const ro = new ResizeObserver(syncSlotMetrics);
    ro.observe(dockEl);
    window.addEventListener('resize', syncSlotMetrics, { passive: true });
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncSlotMetrics);
    };
  }, [activeDockTab, updateTargetForTab]);

  useEffect(() => {
    if (!isChatSidebarCollapsed && !dragRef.current.active && activeDockTab) {
      const raf = window.requestAnimationFrame(() => {
        updateTargetForTab(activeDockTab, true);
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [isChatSidebarCollapsed, activeDockTab, updateTargetForTab]);

  useEffect(() => {
    return () => {
      stopSpringLoop();
      if (lensTimerRef.current !== null) {
        window.clearTimeout(lensTimerRef.current);
      }
    };
  }, [stopSpringLoop]);

  const findNearestTabAtLeft = (slots: TabSlotMetric[], leftPos: number, currentWidth: number): TabSlotMetric | null => {
    if (slots.length === 0) return null;
    const dropletCenter = leftPos + currentWidth * 0.5;
    let nearest = slots[0];
    let minDist = Infinity;
    for (const slot of slots) {
      const dist = Math.abs(slot.center - dropletCenter);
      if (dist < minDist) {
        minDist = dist;
        nearest = slot;
      }
    }
    return nearest;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const dockEl = dockRef.current;
    if (!dockEl) return;

    const dockRect = dockEl.getBoundingClientRect();
    const localX = e.clientX - dockRect.left;
    const localY = e.clientY - dockRect.top;

    const slots = measureSlots();
    if (slots.length === 0) return;

    const firstSlot = slots[0];
    const lastSlot = slots[slots.length - 1];
    const minLeft = firstSlot.left;
    const maxLeft = lastSlot.left;

    const targetEl = e.target as HTMLElement | null;
    const tabBtn = targetEl?.closest?.('[data-dock-tab]') as HTMLElement | null;
    const downTabId = (tabBtn?.getAttribute('data-dock-tab') as DockTabId | null) ?? null;

    const s = springRef.current;
    let initialStartLeft = s.left;
    if (downTabId) {
      const pressedSlot = slots.find((sl) => sl.id === downTabId);
      if (pressedSlot) {
        initialStartLeft = pressedSlot.left;
        s.targetLeft = pressedSlot.left;
        setDragHoverTab(pressedSlot.id);
      }
    }

    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startLeft: initialStartLeft,
      downTabId,
      moved: false,
      minLeft,
      maxLeft,
      slots,
    };

    if (lensTimerRef.current !== null) {
      window.clearTimeout(lensTimerRef.current);
      lensTimerRef.current = null;
    }

    setIsHeld(true);
    setIsDragging(false);
    setIsLensActive(true);

    s.visible = true;
    s.targetScale = prefersReducedMotion ? 1.0 : 1.09;
    s.targetLens = 1.0;
    s.targetBarExpand = prefersReducedMotion ? 0 : 1.0;
    s.velSink = prefersReducedMotion ? 0 : -1.2;

    syncDockPointer({
      active: true,
      localX,
      localY,
    });

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore environments without pointer capture support
    }

    runSpringLoop();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const dockEl = dockRef.current;
    if (!dockEl) return;

    const dockRect = dockEl.getBoundingClientRect();
    const localX = e.clientX - dockRect.left;
    const localY = e.clientY - dockRect.top;

    syncDockPointer({
      active: true,
      localX,
      localY,
    });

    const d = dragRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;

    const dx = e.clientX - d.startX;
    if (Math.abs(dx) > 5) {
      if (!d.moved) {
        d.moved = true;
        setIsDragging(true);
      }
    }

    if (d.moved) {
      const rawLeft = d.startLeft + dx;
      let targetLeft = rawLeft;
      if (rawLeft < d.minLeft) {
        targetLeft = d.minLeft + 10 * Math.tanh((rawLeft - d.minLeft) / 18);
      } else if (rawLeft > d.maxLeft) {
        targetLeft = d.maxLeft + 10 * Math.tanh((rawLeft - d.maxLeft) / 18);
      }

      const s = springRef.current;
      s.targetLeft = targetLeft;
      s.targetScale = prefersReducedMotion ? 1.0 : 1.11;
      s.targetLens = 1.0;
      s.targetBarExpand = prefersReducedMotion ? 0 : 1.0;

      const nearest = findNearestTabAtLeft(d.slots, s.left, s.width);
      if (nearest) {
        setDragHoverTab(nearest.id);
      }

      runSpringLoop();
    }
  };

  const finishInteraction = (e: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
    const d = dragRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;

    const wasMoved = d.moved;
    const downTabId = d.downTabId;
    const slots = d.slots;

    d.active = false;
    d.pointerId = -1;
    setIsHeld(false);
    setIsDragging(false);
    setDragHoverTab(null);
    syncDockPointer({ ...pointerStateRef.current, active: false });

    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    }

    const s = springRef.current;
    s.targetBarExpand = 0;
    s.velSink = prefersReducedMotion ? 0 : -1.5;

    if (cancelled) {
      s.targetScale = 1.0;
      s.targetLens = 0;
      setIsLensActive(false);
      updateTargetForTab(isDockRoute(routeRef.current) ? routeRef.current : 'chat');
      return;
    }

    let chosenTab: DockTabId | null = null;
    if (!wasMoved && downTabId) {
      chosenTab = downTabId;
    } else {
      const nearest = findNearestTabAtLeft(slots, s.left, s.width);
      chosenTab = nearest?.id ?? (isDockRoute(routeRef.current) ? routeRef.current : 'chat');
    }

    if (chosenTab) {
      const slot = slots.find((sl) => sl.id === chosenTab);
      if (slot) {
        s.width = slot.width;
        setPillWidth(slot.width);
        s.targetLeft = slot.left;
      }
      s.targetScale = 1.0;
      s.targetLens = 0;
      triggerLensPulse(220);
      runSpringLoop();

      if (chosenTab !== routeRef.current) {
        navigateRef.current(chosenTab);
      }
    } else {
      s.targetScale = 1.0;
      s.targetLens = 0;
      setIsLensActive(false);
      runSpringLoop();
    }
  };

  const handleKeyNavigate = (tabId: DockTabId) => {
    if (dragRef.current.active) return;
    if (tabId !== route) {
      navigate(tabId);
    }
  };

  const lensActiveClass = isHeld || isDragging || isLensActive;
  const hideOnMobileThread = route === 'chat' && isChatThreadOpen;
  const hideOnSidebarCollapsed = route === 'chat' && isChatSidebarCollapsed;

  return (
    <div
      aria-hidden={hideOnMobileThread || hideOnSidebarCollapsed || undefined}
      className={`tami-bottom-bar-wrap ${route === 'chat' ? 'is-chat-desktop' : ''} ${
        hideOnMobileThread ? 'is-hidden-in-thread' : ''
      } ${hideOnSidebarCollapsed ? 'is-hidden-sidebar-collapsed' : ''}`}
    >
      <svg className="sr-only" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id={dockIconGradientId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#22C55E" />
            <stop offset="50%" stopColor="#16A34A" />
            <stop offset="100%" stopColor="#EF4444" />
          </linearGradient>
        </defs>
      </svg>

      <div className="tami-bottom-bar-inner">
        <nav
          id="bottomDockContainer"
          ref={dockRef}
          aria-label="Primary Bottom Dock"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerLeave={() => {
            if (!dragRef.current.active) {
              syncDockPointer({ ...pointerStateRef.current, active: false });
            }
          }}
          onPointerUp={(e) => finishInteraction(e, false)}
          onPointerCancel={(e) => finishInteraction(e, true)}
          className={`liquid-dock-shell ${isDark ? 'is-tone-dark' : ''} ${
            dockWebGLReady ? 'dock-webgl-active' : 'dock-webgl-fallback'
          } ${isHeld ? 'dock-held' : ''} ${isDragging ? 'dock-dragging' : ''}`}
        >
          {/* Base Dock Shell WebGL Optical Glass */}
          <div className="dock-webgl-clip" aria-hidden="true">
            <DockWebGLSurface
              ref={shellSurfaceRef}
              isDark={isDark}
              variant="shell"
              triggerKey={route}
              onWebGLReadyChange={setDockWebGLReady}
            />
          </div>
          {/* Secondary frosted micro-caustic refraction coat (pure GPU CSS) */}
          <div className="dock-glass-frost-layer" aria-hidden="true" />

          {/* Layer B: Integrated Optical Liquid Glass Capsule */}
          <div
            id="dockSlidingPill"
            ref={pillRef}
            aria-hidden="true"
            className={`tami-sliding-pill ${
              pillWebGLReady ? 'pill-webgl-active' : 'pill-webgl-fallback'
            } ${lensActiveClass ? 'dock-lens-active' : ''} ${isHeld ? 'dock-pill-held' : ''}`}
            style={{
              width: `${pillWidth}px`,
            }}
          >
            <div className="dock-pill-webgl-clip" aria-hidden="true">
              <DockWebGLSurface
                ref={pillSurfaceRef}
                isDark={isDark}
                variant="pill"
                triggerKey={route}
                onWebGLReadyChange={setPillWebGLReady}
              />
            </div>
            <div className="dock-glass-edge-sheen" aria-hidden="true" />
          </div>

          {/* Layer C: Crisp Foreground Tab Items */}
          <div className="dock-tabs-row">
            {tabs.map((tab) => {
              const isActive = activeDockTab === tab.id;
              const isMagnified = isActive && lensActiveClass;

              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    itemRefs.current[tab.id] = el;
                  }}
                  type="button"
                  data-dock-tab={tab.id}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleKeyNavigate(tab.id);
                    }
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  aria-label={tab.label}
                  className={`dock-item ${isActive ? 'is-active' : ''} ${
                    isMagnified ? 'is-magnified' : ''
                  }`}
                >
                  <span className="relative flex items-center justify-center">
                    {tab.renderIcon(isActive)}
                    {typeof tab.badge === 'number' && tab.badge > 0 && (
                      <span className="dock-unread-badge">
                        {tab.badge > 99 ? '99+' : tab.badge}
                      </span>
                    )}
                  </span>

                  <span className="dock-item-label">
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}
