import React from 'react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  scope?: 'app' | 'route';
  resetKey?: string | number;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  showDetail: boolean;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      showDetail: false,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error?.message || 'Lỗi hiển thị không xác định',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[Tami ErrorBoundary:${this.props.scope || 'route'}]`, error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && this.props.resetKey !== prevProps.resetKey) {
      this.setState({ hasError: false, errorMessage: '', showDetail: false });
    }
  }

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: '', showDetail: false });
  };

  private handleGoHome = () => {
    if (typeof window !== 'undefined') {
      window.location.hash = '#/chat';
    }
    this.setState({ hasError: false, errorMessage: '', showDetail: false });
  };

  private handleClearCacheAndReload = async () => {
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((reg) => reg.unregister()));
      }
      if (typeof window !== 'undefined' && 'caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((key) => window.caches.delete(key)));
      }
    } catch {
      // Non-fatal
    }
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isAppScope = this.props.scope === 'app';

    return (
      <div
        role="alert"
        style={{
          minHeight: isAppScope ? '100dvh' : '50vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px 16px',
          background: isAppScope ? 'var(--tami-canvas, #14161D)' : 'transparent',
          color: 'var(--tami-text-primary, #f4f6fb)',
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: '460px',
            borderRadius: '24px',
            padding: '24px',
            background: 'var(--tami-glass-strong, rgba(28, 31, 43, 0.88))',
            border: '1px solid var(--tami-glass-border, rgba(255, 255, 255, 0.12))',
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.32)',
            backdropFilter: 'blur(20px)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '12px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '14px',
                background: 'linear-gradient(135deg, #8b5cf6 0%, #f97316 55%, #ef4444 100%)',
                color: '#ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 800,
                fontSize: '18px',
                flexShrink: 0,
              }}
            >
              !
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 700, lineHeight: 1.3 }}>
                {isAppScope
                  ? 'Tami Chat™ gặp sự cố tạm thời'
                  : 'Không thể hiển thị mục này'}
              </h2>
              <p
                style={{
                  margin: '4px 0 0',
                  fontSize: '13px',
                  color: 'var(--tami-text-secondary, #b6bdcc)',
                }}
              >
                Giao diện đã được bảo vệ để tránh màn hình đen. Bạn có thể thử lại hoặc làm mới bộ nhớ đệm.
              </p>
            </div>
          </div>

          {this.state.errorMessage && (
            <div style={{ marginTop: '12px' }}>
              <button
                type="button"
                onClick={() => this.setState((prev) => ({ showDetail: !prev.showDetail }))}
                style={{
                  background: 'transparent',
                  border: 'none',
                  padding: 0,
                  color: 'var(--tami-accent-text, #ffb300)',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {this.state.showDetail ? 'Ẩn chi tiết lỗi' : 'Xem chi tiết lỗi'}
              </button>
              {this.state.showDetail && (
                <p
                  style={{
                    marginTop: '8px',
                    padding: '10px 12px',
                    borderRadius: '12px',
                    background: 'rgba(0, 0, 0, 0.25)',
                    fontSize: '12px',
                    color: 'var(--tami-text-muted, #9aa3b2)',
                    wordBreak: 'break-word',
                  }}
                >
                  {this.state.errorMessage}
                </p>
              )}
            </div>
          )}

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '8px',
              marginTop: '18px',
            }}
          >
            <button
              type="button"
              onClick={this.handleRetry}
              style={{
                minHeight: '38px',
                padding: '0 16px',
                borderRadius: '12px',
                border: 'none',
                background: 'linear-gradient(135deg, #8b5cf6 0%, #f97316 55%, #ef4444 100%)',
                color: '#ffffff',
                fontSize: '13px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Thử lại
            </button>

            {!isAppScope && (
              <button
                type="button"
                onClick={this.handleGoHome}
                style={{
                  minHeight: '38px',
                  padding: '0 14px',
                  borderRadius: '12px',
                  border: '1px solid var(--tami-glass-border, rgba(255, 255, 255, 0.16))',
                  background: 'var(--tami-glass-subtle, rgba(255, 255, 255, 0.08))',
                  color: 'var(--tami-text-primary, #f4f6fb)',
                  fontSize: '13px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Về Tin nhắn
              </button>
            )}

            <button
              type="button"
              onClick={() => void this.handleClearCacheAndReload()}
              style={{
                minHeight: '38px',
                padding: '0 14px',
                borderRadius: '12px',
                border: '1px solid var(--tami-glass-border, rgba(255, 255, 255, 0.16))',
                background: 'var(--tami-glass-subtle, rgba(255, 255, 255, 0.08))',
                color: 'var(--tami-text-primary, #f4f6fb)',
                fontSize: '13px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Xóa cache &amp; tải lại
            </button>
          </div>
        </div>
      </div>
    );
  }
}
