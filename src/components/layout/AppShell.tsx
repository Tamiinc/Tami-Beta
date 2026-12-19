import React, { Suspense, lazy } from 'react';
import { LiquidGlassDock } from '@/src/components/navigation/LiquidGlassDock';
import { useAppState } from '@/src/context/AppStateContext';

const CallModal = lazy(() =>
  import('@/src/components/call/CallModal').then((m) => ({ default: m.CallModal }))
);

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    route,
    activeCall,
    endCall,
    isAuthenticated,
    isAuthLoading,
  } = useAppState();

  const isAuthView = isAuthLoading || !isAuthenticated || route === 'login' || route === 'register';

  if (isAuthView) {
    return (
      <div className="min-h-screen flex flex-col pt-[env(safe-area-inset-top,0px)]">
        <main className="flex-1 flex items-center justify-center px-4 py-6 sm:py-10">
          {children}
        </main>
      </div>
    );
  }

  const isChatRoute = route === 'chat';

  return (
    <div
      className={`${
        isChatRoute
          ? 'h-[100dvh] max-h-[100dvh] overflow-hidden overscroll-none'
          : 'min-h-screen'
      } flex flex-col pt-[env(safe-area-inset-top,0px)]`}
    >
      {/* Main Content Area with True Fullscreen Mode for Chat and Safe Bottom Padding for Other Tabs */}
      <main
        className={`flex-1 min-h-0 min-w-0 ${
          isChatRoute
            ? 'w-full p-0 overflow-hidden relative flex flex-col'
            : 'pb-36 sm:pb-40'
        }`}
      >
        {isChatRoute ? (
          <div className="w-full h-full flex-1 min-h-0 flex flex-col">{children}</div>
        ) : (
          <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-1.5 pb-6 sm:pt-3 sm:pb-8">
            {children}
          </div>
        )}
      </main>

      {/* Single Unified Liquid Glass Bottom Dock */}
      <LiquidGlassDock />

      {/* Real-time LiveKit Voice/Video Call Modal */}
      {activeCall && (
        <Suspense fallback={null}>
          <CallModal call={activeCall} onClose={endCall} />
        </Suspense>
      )}
    </div>
  );
}
