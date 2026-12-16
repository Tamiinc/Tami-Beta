import { useEffect, useState } from 'react';

export interface PlatformInfo {
  isDesktop: boolean;
  isWindowsDesktop: boolean;
  isWindowsLaptop: boolean;
  isMobileDevice: boolean;
  platformLabel: string;
}

export function detectPlatform(): PlatformInfo {
  if (typeof window === 'undefined') {
    return {
      isDesktop: true,
      isWindowsDesktop: true,
      isWindowsLaptop: false,
      isMobileDevice: false,
      platformLabel: 'Tami PC (Windows)',
    };
  }

  const ua = navigator.userAgent || '';
  const isTouchDevice =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet/i.test(ua) ||
    (navigator.maxTouchPoints && navigator.maxTouchPoints > 1 && !/Macintosh|Windows/i.test(ua));
  const isWindows = /Windows NT|Win32|Win64/i.test(ua);
  const isMac = /Macintosh|Mac OS X/i.test(ua);
  const isLinuxDesktop = /Linux/i.test(ua) && !/Android/i.test(ua);

  const isLargeScreen = typeof window !== 'undefined' ? window.innerWidth >= 1024 : true;
  const isMobileDevice = isTouchDevice || !isLargeScreen;

  // Desktop & Laptop: strictly true PC / Laptop / Mac / Linux desktop without touch phone UA
  const isDesktop = !isMobileDevice && (isWindows || isMac || isLinuxDesktop || (isLargeScreen && !isTouchDevice));

  const platformLabel = isWindows
    ? 'Tami PC (Windows)'
    : isDesktop
    ? 'Tami PC (Desktop)'
    : 'Tami Mobile';

  return {
    isDesktop,
    isWindowsDesktop: isWindows && isDesktop,
    isWindowsLaptop: isWindows && isDesktop,
    isMobileDevice,
    platformLabel,
  };
}

/**
 * React hook that dynamically detects whether current client is running Tami PC on desktop or laptop.
 * Updates on window resize across breakpoints (e.g. 1024px desktop threshold).
 */
export function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() => detectPlatform().isDesktop);

  useEffect(() => {
    const handleResize = () => {
      setIsDesktop(detectPlatform().isDesktop);
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  return isDesktop;
}
