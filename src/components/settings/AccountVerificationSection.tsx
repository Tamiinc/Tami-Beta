import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertCircle,
  BadgeCheck,
  Ban,
  Building2,
  Camera,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileCheck2,
  History,
  ImageUp,
  KeyRound,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Upload,
  UserCheck,
} from 'lucide-react';
import { GlassCard } from '@/src/components/ui/GlassCard';
import { LiquidGlassCloseButton } from '@/src/components/ui/LiquidGlassCloseButton';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import { TAMI_ICON_STROKE, VerifiedGradientBadge } from '@/src/components/ui/TamiIcons';
import { useAppState } from '@/src/context/AppStateContext';
import { auth } from '@/src/lib/firebase/config';
import { getTwoFactorAuthHeaders } from '@/src/lib/firebase/twoFactorService';
import { formatFileSize, startResumablePathUpload } from '@/src/lib/firebase/storageService';
import {
  deleteCloudinaryMediaAsset,
  isSupportedCloudinaryImageFile,
  registerMediaAssetMetadata,
  uploadImageToCloudinary,
  validateStrictMediaFile,
} from '@/src/lib/firebase/mediaService';
import type {
  VerificationEvidenceFile,
  VerificationRequestRecord,
  VerificationStatus,
  VerificationType,
} from '@/src/types/tami';

interface IssuedVerificationState {
  activationId?: string;
  verification_id: string;
  account_id: string | null;
  verification_type: VerificationType;
  activationType?: VerificationType;
  status: string;
  activationStatus?: string;
  activationCode?: string;
  activation_code: string;
  activationCodeMasked?: string;
  qr_payload: string;
  qrDataUrl: string;
  qrSvg?: string;
  created_at: string;
  expires_at: string;
  createdAt?: string;
  expiresAt?: string;
  createdBy?: string;
  createdAtMs: number;
  expiresAtMs: number;
}

interface VerificationErrorDiagnostics {
  message: string;
  error?: string;
  httpStatus?: number;
  endpoint?: string;
  timestamp?: string;
  dbStatus?: string | null;
  dbMessage?: string | null;
  hint?: string | null;
  authState?: {
    uid?: string | null;
    email?: string | null;
    emailVerified?: boolean;
    isAdmin?: boolean;
    tokenMode?: string;
  };
}

interface VerificationApiGetPayload {
  isAdmin?: boolean;
  account_id?: string;
  status?: VerificationStatus;
  verificationStatus?: VerificationStatus;
  verificationType?: VerificationType | null;
  verifiedAtMs?: number | null;
  businessLegalName?: string | null;
  verificationRequestId?: string | null;
  requests?: VerificationRequestRecord[];
  adminQueue?: VerificationRequestRecord[];
}

function formatDateTime(value?: number | string | null): string {
  if (!value) return '—';
  const ms = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  return new Date(ms).toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function statusBadgeLabel(status?: string) {
  switch (status) {
    case 'verified':
    case 'approved':
      return {
        text: 'Đã xác minh',
        cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/35',
      };
    case 'pending_activation':
      return {
        text: 'Chờ kích hoạt',
        cls: 'bg-sky-500/15 text-sky-400 border-sky-500/35',
      };
    case 'pending_approval':
    case 'pending':
      return {
        text: 'Chờ phê duyệt',
        cls: 'bg-amber-500/15 text-amber-400 border-amber-500/35',
      };
    case 'revoked':
      return {
        text: 'Đã thu hồi',
        cls: 'bg-orange-500/15 text-orange-400 border-orange-500/35',
      };
    case 'expired':
      return {
        text: 'Hết hạn',
        cls: 'bg-zinc-500/15 text-zinc-400 border-zinc-500/35',
      };
    case 'rejected':
      return {
        text: 'Bị từ chối',
        cls: 'bg-red-500/15 text-red-400 border-red-500/35',
      };
    default:
      return {
        text: 'Chưa xác minh',
        cls: 'tami-glass-subtle text-[var(--tami-text-muted)] border-[var(--tami-glass-border)]',
      };
  }
}

function activationLifecycleBadge(activationStatus?: string) {
  switch (activationStatus) {
    case 'PENDING':
      return 'bg-sky-500/15 text-sky-400 border-sky-500/35';
    case 'ACTIVE':
      return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/35';
    case 'EXPIRED':
      return 'bg-zinc-500/15 text-zinc-400 border-zinc-500/35';
    case 'REVOKED':
      return 'bg-orange-500/15 text-orange-400 border-orange-500/35';
    case 'FAILED':
      return 'bg-red-500/15 text-red-400 border-red-500/35';
    default:
      return 'tami-glass-subtle text-[var(--tami-text-muted)] border-[var(--tami-glass-border)]';
  }
}

function parseServerDiagnostics(
  json: any,
  httpStatus: number,
  fallbackEndpoint: string,
  fallbackMessage: string
): VerificationErrorDiagnostics {
  if (json && typeof json === 'object') {
    return {
      message: String(json.message || json.error || fallbackMessage),
      error: json.error ? String(json.error) : undefined,
      httpStatus: Number(json.httpStatus || httpStatus),
      endpoint: json.endpoint ? String(json.endpoint) : fallbackEndpoint,
      timestamp: json.timestamp ? String(json.timestamp) : new Date().toISOString(),
      dbStatus: json.dbStatus ? String(json.dbStatus) : null,
      dbMessage: json.dbMessage ? String(json.dbMessage) : null,
      hint: json.hint ? String(json.hint) : null,
      authState: json.authState && typeof json.authState === 'object' ? json.authState : undefined,
    };
  }
  return {
    message: fallbackMessage,
    httpStatus,
    endpoint: fallbackEndpoint,
    timestamp: new Date().toISOString(),
  };
}

function extractVerificationFromScannedText(raw: string): {
  verificationId: string;
  activationCode: string;
  rawPayload: string;
} {
  const cleaned = (raw || '').trim();
  let verificationId = '';
  let activationCode = '';

  if (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    try {
      const parsed = JSON.parse(cleaned) as Record<string, unknown>;
      if (typeof parsed.verification_id === 'string') verificationId = parsed.verification_id.trim();
      else if (typeof parsed.vid === 'string') verificationId = parsed.vid.trim();
      if (typeof parsed.activation_code === 'string') activationCode = parsed.activation_code.trim();
      else if (typeof parsed.code === 'string') activationCode = parsed.code.trim();
    } catch {
      // ignore invalid JSON
    }
  }

  if (cleaned.startsWith('TAMI-ACTIVATE:')) {
    const parts = cleaned.split(':');
    if (parts.length >= 3) {
      verificationId = parts[1].trim();
      activationCode = parts[2].trim();
    }
  }

  const readParams = (qs: string) => {
    const p = new URLSearchParams(qs);
    const vid = p.get('vid') || p.get('verification_id');
    const code = p.get('code') || p.get('activation_code');
    if (!verificationId && vid) verificationId = vid.trim();
    if (!activationCode && code) activationCode = code.trim();
  };

  const hashIdx = cleaned.indexOf('#');
  if (hashIdx >= 0) {
    const hashStr = cleaned.slice(hashIdx + 1);
    const qIdx = hashStr.indexOf('?');
    if (qIdx >= 0) readParams(hashStr.slice(qIdx + 1));
  }
  const qIdx = cleaned.indexOf('?');
  if (qIdx >= 0) {
    const beforeHash = hashIdx > qIdx ? cleaned.slice(qIdx + 1, hashIdx) : cleaned.slice(qIdx + 1);
    readParams(beforeHash);
  }

  if (!activationCode) {
    activationCode = cleaned;
  }

  return {
    verificationId,
    activationCode: activationCode.toUpperCase(),
    rawPayload: cleaned,
  };
}

async function decodeQrFromImageFile(file: File): Promise<string | null> {
  const bitmap = await createImageBitmap(file);
  try {
    const maxDim = 1400;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // White backdrop improves contrast for transparent PNG/SVG QR files
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);

    const imageData = ctx.getImageData(0, 0, width, height);
    const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: 'attemptBoth',
    });
    if (decoded?.data) {
      return decoded.data;
    }

    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      try {
        const DetectorCtor = (window as any).BarcodeDetector;
        const detector = new DetectorCtor({ formats: ['qr_code'] });
        const found = await detector.detect(canvas);
        if (Array.isArray(found) && found[0]?.rawValue) {
          return String(found[0].rawValue);
        }
      } catch {
        // Fallback already attempted
      }
    }

    return null;
  } finally {
    bitmap.close();
  }
}

export function AccountVerificationSection() {
  const { currentUser, isAuthenticated, refreshCurrentUserProfile, pushToast, navigate } =
    useAppState();

  const [selectedType, setSelectedType] = useState<VerificationType>('personal');
  const [loadingState, setLoadingState] = useState(false);
  const [issuingCode, setIssuingCode] = useState(false);
  const [activatingCode, setActivatingCode] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  const [serverData, setServerData] = useState<VerificationApiGetPayload | null>(null);
  const [issuedVerification, setIssuedVerification] = useState<IssuedVerificationState | null>(null);
  const [verificationIdInput, setVerificationIdInput] = useState('');
  const [activationCodeInput, setActivationCodeInput] = useState('');
  const [scannedPayloadInput, setScannedPayloadInput] = useState('');
  const [adminTargetAccountInput, setAdminTargetAccountInput] = useState('');
  const [adminCustomCodeInput, setAdminCustomCodeInput] = useState('');
  const [adminTtlMinutes, setAdminTtlMinutes] = useState<number>(30);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [errorMsg, setErrorMsg] = useState('');
  const [errorDetails, setErrorDetails] = useState<VerificationErrorDiagnostics | null>(null);

  // Business verification form
  const [businessLegalName, setBusinessLegalName] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [evidenceFiles, setEvidenceFiles] = useState<VerificationEvidenceFile[]>([]);
  const [uploadingEvidence, setUploadingEvidence] = useState(false);
  const [evidenceProgress, setEvidenceProgress] = useState(0);
  const [adminNotes, setAdminNotes] = useState<Record<string, string>>({});

  // Camera & Image QR scanner
  const [scannerOpen, setScannerOpen] = useState(false);
  const [decodingImageQr, setDecodingImageQr] = useState(false);
  const sectionRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const evidenceInputRef = useRef<HTMLInputElement | null>(null);
  const qrImageInputRef = useRef<HTMLInputElement | null>(null);

  const getBearerHeaders = async (): Promise<Record<string, string>> => {
    await auth.authStateReady();
    const user = auth.currentUser;
    if (!user) throw new Error('Vui lòng đăng nhập tài khoản để thực hiện xác minh.');
    const token = await user.getIdToken();
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...getTwoFactorAuthHeaders(user.uid),
    };
  };

  const fetchVerificationState = useCallback(async () => {
    if (!isAuthenticated || !auth.currentUser) return;
    setLoadingState(true);
    setErrorMsg('');
    setErrorDetails(null);
    try {
      const headers = await getBearerHeaders();
      const res = await fetch('/api/verification/status', { method: 'GET', headers });
      const json = (await res.json().catch(() => null)) as
        | (VerificationApiGetPayload & { message?: string; error?: string })
        | null;
      if (!res.ok || !json) {
        const diag = parseServerDiagnostics(
          json,
          res.status,
          '/api/verification/status',
          `Không thể tải trạng thái xác minh (HTTP ${res.status}).`
        );
        setErrorDetails(diag);
        throw new Error(diag.message);
      }
      setServerData(json);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Lỗi kết nối máy chủ xác minh.');
    } finally {
      setLoadingState(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (isAuthenticated) {
      void fetchVerificationState();
    } else {
      setServerData(null);
      setIssuedVerification(null);
    }
  }, [isAuthenticated, fetchVerificationState]);

  // Auto-populate activation fields when scanned via QR deep link (#/settings?tamiVerify=1&vid=...&code=...)
  useEffect(() => {
    const syncFromHash = () => {
      if (typeof window === 'undefined') return;
      const hash = window.location.hash || '';
      const qIdx = hash.indexOf('?');
      if (qIdx < 0) return;
      const params = new URLSearchParams(hash.slice(qIdx + 1));
      const vid = params.get('vid') || params.get('verification_id');
      const code = params.get('code') || params.get('activation_code');
      if (vid) setVerificationIdInput(vid.trim());
      if (code) setActivationCodeInput(code.trim().toUpperCase());
      if (params.get('tamiVerify') === '1' && sectionRef.current) {
        window.setTimeout(() => {
          sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 250);
      }
    };
    syncFromHash();
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, []);

  useEffect(() => {
    if (!issuedVerification) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [issuedVerification]);

  const stopCameraScanner = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setScannerOpen(false);
  }, []);

  const applyScannedPayload = useCallback(
    (rawText: string) => {
      const parsed = extractVerificationFromScannedText(rawText);
      if (parsed.verificationId) {
        setVerificationIdInput(parsed.verificationId);
      }
      if (parsed.activationCode) {
        setActivationCodeInput(parsed.activationCode);
      }
      setScannedPayloadInput(parsed.rawPayload);
      setErrorMsg('');
      pushToast('Đã quét mã QR xác minh Tami và điền dữ liệu kích hoạt.', 'success');
    },
    [pushToast]
  );

  // Live camera QR scanner (uses BarcodeDetector if supported, plus universal jsQR frame scanning)
  useEffect(() => {
    if (!scannerOpen) return;
    let cancelled = false;
    let rafId = 0;

    async function startScan() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        const DetectorCtor = typeof window !== 'undefined' ? (window as any).BarcodeDetector : null;
        const detector = DetectorCtor ? new DetectorCtor({ formats: ['qr_code'] }) : null;

        const tick = async () => {
          if (cancelled || !videoRef.current) return;
          const video = videoRef.current;
          try {
            if (detector) {
              const found = await detector.detect(video);
              if (Array.isArray(found) && found.length > 0 && found[0]?.rawValue) {
                applyScannedPayload(String(found[0].rawValue));
                stopCameraScanner();
                return;
              }
            }
            if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
              const canvas = scanCanvasRef.current || document.createElement('canvas');
              scanCanvasRef.current = canvas;
              canvas.width = video.videoWidth;
              canvas.height = video.videoHeight;
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
                  inversionAttempts: 'dontInvert',
                });
                if (decoded?.data) {
                  applyScannedPayload(decoded.data);
                  stopCameraScanner();
                  return;
                }
              }
            }
          } catch {
            // Keep scanning next frame
          }
          rafId = window.setTimeout(() => void tick(), 260) as unknown as number;
        };
        void tick();
      } catch {
        pushToast(
          'Không thể mở camera quét QR. Hãy tải ảnh QR lên hoặc nhập mã kích hoạt trực tiếp.',
          'warning'
        );
        stopCameraScanner();
      }
    }

    void startScan();
    return () => {
      cancelled = true;
      if (rafId) window.clearTimeout(rafId);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [scannerOpen, applyScannedPayload, pushToast, stopCameraScanner]);

  const handleScanUploadedQrImage = async (file: File | null) => {
    if (!file) return;
    setDecodingImageQr(true);
    setErrorMsg('');
    try {
      const decoded = await decodeQrFromImageFile(file);
      if (!decoded) {
        throw new Error('Không đọc được mã QR từ ảnh đã chọn. Hãy chọn ảnh QR rõ nét hơn.');
      }
      applyScannedPayload(decoded);
    } catch (err: any) {
      const msg = err?.message || 'Không thể giải mã ảnh QR.';
      setErrorMsg(msg);
      pushToast(msg, 'error');
    } finally {
      setDecodingImageQr(false);
    }
  };

  const handleDownloadQrPng = () => {
    if (!issuedVerification?.qrDataUrl) return;
    const a = document.createElement('a');
    a.href = issuedVerification.qrDataUrl;
    a.download = `tami-verify-${issuedVerification.verification_id}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    pushToast('Đã tải xuống ảnh mã QR PNG.', 'success');
  };

  const handleDownloadQrSvg = () => {
    if (!issuedVerification?.qrSvg) return;
    const blob = new Blob([issuedVerification.qrSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tami-verify-${issuedVerification.verification_id}.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    pushToast('Đã tải xuống mã QR SVG.', 'success');
  };

  const handleUploadEvidence = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    await auth.authStateReady();
    const uid = auth.currentUser?.uid;
    if (!uid) {
      pushToast('Vui lòng đăng nhập để tải tài liệu chứng minh.', 'warning');
      return;
    }

    setUploadingEvidence(true);
    setEvidenceProgress(0);
    setErrorMsg('');

    try {
      const uploadedList: VerificationEvidenceFile[] = [];
      for (const file of Array.from(files).slice(0, 4)) {
        const check = validateStrictMediaFile(file, 'verification_doc');
        if (!check.ok) {
          pushToast(check.reason, 'error');
          continue;
        }
        if (isSupportedCloudinaryImageFile(file)) {
          const res = await uploadImageToCloudinary({
            file,
            fileName: file.name,
            targetType: 'verification_doc',
            onProgress: (pct) => setEvidenceProgress(pct),
          });
          uploadedList.push({
            name: file.name,
            mimeType: res.mimeType,
            size: res.bytes,
            storagePath: res.storagePath,
            url: res.secure_url,
            assetId: res.asset.id,
            publicId: res.public_id,
          });
        } else {
          const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
          const storagePath = `verification_docs/${uid}/${Date.now()}_${safeName}`;
          const mimeType = file.type || 'application/pdf';
          const handle = startResumablePathUpload({
            storagePath,
            file,
            contentType: mimeType,
            onProgress: (pct) => setEvidenceProgress(pct),
          });
          const url = await handle.promise;
          await registerMediaAssetMetadata({
            name: file.name,
            mimeType,
            size: file.size,
            storagePath,
            url,
            targetType: 'verification_doc',
          });
          uploadedList.push({
            name: file.name,
            mimeType,
            size: file.size,
            storagePath,
            url,
          });
        }
      }
      if (uploadedList.length > 0) {
        setEvidenceFiles((prev) => [...prev, ...uploadedList].slice(0, 6));
        pushToast(`Đã tải lên ${uploadedList.length} tài liệu chứng minh.`, 'success');
      }
    } catch (err: any) {
      const msg = err?.message || 'Tải tài liệu chứng minh thất bại.';
      setErrorMsg(msg);
      pushToast(msg, 'error');
    } finally {
      setUploadingEvidence(false);
    }
  };

  const handleCreateActivationCode = async () => {
    setIssuingCode(true);
    setErrorMsg('');
    setErrorDetails(null);
    const endpoint = '/api/verification/register';
    try {
      const headers = await getBearerHeaders();
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          verification_type: selectedType,
          activationType: selectedType,
          expires_in_minutes: adminTtlMinutes,
          ...(adminTargetAccountInput.trim()
            ? { account_id: adminTargetAccountInput.trim() }
            : {}),
          ...(adminCustomCodeInput.trim()
            ? { activationCode: adminCustomCodeInput.trim().toUpperCase() }
            : {}),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json || json.ok !== true || json.registered !== true) {
        const diag = parseServerDiagnostics(
          json,
          res.status,
          endpoint,
          `Không thể đăng ký mã kích hoạt trên máy chủ (HTTP ${res.status}).`
        );
        setErrorDetails(diag);
        throw new Error(diag.message);
      }
      const created = json as IssuedVerificationState;
      setIssuedVerification(created);
      setVerificationIdInput(created.verification_id || created.activationId || '');
      setActivationCodeInput(created.activation_code || created.activationCode || '');
      setScannedPayloadInput(created.qr_payload || '');
      setAdminCustomCodeInput('');
      pushToast(
        'Máy chủ đã xác nhận ghi mã kích hoạt vào cơ sở dữ liệu Tami và tạo mã QR.',
        'success'
      );
      await fetchVerificationState();
    } catch (err: any) {
      const msg = err?.message || 'Lỗi đăng ký mã kích hoạt xác minh.';
      setErrorMsg(msg);
      pushToast(msg, 'error');
    } finally {
      setIssuingCode(false);
    }
  };

  const handleActivateCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activationCodeInput.trim() && !scannedPayloadInput.trim()) {
      setErrorMsg('Vui lòng quét QR hoặc nhập mã kích hoạt TAMI-... trước khi gửi.');
      setErrorDetails(null);
      return;
    }
    if (selectedType === 'business') {
      if (!businessLegalName.trim() || !registrationNumber.trim()) {
        setErrorMsg(
          'Hồ sơ Doanh nghiệp bắt buộc nhập tên pháp nhân và mã số đăng ký / mã số thuế.'
        );
        setErrorDetails(null);
        return;
      }
    }

    setActivatingCode(true);
    setErrorMsg('');
    setErrorDetails(null);
    const endpoint = '/api/verification/activate';
    try {
      const headers = await getBearerHeaders();
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...(verificationIdInput.trim() ? { verification_id: verificationIdInput.trim() } : {}),
          activation_code: activationCodeInput.trim(),
          ...(scannedPayloadInput.trim() ? { qr_payload: scannedPayloadInput.trim() } : {}),
          ...(selectedType === 'business'
            ? {
                businessLegalName: businessLegalName.trim(),
                registrationNumber: registrationNumber.trim(),
                evidenceFiles,
              }
            : {}),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json || json.ok !== true) {
        const diag = parseServerDiagnostics(
          json,
          res.status,
          endpoint,
          `Không thể kích hoạt mã xác minh (HTTP ${res.status}).`
        );
        setErrorDetails(diag);
        throw new Error(diag.message);
      }

      pushToast(
        json.message ||
          'Mã kích hoạt hợp lệ. Yêu cầu xác minh đã được gửi tới hàng đợi phê duyệt có thẩm quyền.',
        'success'
      );
      setIssuedVerification(null);
      setVerificationIdInput('');
      setActivationCodeInput('');
      setScannedPayloadInput('');
      await Promise.all([fetchVerificationState(), refreshCurrentUserProfile()]);
    } catch (err: any) {
      const msg = err?.message || 'Xác thực mã kích hoạt thất bại.';
      setErrorMsg(msg);
      pushToast(msg, 'error');
    } finally {
      setActivatingCode(false);
    }
  };

  const handleRevokeRequest = async (verificationId: string, reason?: string) => {
    if (!verificationId) return;
    setRevokingId(verificationId);
    setErrorMsg('');
    setErrorDetails(null);
    const endpoint = '/api/verification/revoke';
    try {
      const headers = await getBearerHeaders();
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          verification_id: verificationId,
          ...(reason ? { reason } : {}),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json || json.ok !== true) {
        const diag = parseServerDiagnostics(
          json,
          res.status,
          endpoint,
          `Không thể thu hồi yêu cầu xác minh (HTTP ${res.status}).`
        );
        setErrorDetails(diag);
        throw new Error(diag.message);
      }
      if (issuedVerification?.verification_id === verificationId) {
        setIssuedVerification(null);
      }
      pushToast(json.message || 'Đã thu hồi mã / yêu cầu xác minh.', 'success');
      await Promise.all([fetchVerificationState(), refreshCurrentUserProfile()]);
    } catch (err: any) {
      const msg = err?.message || 'Thu hồi thất bại.';
      setErrorMsg(msg);
      pushToast(msg, 'error');
    } finally {
      setRevokingId(null);
    }
  };

  const handleAdminReview = async (
    targetRequestId: string,
    decision: 'approved' | 'rejected'
  ) => {
    const note = (adminNotes[targetRequestId] || '').trim();
    if (decision === 'rejected' && !note) {
      pushToast('Vui lòng nhập lý do từ chối vào ô ghi chú kiểm duyệt.', 'warning');
      return;
    }
    setReviewingId(targetRequestId);
    setErrorMsg('');
    setErrorDetails(null);
    const endpoint = '/api/verification';
    try {
      const headers = await getBearerHeaders();
      const res = await fetch(endpoint, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          action: 'review',
          targetRequestId,
          decision,
          note,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json || json.ok !== true) {
        const diag = parseServerDiagnostics(
          json,
          res.status,
          endpoint,
          `Không thể cập nhật kiểm duyệt (HTTP ${res.status}).`
        );
        setErrorDetails(diag);
        throw new Error(diag.message);
      }
      pushToast(
        decision === 'approved'
          ? 'Đã phê duyệt hồ sơ, cấp huy hiệu và đồng bộ trên toàn Tami Chat.'
          : 'Đã từ chối hồ sơ và ghi nhận lý do vào lịch sử kiểm duyệt.',
        'success'
      );
      await Promise.all([fetchVerificationState(), refreshCurrentUserProfile()]);
    } catch (err: any) {
      const msg = err?.message || 'Lỗi kiểm duyệt.';
      setErrorMsg(msg);
      pushToast(msg, 'error');
    } finally {
      setReviewingId(null);
    }
  };

  const effectiveStatus: VerificationStatus =
    serverData?.verificationStatus || serverData?.status || currentUser.verificationStatus || 'unverified';
  const effectiveType: VerificationType | undefined =
    serverData?.verificationType || currentUser.verificationType || undefined;
  const effectiveLegalName =
    serverData?.businessLegalName || currentUser.businessLegalName || undefined;
  const statusChip = statusBadgeLabel(effectiveStatus);
  const qrRemainingSec = issuedVerification
    ? Math.max(0, Math.floor((issuedVerification.expiresAtMs - nowMs) / 1000))
    : 0;
  const ownRequests = serverData?.requests || [];
  const adminQueue = serverData?.adminQueue || [];

  return (
    <div ref={sectionRef}>
      <GlassCard padding="md" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--tami-divider)] pb-3">
          <div>
            <h2 className="text-base font-bold text-[var(--tami-text-primary)] flex items-center gap-2">
              <BadgeCheck className="w-4 h-4 text-[var(--tami-accent-text)]" />
              <span>6. Xác minh tài khoản</span>
            </h2>
            <p className="text-sm text-[var(--tami-text-secondary)] mt-0.5 leading-relaxed">
              Đăng ký mã kích hoạt và mã QR trên máy chủ Tami, kích hoạt xác thực, và chờ phê duyệt có thẩm quyền trước khi nhận huy hiệu.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {effectiveStatus === 'verified' && (
              <VerifiedGradientBadge
                type={effectiveType || 'personal'}
                size={22}
                businessName={effectiveLegalName}
              />
            )}
            <span
              className={`px-3 py-1 rounded-full text-xs font-bold border ${statusChip.cls}`}
            >
              {statusChip.text}
              {effectiveStatus === 'verified' && effectiveType === 'business'
                ? ' · Doanh nghiệp'
                : effectiveStatus === 'verified'
                  ? ' · Cá nhân'
                  : ''}
            </span>
          </div>
        </div>

        {!isAuthenticated ? (
          <div className="p-4 rounded-2xl tami-glass-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs sm:text-sm text-[var(--tami-text-secondary)]">
              Đăng nhập tài khoản Firebase để đăng ký mã kích hoạt, tải QR xác minh và đồng bộ huy hiệu chính chủ.
            </p>
            <GradientButton size="sm" onClick={() => navigate('login')}>
              Đăng nhập ngay
            </GradientButton>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Current Verified Summary Strip */}
            {effectiveStatus === 'verified' && (
              <div className="p-3.5 rounded-2xl bg-gradient-to-r from-[#16A34A]/12 via-[#22C55E]/10 to-[#DC2626]/12 border border-[#22C55E]/35 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <VerifiedGradientBadge
                    type={effectiveType || 'personal'}
                    size={28}
                    businessName={effectiveLegalName}
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[var(--tami-text-primary)] truncate">
                      {effectiveType === 'business'
                        ? `Tài khoản Doanh nghiệp đã xác minh${effectiveLegalName ? ` · ${effectiveLegalName}` : ''}`
                        : 'Tài khoản Cá nhân đã xác minh'}
                    </p>
                    <p className="text-xs text-[var(--tami-text-secondary)]">
                      Huy hiệu gradient xanh lá – đỏ Giáng sinh đang đồng bộ trực tiếp trên Hồ sơ, Bảng tin, Chat và Video.
                      {(serverData?.verifiedAtMs || currentUser.verifiedAtMs) &&
                        ` · Cấp lúc ${formatDateTime(serverData?.verifiedAtMs || currentUser.verifiedAtMs)}`}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void fetchVerificationState()}
                  disabled={loadingState}
                  className="min-h-[34px] px-3 rounded-xl tami-glass-subtle text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingState ? 'animate-spin' : ''}`} />
                  <span>Làm mới</span>
                </button>
              </div>
            )}

            {/* Mode Selector: Personal vs Business */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setSelectedType('personal');
                  setErrorMsg('');
                }}
                className={`p-4 rounded-3xl text-left transition-all border flex items-start gap-3 ${
                  selectedType === 'personal'
                    ? 'bg-[var(--tami-canvas-elevated)] border-[#22C55E] shadow-sm'
                    : 'tami-glass-subtle border-[var(--tami-glass-border)] hover:bg-[var(--tami-glass)]'
                }`}
              >
                <div className="w-10 h-10 rounded-2xl tami-gradient-soft flex items-center justify-center shrink-0">
                  <UserCheck className="w-4 h-4 text-[#22C55E]" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[var(--tami-text-primary)] flex items-center gap-1.5">
                    <span>Xác minh Cá nhân</span>
                    <VerifiedGradientBadge type="personal" size={14} />
                  </p>
                  <p className="text-xs text-[var(--tami-text-muted)] mt-0.5 leading-relaxed">
                    Cấp mã kích hoạt &amp; QR đăng ký trên máy chủ, xác thực dùng 1 lần và chờ quản trị viên phê duyệt.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSelectedType('business');
                  setErrorMsg('');
                }}
                className={`p-4 rounded-3xl text-left transition-all border flex items-start gap-3 ${
                  selectedType === 'business'
                    ? 'bg-[var(--tami-canvas-elevated)] border-[#22C55E] shadow-sm'
                    : 'tami-glass-subtle border-[var(--tami-glass-border)] hover:bg-[var(--tami-glass)]'
                }`}
              >
                <div className="w-10 h-10 rounded-2xl tami-gradient-soft flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4 text-[#4ADE80]" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[var(--tami-text-primary)] flex items-center gap-1.5">
                    <span>Xác minh Doanh nghiệp</span>
                    <VerifiedGradientBadge type="business" size={14} />
                  </p>
                  <p className="text-xs text-[var(--tami-text-muted)] mt-0.5 leading-relaxed">
                    Yêu cầu mã kích hoạt đăng ký máy chủ, tên pháp nhân, tài liệu chứng minh và phê duyệt có thẩm quyền.
                  </p>
                </div>
              </button>
            </div>

            {/* Business Dossier Form */}
            {selectedType === 'business' && (
              <div className="p-4 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)] space-y-3">
                <div className="flex items-start gap-2 text-xs text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-xl p-2.5">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <p>
                    <strong>Lưu ý chống giả mạo:</strong> Các hậu tố trong tên (như{' '}
                    <code>Inc.</code>, <code>LLC</code>, <code>Co., Ltd</code>, <code>TNHH</code>)
                    không chứng minh tư cách doanh nghiệp. Hồ sơ chỉ được cấp huy hiệu sau khi kích hoạt mã hợp lệ và qua kiểm duyệt viên phê duyệt.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-[var(--tami-text-secondary)]">
                      Tên pháp nhân đầy đủ *
                    </label>
                    <input
                      type="text"
                      value={businessLegalName}
                      onChange={(e) => setBusinessLegalName(e.target.value)}
                      placeholder="VD: Công ty Cổ phần Công nghệ Tami..."
                      className="w-full min-h-[42px] px-4 rounded-2xl tami-glass border border-[var(--tami-glass-border)] text-xs sm:text-sm text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-[var(--tami-text-secondary)]">
                      Mã số đăng ký KD / Mã số thuế *
                    </label>
                    <input
                      type="text"
                      value={registrationNumber}
                      onChange={(e) => setRegistrationNumber(e.target.value)}
                      placeholder="VD: 0109xxxxxx"
                      className="w-full min-h-[42px] px-4 rounded-2xl tami-glass border border-[var(--tami-glass-border)] text-xs sm:text-sm text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <label className="text-xs font-bold text-[var(--tami-text-secondary)]">
                        Tài liệu chứng minh (GPKD / PDF / Ảnh chụp ≤ 15 MB — Tùy chọn)
                      </label>
                      <p className="text-[11px] text-[var(--tami-text-muted)]">
                        Tùy chọn tải lên nếu muốn bổ sung giấy tờ; không bắt buộc để hoàn tất xác minh.
                      </p>
                    </div>
                    <input
                      ref={evidenceInputRef}
                      type="file"
                      multiple
                      accept=".pdf,image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        void handleUploadEvidence(e.target.files);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      disabled={uploadingEvidence}
                      onClick={() => evidenceInputRef.current?.click()}
                      className="min-h-[34px] px-3 rounded-xl tami-glass-btn text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      {uploadingEvidence ? (
                        <>
                          <TamiGradientSpinner size={14} />
                          <span>Đang tải {evidenceProgress}%</span>
                        </>
                      ) : (
                        <>
                          <Upload strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-[#22C55E]" />
                          <span>Tải tài liệu chứng minh</span>
                        </>
                      )}
                    </button>
                  </div>

                  {evidenceFiles.length > 0 && (
                    <div className="space-y-1.5">
                      {evidenceFiles.map((f, idx) => (
                        <div
                          key={f.storagePath}
                          className="px-3 py-2 rounded-xl tami-glass border border-[var(--tami-glass-border)] flex items-center justify-between gap-2 text-xs"
                        >
                          <a
                            href={f.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-2 min-w-0 hover:underline text-[var(--tami-text-primary)] font-semibold"
                          >
                            <FileCheck2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <span className="truncate">{f.name}</span>
                            <span className="text-[11px] text-[var(--tami-text-muted)] shrink-0">
                              ({formatFileSize(f.size)})
                            </span>
                          </a>
                          <LiquidGlassCloseButton
                            size="xs"
                            accent="danger"
                            onClick={() => {
                              if (f.storagePath?.startsWith('cloudinary:')) {
                                void deleteCloudinaryMediaAsset({
                                  assetId: f.assetId,
                                  publicId: f.publicId,
                                  storagePath: f.storagePath,
                                });
                              }
                              setEvidenceFiles((prev) => prev.filter((_, i) => i !== idx));
                            }}
                            ariaLabel="Xóa tài liệu"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Step 1 & Step 2: Admin-Only Server Registration & User Activation */}
            <div className="p-4 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)] space-y-4">
              {serverData?.isAdmin ? (
                <div className="space-y-3 pb-3 border-b border-[var(--tami-divider)]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-[var(--tami-text-primary)] flex items-center gap-2">
                        <QrCode className="w-4 h-4 text-[var(--tami-accent-text)]" />
                        <span>Bước 1 (Quản trị viên) · Đăng ký mã kích hoạt &amp; QR trên máy chủ</span>
                      </p>
                      <p className="text-xs text-[var(--tami-text-muted)] mt-0.5">
                        Chỉ tài khoản quản trị viên được phép tạo &amp; đăng ký mã kích hoạt trên Firestore (băm SHA-256, chống trùng mã và chỉ dùng 1 lần).
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={issuingCode}
                      onClick={() => void handleCreateActivationCode()}
                      className="min-h-[38px] px-3.5 rounded-xl bg-gradient-to-r from-[#16A34A] via-[#22C55E] to-[#DC2626] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-50 hover:brightness-105 active:scale-95 transition-all"
                    >
                      {issuingCode ? (
                        <TamiGradientSpinner size={15} />
                      ) : (
                        <KeyRound className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {issuingCode ? 'Đang ghi vào máy chủ...' : 'Tạo & đăng ký mã trên máy chủ'}
                      </span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-[var(--tami-text-secondary)]">
                        UID tài khoản nhận (tùy chọn)
                      </label>
                      <input
                        type="text"
                        value={adminTargetAccountInput}
                        onChange={(e) => setAdminTargetAccountInput(e.target.value)}
                        placeholder="Để trống = mã mở (ai nhận cũng kích hoạt được)"
                        className="w-full min-h-[36px] px-2.5 rounded-xl tami-glass border border-[var(--tami-glass-border)] text-xs font-mono text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-[var(--tami-text-secondary)]">
                        Mã chỉ định (tùy chọn)
                      </label>
                      <input
                        type="text"
                        value={adminCustomCodeInput}
                        onChange={(e) => setAdminCustomCodeInput(e.target.value.toUpperCase())}
                        placeholder="Để trống = tự sinh CSPRNG TAMI-..."
                        className="w-full min-h-[36px] px-2.5 rounded-xl tami-glass border border-[var(--tami-glass-border)] text-xs font-mono text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-[var(--tami-text-secondary)]">
                        Thời hạn hiệu lực
                      </label>
                      <select
                        value={adminTtlMinutes}
                        onChange={(e) => setAdminTtlMinutes(Number(e.target.value))}
                        className="w-full min-h-[36px] px-2.5 rounded-xl tami-glass border border-[var(--tami-glass-border)] text-xs text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                      >
                        <option value={30}>30 phút</option>
                        <option value={120}>2 giờ</option>
                        <option value={720}>12 giờ</option>
                        <option value={1440}>24 giờ</option>
                      </select>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-3 rounded-xl tami-glass border border-[var(--tami-glass-border)] flex items-start gap-2.5 text-xs text-[var(--tami-text-secondary)]">
                  <QrCode className="w-4 h-4 text-[var(--tami-accent-text)] shrink-0 mt-0.5" />
                  <p className="leading-relaxed">
                    Mã kích hoạt <strong>Tami Verified</strong> được phát hành và đăng ký trực tiếp trên máy chủ bởi quản trị viên có thẩm quyền. Nếu bạn đã được cấp mã kích hoạt hoặc ảnh QR, hãy nhập hoặc quét ở bước kích hoạt bên dưới.
                  </p>
                </div>
              )}

              {issuedVerification && serverData?.isAdmin && (
                <div className="p-3.5 rounded-2xl tami-glass border border-[var(--tami-glass-border)] flex flex-col sm:flex-row items-center sm:items-start gap-4">
                  <div className="p-2.5 bg-white rounded-2xl shadow-md shrink-0">
                    <img
                      src={issuedVerification.qrDataUrl}
                      alt="Mã QR Xác minh Tami"
                      className="w-36 h-36 object-contain"
                    />
                  </div>
                  <div className="flex-1 min-w-0 space-y-2.5 text-xs w-full">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-lg bg-[#16A34A]/15 text-[var(--tami-accent-text)] font-bold">
                        {issuedVerification.verification_type === 'business'
                          ? 'Loại: Doanh nghiệp'
                          : 'Loại: Cá nhân'}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-400 font-bold">
                        Đã xác nhận ghi DB · {issuedVerification.activationStatus || 'PENDING'}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg tami-glass-subtle font-bold tabular-nums inline-flex items-center gap-1 text-[var(--tami-text-secondary)]">
                        <Clock className="w-3 h-3" />
                        <span>
                          {qrRemainingSec > 0
                            ? `Hết hạn sau ${Math.floor(qrRemainingSec / 60)}p ${qrRemainingSec % 60}s`
                            : 'Đã hết hạn'}
                        </span>
                      </span>
                    </div>

                    <div className="space-y-1">
                      <p className="text-[11px] text-[var(--tami-text-muted)]">
                        Mã yêu cầu:{' '}
                        <span className="font-mono text-[var(--tami-text-primary)]">
                          {issuedVerification.activationId || issuedVerification.verification_id}
                        </span>
                        {issuedVerification.account_id
                          ? ` · UID: ${issuedVerification.account_id}`
                          : ' · Mã mở (chưa gán UID)'}
                      </p>
                      <div className="px-3 py-2 rounded-xl tami-glass-subtle border border-[var(--tami-glass-border)] flex items-center justify-between gap-2">
                        <span className="font-mono font-extrabold text-sm tracking-wider text-[var(--tami-text-primary)] break-all">
                          {issuedVerification.activation_code}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(issuedVerification.activation_code);
                            pushToast('Đã sao chép mã kích hoạt Tami.', 'success');
                          }}
                          className="min-h-[28px] px-2.5 rounded-lg tami-glass-btn text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                        >
                          <Copy className="w-3 h-3" />
                          <span>Sao chép</span>
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleDownloadQrPng}
                        className="min-h-[34px] px-3 rounded-xl tami-glass-btn text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5 text-[#22C55E]" />
                        <span>Tải mã QR (PNG)</span>
                      </button>
                      {issuedVerification.qrSvg && (
                        <button
                          type="button"
                          onClick={handleDownloadQrSvg}
                          className="min-h-[34px] px-3 rounded-xl tami-glass-btn text-xs font-bold inline-flex items-center gap-1.5"
                        >
                          <Download className="w-3.5 h-3.5 text-[#4ADE80]" />
                          <span>Tải QR (SVG)</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={revokingId === issuedVerification.verification_id}
                        onClick={() =>
                          void handleRevokeRequest(
                            issuedVerification.verification_id,
                            'Quản trị viên thu hồi mã kích hoạt trước khi sử dụng.'
                          )
                        }
                        className="min-h-[34px] px-3 rounded-xl bg-red-500/12 border border-red-500/30 text-red-400 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-red-500/20 disabled:opacity-50"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        <span>Thu hồi mã</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {scannerOpen && (
                <div className="rounded-2xl overflow-hidden border border-[#22C55E]/40 bg-black relative">
                  <video ref={videoRef} playsInline muted className="w-full max-h-64 object-cover" />
                  <LiquidGlassCloseButton
                    size="sm"
                    tone="dark"
                    onClick={stopCameraScanner}
                    ariaLabel="Đóng camera"
                    className="!absolute top-2.5 right-2.5"
                  />
                </div>
              )}

              <form onSubmit={handleActivateCode} className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-[var(--tami-text-secondary)]">
                    {serverData?.isAdmin
                      ? 'Bước 2 · Quét mã QR (Camera / Ảnh QR) hoặc nhập mã kích hoạt để gửi phê duyệt'
                      : 'Kích hoạt mã xác minh · Quét mã QR (Camera / Ảnh QR) hoặc nhập mã TAMI-...'}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={qrImageInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0] || null;
                        void handleScanUploadedQrImage(file);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      disabled={decodingImageQr}
                      onClick={() => qrImageInputRef.current?.click()}
                      className="min-h-[32px] px-2.5 rounded-xl tami-glass-btn text-[11px] font-bold inline-flex items-center gap-1"
                    >
                      {decodingImageQr ? (
                        <TamiGradientSpinner size={13} />
                      ) : (
                        <ImageUp className="w-3.5 h-3.5 text-[#22C55E]" />
                      )}
                      <span>Quét từ ảnh QR</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setScannerOpen((v) => !v)}
                      className="min-h-[32px] px-2.5 rounded-xl tami-glass-btn text-[11px] font-bold inline-flex items-center gap-1"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>{scannerOpen ? 'Tắt camera' : 'Quét camera'}</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={activationCodeInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val.includes('://') || val.includes('vid=') || val.startsWith('{')) {
                        const extracted = extractVerificationFromScannedText(val);
                        if (extracted.verificationId) setVerificationIdInput(extracted.verificationId);
                        setActivationCodeInput(extracted.activationCode);
                        setScannedPayloadInput(extracted.rawPayload);
                      } else {
                        setActivationCodeInput(val.toUpperCase());
                        setScannedPayloadInput('');
                      }
                    }}
                    placeholder="TAMI-XXXX-XXXX-XXXX-XXXX hoặc dán link QR..."
                    className="flex-1 min-h-[40px] px-3 rounded-xl tami-glass border border-[var(--tami-glass-border)] text-xs font-mono text-[var(--tami-text-primary)] focus:outline-none focus:ring-2 focus:ring-[#22C55E]"
                  />
                  <GradientButton
                    type="submit"
                    size="sm"
                    disabled={activatingCode || (!activationCodeInput.trim() && !scannedPayloadInput.trim())}
                  >
                    {activatingCode ? (
                      <>
                        <TamiGradientSpinner size={15} />
                        <span>Đang xác thực máy chủ...</span>
                      </>
                    ) : (
                      <span>
                        {selectedType === 'business'
                          ? 'Kích hoạt & gửi duyệt Doanh nghiệp'
                          : 'Kích hoạt & gửi phê duyệt'}
                      </span>
                    )}
                  </GradientButton>
                </div>

                {verificationIdInput && (
                  <p className="text-[11px] text-[var(--tami-text-muted)] font-mono">
                    Liên kết yêu cầu DB: {verificationIdInput}
                  </p>
                )}
              </form>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="px-3.5 py-2.5 rounded-xl bg-red-500/12 border border-red-500/35 text-xs text-red-400 space-y-1.5"
              >
                <div className="font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
                {errorDetails && (
                  <div className="pl-6 text-[11px] text-red-300/90 font-mono space-y-0.5 break-all">
                    <p>
                      HTTP: {errorDetails.httpStatus ?? '—'} · Endpoint: {errorDetails.endpoint || '—'} · Mã lỗi: {errorDetails.error || '—'}
                    </p>
                    {(errorDetails.dbStatus || errorDetails.dbMessage) && (
                      <p>
                        DB: {errorDetails.dbStatus || '—'}
                        {errorDetails.dbMessage ? ` — ${errorDetails.dbMessage}` : ''}
                      </p>
                    )}
                    {errorDetails.authState && (
                      <p>
                        Quyền: uid={errorDetails.authState.uid || 'none'} · isAdmin=
                        {String(Boolean(errorDetails.authState.isAdmin))} · emailVerified=
                        {String(Boolean(errorDetails.authState.emailVerified))} · tokenMode=
                        {errorDetails.authState.tokenMode || '—'}
                      </p>
                    )}
                    {errorDetails.timestamp && <p>Thời gian: {errorDetails.timestamp}</p>}
                    {errorDetails.hint && (
                      <p className="font-sans text-amber-300/95 pt-0.5">Gợi ý: {errorDetails.hint}</p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Own Verification Request History */}
            {ownRequests.length > 0 && (
              <div className="space-y-2.5 pt-2 border-t border-[var(--tami-divider)]">
                <p className="text-xs font-bold uppercase tracking-wider text-[var(--tami-text-muted)] flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5" />
                  <span>Lịch sử yêu cầu xác minh ({ownRequests.length})</span>
                </p>
                <div className="space-y-2">
                  {ownRequests.slice(0, 6).map((reqItem) => {
                    const chip = statusBadgeLabel(reqItem.status);
                    const vid = reqItem.verification_id || reqItem.id;
                    const vType = reqItem.verification_type || reqItem.verificationType;
                    const canOwnerRevoke =
                      reqItem.status === 'pending_activation' ||
                      reqItem.status === 'pending_approval' ||
                      reqItem.status === 'pending';
                    return (
                      <div
                        key={vid}
                        className="p-3 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)] text-xs space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-[var(--tami-text-primary)]">
                            {vType === 'business'
                              ? `Doanh nghiệp · ${reqItem.businessLegalName || 'Chờ điền hồ sơ'}`
                              : 'Xác minh Cá nhân'}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border ${chip.cls}`}>
                              {chip.text}
                            </span>
                            {canOwnerRevoke && (
                              <button
                                type="button"
                                disabled={revokingId === vid}
                                onClick={() => void handleRevokeRequest(vid)}
                                className="px-2 py-0.5 rounded-lg bg-red-500/12 border border-red-500/30 text-red-400 text-[11px] font-bold hover:bg-red-500/20 disabled:opacity-50"
                              >
                                {revokingId === vid ? 'Đang thu hồi...' : 'Thu hồi'}
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="text-[11px] text-[var(--tami-text-muted)] font-mono">
                          ID: {vid}
                        </p>
                        <p className="text-[11px] text-[var(--tami-text-muted)]">
                          Tạo lúc: {formatDateTime(reqItem.created_at || reqItem.createdAtMs)}
                          {reqItem.expires_at || reqItem.expiresAtMs
                            ? ` · Hạn mã: ${formatDateTime(reqItem.expires_at || reqItem.expiresAtMs)}`
                            : ''}
                          {reqItem.activated_at || reqItem.activatedAtMs
                            ? ` · Kích hoạt: ${formatDateTime(reqItem.activated_at || reqItem.activatedAtMs)}`
                            : ''}
                          {reqItem.reviewedAtMs
                            ? ` · Duyệt: ${formatDateTime(reqItem.reviewedAtMs)} (${reqItem.reviewerEmail || reqItem.reviewerUid || 'admin'})`
                            : ''}
                        </p>
                        {reqItem.rejectionReason && (
                          <p className="text-red-400 font-semibold">
                            Lý do từ chối: {reqItem.rejectionReason}
                          </p>
                        )}
                        {reqItem.revocationReason && reqItem.status === 'revoked' && (
                          <p className="text-orange-400 font-semibold">
                            Lý do thu hồi: {reqItem.revocationReason}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Admin Moderation Panel (Only rendered for authorized admin accounts) */}
            {serverData?.isAdmin && (
              <div className="space-y-3 pt-3 border-t border-[var(--tami-divider)]">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-extrabold uppercase tracking-wider text-[#16A34A] dark:text-[#4ADE80] flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Hàng đợi phê duyệt có thẩm quyền ({adminQueue.length})</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => void fetchVerificationState()}
                    className="text-xs font-bold text-[var(--tami-accent-text)] hover:underline"
                  >
                    Tải lại
                  </button>
                </div>

                {adminQueue.length === 0 ? (
                  <p className="text-xs text-[var(--tami-text-muted)]">
                    Chưa có yêu cầu xác minh nào trong hệ thống.
                  </p>
                ) : (
                  <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                    {adminQueue.map((item) => {
                      const chip = statusBadgeLabel(item.status);
                      const vid = item.verification_id || item.id;
                      const isBusy = reviewingId === vid;
                      const canReview =
                        item.status === 'pending_approval' || item.status === 'pending';
                      const canAdminRevoke =
                        item.status === 'approved' ||
                        item.status === 'pending_activation' ||
                        item.status === 'pending_approval' ||
                        item.status === 'pending';
                      const vType = item.verification_type || item.verificationType;

                      return (
                        <div
                          key={vid}
                          className="p-3.5 rounded-2xl tami-glass border border-[var(--tami-glass-border)] space-y-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="font-bold text-[var(--tami-text-primary)]">
                                {item.applicantName} (@{item.applicantUsername}) ·{' '}
                                {vType === 'business' ? 'Doanh nghiệp' : 'Cá nhân'}
                              </p>
                              <p className="text-[11px] font-mono text-[var(--tami-text-muted)]">
                                ID: {vid} · Account: {item.account_id || item.uid || 'mã mở'}
                                {item.activationCodeMasked ? ` · Mã: ${item.activationCodeMasked}` : ''}
                              </p>
                              <p className="text-[11px] text-[var(--tami-text-muted)]">
                                Tạo: {formatDateTime(item.createdAt || item.created_at || item.createdAtMs)}
                                {item.expiresAt || item.expires_at || item.expiresAtMs
                                  ? ` · Hết hạn: ${formatDateTime(item.expiresAt || item.expires_at || item.expiresAtMs)}`
                                  : ''}
                                {item.activatedAt || item.activated_at || item.activatedAtMs
                                  ? ` · Kích hoạt: ${formatDateTime(item.activatedAt || item.activated_at || item.activatedAtMs)}${item.activatedBy ? ` (${item.activatedBy})` : ''}`
                                  : ''}
                                {Number(item.failedAttempts || 0) > 0
                                  ? ` · Sai mã: ${item.failedAttempts} lần`
                                  : ''}
                              </p>
                              {item.businessLegalName && (
                                <p className="text-[11px] text-[var(--tami-text-secondary)]">
                                  Pháp nhân: <strong>{item.businessLegalName}</strong> · Mã số:{' '}
                                  {item.registrationNumber || '—'}
                                </p>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              {item.activationStatus && (
                                <span
                                  className={`px-2 py-0.5 rounded-lg text-[10px] font-mono font-bold border ${activationLifecycleBadge(item.activationStatus)}`}
                                >
                                  {item.activationStatus}
                                </span>
                              )}
                              <span className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border ${chip.cls}`}>
                                {chip.text}
                              </span>
                            </div>
                          </div>

                          {item.evidenceFiles && item.evidenceFiles.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {item.evidenceFiles.map((ev, i) => (
                                <a
                                  key={i}
                                  href={ev.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="px-2 py-1 rounded-lg tami-glass-subtle hover:underline text-[11px] text-[var(--tami-accent-text)] font-semibold inline-flex items-center gap-1"
                                >
                                  <FileCheck2 className="w-3 h-3" />
                                  <span>{ev.name}</span>
                                </a>
                              ))}
                            </div>
                          )}

                          {canReview && (
                            <div className="flex flex-col sm:flex-row gap-2 pt-1">
                              <input
                                type="text"
                                value={adminNotes[vid] || ''}
                                onChange={(e) =>
                                  setAdminNotes((prev) => ({ ...prev, [vid]: e.target.value }))
                                }
                                placeholder="Ghi chú phê duyệt (bắt buộc nếu từ chối)..."
                                className="flex-1 min-h-[34px] px-2.5 rounded-xl tami-glass-subtle text-xs text-[var(--tami-text-primary)]"
                              />
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleAdminReview(vid, 'approved')}
                                  className="min-h-[34px] px-3 rounded-xl bg-emerald-600 text-white font-bold hover:bg-emerald-700 disabled:opacity-50"
                                >
                                  Phê duyệt &amp; Cấp huy hiệu
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleAdminReview(vid, 'rejected')}
                                  className="min-h-[34px] px-3 rounded-xl bg-red-600 text-white font-bold hover:bg-red-700 disabled:opacity-50"
                                >
                                  Từ chối
                                </button>
                              </div>
                            </div>
                          )}

                          {canAdminRevoke && !canReview && (
                            <div className="pt-1 flex justify-end">
                              <button
                                type="button"
                                disabled={revokingId === vid}
                                onClick={() =>
                                  void handleRevokeRequest(
                                    vid,
                                    adminNotes[vid] || 'Quản trị viên thu hồi trạng thái xác minh.'
                                  )
                                }
                                className="min-h-[30px] px-3 rounded-xl bg-orange-500/15 border border-orange-500/35 text-orange-400 font-bold hover:bg-orange-500/25 disabled:opacity-50"
                              >
                                {revokingId === vid
                                  ? 'Đang thu hồi...'
                                  : item.status === 'approved'
                                    ? 'Thu hồi huy hiệu'
                                    : 'Thu hồi mã'}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </GlassCard>
    </div>
  );
}
