import { auth } from './config';
import { getTwoFactorAuthHeaders } from './twoFactorService';
import type { AccountLifecycleState } from '@/src/types/tami';

export type AccountOtpPurpose = 'deactivate' | 'delete_permanent' | 'reactivate' | 'recover_delete';

export interface AccountApiError extends Error {
  code?: string;
  status?: number;
  retryAfterSeconds?: number;
}

export interface SendAccountOtpResponse {
  ok: true;
  purpose: AccountOtpPurpose;
  maskedEmail: string;
  expiresInSeconds: number;
  cooldownSeconds: number;
}

export interface AccountActionResponse {
  ok: true;
  account_id: string;
  account_status: AccountLifecycleState['account_status'];
  deactivated_at?: string | null;
  deletion_requested_at?: string | null;
  deletion_scheduled_at?: string | null;
  recovery_deadline?: string | null;
  loggedOutAllDevices?: boolean;
  tokensRevoked?: boolean;
  updated_at?: string | null;
}

async function getFreshBearerToken(forceRefresh = true): Promise<string> {
  if (typeof auth.authStateReady === 'function') {
    await auth.authStateReady();
  }
  const user = auth.currentUser;
  if (!user) {
    const err: AccountApiError = new Error('Bạn cần đăng nhập để thực hiện thao tác này.');
    err.code = 'MISSING_AUTH_TOKEN';
    err.status = 401;
    throw err;
  }
  return user.getIdToken(forceRefresh);
}

async function requestAccountEndpoint<T>(
  path: string,
  options: { method: 'GET' | 'POST'; body?: Record<string, unknown>; forceRefreshToken?: boolean }
): Promise<T> {
  const token = await getFreshBearerToken(options.forceRefreshToken ?? true);
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15_000);

  try {
    const res = await fetch(path, {
      method: options.method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...getTwoFactorAuthHeaders(auth.currentUser?.uid),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok || data.ok === false) {
      const err: AccountApiError = new Error(
        typeof data.message === 'string' && data.message
          ? data.message
          : typeof data.error === 'string' && data.error
            ? data.error
            : `Yêu cầu thất bại (HTTP ${res.status}).`
      );
      err.code = typeof data.error === 'string' ? data.error : `HTTP_${res.status}`;
      err.status = res.status;
      if (typeof data.retryAfterSeconds === 'number') {
        err.retryAfterSeconds = data.retryAfterSeconds;
      }
      throw err;
    }

    return data as T;
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      const timeoutErr: AccountApiError = new Error(
        'Hết thời gian chờ phản hồi từ máy chủ. Vui lòng thử lại.'
      );
      timeoutErr.code = 'REQUEST_TIMEOUT';
      timeoutErr.status = 408;
      throw timeoutErr;
    }
    throw err;
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function fetchAccountLifecycleStatus(
  forceRefreshToken = false
): Promise<AccountLifecycleState> {
  return requestAccountEndpoint<AccountLifecycleState>('/api/account/status', {
    method: 'GET',
    forceRefreshToken,
  });
}

export async function sendAccountOtp(params: {
  purpose: AccountOtpPurpose;
  email?: string;
  confirmedWarning?: boolean;
}): Promise<SendAccountOtpResponse> {
  return requestAccountEndpoint<SendAccountOtpResponse>('/api/account/otp/send', {
    method: 'POST',
    body: {
      purpose: params.purpose,
      ...(params.email ? { email: params.email.trim() } : {}),
      ...(params.confirmedWarning === true ? { confirmedWarning: true } : {}),
    },
  });
}

export async function confirmDeactivateAccount(params: {
  otp: string;
}): Promise<AccountActionResponse> {
  return requestAccountEndpoint<AccountActionResponse>('/api/account/deactivate', {
    method: 'POST',
    body: {
      otp: params.otp.trim(),
    },
  });
}

export async function confirmPermanentDeleteAccount(params: {
  otp: string;
  confirmedWarning: boolean;
}): Promise<AccountActionResponse> {
  return requestAccountEndpoint<AccountActionResponse>('/api/account/delete', {
    method: 'POST',
    body: {
      otp: params.otp.trim(),
      confirmedWarning: params.confirmedWarning,
    },
  });
}

export async function reactivateAccount(params: {
  otp: string;
  email?: string;
}): Promise<AccountActionResponse> {
  return requestAccountEndpoint<AccountActionResponse>('/api/account/reactivate', {
    method: 'POST',
    body: {
      otp: params.otp.trim(),
      ...(params.email ? { email: params.email.trim() } : {}),
    },
  });
}

export async function recoverAccountDeletion(params: {
  otp: string;
  email?: string;
}): Promise<AccountActionResponse> {
  return requestAccountEndpoint<AccountActionResponse>('/api/account/recover', {
    method: 'POST',
    body: {
      otp: params.otp.trim(),
      ...(params.email ? { email: params.email.trim() } : {}),
    },
  });
}

export async function revokeAllAccountSessions(): Promise<AccountActionResponse> {
  return requestAccountEndpoint<AccountActionResponse>('/api/account/logout-all', {
    method: 'POST',
    body: { action: 'logout_all_devices' },
    forceRefreshToken: true,
  });
}
