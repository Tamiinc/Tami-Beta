import nodemailer from 'nodemailer';
import { logServerError, logServerEvent } from './firebaseServer.js';

export type AccountOtpPurpose =
  | 'deactivate'
  | 'delete_permanent'
  | 'reactivate'
  | 'recover_delete';

export interface EmailDeliveryMessage {
  to: string;
  purpose: AccountOtpPurpose;
  otpCode: string;
  accountName?: string;
  expiresInMinutes: number;
  scheduledDeletionDateText?: string;
}

export interface EmailTransportAdapter {
  sendOtpEmail: (msg: EmailDeliveryMessage) => Promise<{ provider: string; messageId?: string }>;
}

export class EmailDeliveryError extends Error {
  code: string;
  status: number;

  constructor(code: string, message: string, status = 502) {
    super(message);
    this.name = 'EmailDeliveryError';
    this.code = code;
    this.status = status;
  }
}

export function maskEmailAddress(email: string): string {
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0) return '***';
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  const visibleLocal =
    local.length <= 2 ? `${local[0] || '*'}*` : `${local.slice(0, 2)}${'*'.repeat(Math.min(5, local.length - 2))}`;
  const domainParts = domain.split('.');
  const domainMain = domainParts[0] || '';
  const domainRest = domainParts.slice(1).join('.');
  const maskedDomainMain =
    domainMain.length <= 2
      ? `${domainMain[0] || '*'}*`
      : `${domainMain.slice(0, 2)}${'*'.repeat(Math.min(4, domainMain.length - 2))}`;
  return `${visibleLocal}@${maskedDomainMain}${domainRest ? `.${domainRest}` : ''}`;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const TAMI_EMAIL_LOGO_URL =
  'https://i.ibb.co/Kjq5TcJG/file-00000000730c81faad11af42bd438366.png';

export function buildAccountOtpEmailContent(msg: EmailDeliveryMessage): {
  subject: string;
  text: string;
  html: string;
} {
  const greetingName = escapeHtml((msg.accountName || 'Thành viên Tami Chat').trim());
  const recipientEmailEsc = escapeHtml(msg.to.trim());
  const otpEsc = escapeHtml(msg.otpCode);
  const nowStr = new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const publicAppUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  const logoSrc = escapeHtml(TAMI_EMAIL_LOGO_URL || (publicAppUrl ? `${publicAppUrl}/assets/tami-logo.png` : ''));

  let subject = 'Mã xác thực OTP Tami Chat';
  let badgeTitle = 'Xác thực bảo mật tài khoản';
  let actionLabel = 'Xác thực tài khoản';
  let accentColor = '#FF6500';
  let accentGradient = 'linear-gradient(135deg, #FF6500 0%, #F59E0B 100%)';
  let otpBorderColor = 'rgba(255, 101, 0, 0.42)';
  let warningText =
    'Nếu bạn không thực hiện yêu cầu này, hãy bỏ qua email, đổi mật khẩu ngay lập tức và liên hệ đội ngũ hỗ trợ Tami Chat.';
  let detailBlock = '';

  switch (msg.purpose) {
    case 'deactivate':
      subject = '[Tami Chat] Mã OTP xác nhận vô hiệu hóa tài khoản';
      badgeTitle = 'Yêu cầu vô hiệu hóa tài khoản';
      actionLabel = 'Vô hiệu hóa tạm thời';
      accentColor = '#D97706';
      accentGradient = 'linear-gradient(135deg, #EA580C 0%, #F59E0B 100%)';
      otpBorderColor = 'rgba(245, 158, 11, 0.45)';
      detailBlock =
        'Tài khoản của bạn sẽ tạm thời được ẩn khỏi người dùng khác, tự động đăng xuất khỏi mọi thiết bị và ngừng nhận tin nhắn/cuộc gọi mới. Toàn bộ dữ liệu được giữ nguyên để bạn kích hoạt lại bất cứ lúc nào (không kích hoạt xóa sau 30 ngày).';
      break;

    case 'delete_permanent':
      subject = '[Tami Chat - CẢNH BÁO] Mã OTP xác nhận XÓA VĨNH VIỄN tài khoản';
      badgeTitle = 'Cảnh báo xóa vĩnh viễn tài khoản';
      actionLabel = 'Lên lịch xóa sau 30 ngày';
      accentColor = '#DC2626';
      accentGradient = 'linear-gradient(135deg, #DC2626 0%, #EA580C 100%)';
      otpBorderColor = 'rgba(239, 68, 68, 0.48)';
      detailBlock =
        `Tài khoản của bạn sẽ được lên lịch xóa vĩnh viễn sau 30 ngày${
          msg.scheduledDeletionDateText ? ` (dự kiến hoàn tất: ${msg.scheduledDeletionDateText})` : ''
        }. Trong 30 ngày này, bạn vẫn có thể đăng nhập và xác thực email để hủy yêu cầu xóa. Sau khi thời hạn kết thúc và quá trình xóa hoàn tất, tài khoản sẽ KHÔNG THỂ khôi phục.`;
      break;

    case 'reactivate':
      subject = '[Tami Chat] Mã OTP kích hoạt lại tài khoản';
      badgeTitle = 'Kích hoạt lại tài khoản';
      actionLabel = 'Khôi phục trạng thái hoạt động';
      accentColor = '#059669';
      accentGradient = 'linear-gradient(135deg, #059669 0%, #10B981 100%)';
      otpBorderColor = 'rgba(16, 185, 129, 0.45)';
      detailBlock =
        'Nhập mã OTP bên dưới để mở khóa và đưa tài khoản của bạn trở về trạng thái hoạt động bình thường trên Tami Chat.';
      break;

    case 'recover_delete':
      subject = '[Tami Chat] Mã OTP hủy xóa vĩnh viễn & khôi phục tài khoản';
      badgeTitle = 'Khôi phục tài khoản trong 30 ngày';
      actionLabel = 'Hủy lịch xóa vĩnh viễn';
      accentColor = '#059669';
      accentGradient = 'linear-gradient(135deg, #059669 0%, #0EA5E9 100%)';
      otpBorderColor = 'rgba(16, 185, 129, 0.45)';
      detailBlock =
        'Nhập mã OTP bên dưới để hủy bỏ hoàn toàn lịch xóa vĩnh viễn và khôi phục quyền truy cập vào tài khoản Tami Chat cùng dữ liệu hiện có của bạn.';
      break;
  }

  const text = [
    `Xin chào ${msg.accountName || 'bạn'},`,
    '',
    `${badgeTitle}`,
    detailBlock,
    '',
    `MÃ OTP CỦA BẠN: ${msg.otpCode}`,
    `Thời hạn hiệu lực: ${msg.expiresInMinutes} phút (chỉ sử dụng 1 lần).`,
    `Thời điểm gửi yêu cầu: ${nowStr} (GMT+7)`,
    '',
    warningText,
    '',
    'Trân trọng,',
    'Đội ngũ bảo mật Tami Chat',
  ].join('\n');

  const scheduledRow =
    msg.purpose === 'delete_permanent' && msg.scheduledDeletionDateText
      ? `
        <tr>
          <td style="padding:8px 0;font-size:12px;color:#94A3B8;border-top:1px solid rgba(255,255,255,0.06);">Xóa vĩnh viễn dự kiến</td>
          <td align="right" style="padding:8px 0;font-size:12px;font-weight:700;color:#FCA5A5;border-top:1px solid rgba(255,255,255,0.06);">${escapeHtml(msg.scheduledDeletionDateText)}</td>
        </tr>`
      : '';

  const html = `
<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="dark" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#090B10;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#F8FAFC;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#090B10;padding:32px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#121620;border:1px solid #242B3D;border-radius:24px;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,0.55);">
          
          <!-- Header with Tami Official Logo -->
          <tr>
            <td style="padding:26px 28px 24px;background:${accentGradient};">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td valign="middle">
                    <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                      <tr>
                        <td valign="middle" style="padding-right:12px;">
                          <img src="${logoSrc}" alt="Tami Chat" width="42" height="42" style="display:block;width:42px;height:42px;border-radius:12px;background-color:#0F1118;border:2px solid rgba(255,255,255,0.35);object-fit:cover;" />
                        </td>
                        <td valign="middle">
                          <div style="font-size:18px;font-weight:800;letter-spacing:-0.02em;color:#FFFFFF;line-height:1.2;">Tami Chat</div>
                          <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:rgba(255,255,255,0.88);margin-top:2px;">Account Security</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;padding:6px 12px;border-radius:999px;background-color:rgba(15,17,24,0.32);border:1px solid rgba(255,255,255,0.28);font-size:11px;font-weight:700;color:#FFFFFF;white-space:nowrap;">
                      OTP 1 lần
                    </span>
                  </td>
                </tr>
              </table>

              <div style="margin-top:20px;font-size:21px;font-weight:800;line-height:1.3;color:#FFFFFF;">
                ${escapeHtml(badgeTitle)}
              </div>
            </td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td style="padding:28px 28px 24px;">
              <p style="margin:0 0 12px;font-size:15px;line-height:1.5;color:#F1F5F9;">
                Xin chào <strong style="color:#FFFFFF;">${greetingName}</strong>,
              </p>
              <p style="margin:0 0 22px;font-size:13.5px;line-height:1.65;color:#CBD5E1;">
                ${escapeHtml(detailBlock)}
              </p>

              <!-- OTP Code Highlight Box -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#0B0E16;border:1.5px solid ${otpBorderColor};border-radius:18px;margin-bottom:22px;">
                <tr>
                  <td align="center" style="padding:22px 16px;">
                    <div style="font-size:11px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:#94A3B8;margin-bottom:10px;">
                      Mã xác thực OTP của bạn
                    </div>
                    <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:36px;font-weight:900;letter-spacing:10px;padding-left:10px;color:#FFFFFF;line-height:1.15;">
                      ${otpEsc}
                    </div>
                    <div style="margin-top:12px;">
                      <span style="display:inline-block;padding:5px 12px;border-radius:999px;background-color:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);font-size:12px;font-weight:700;color:${accentColor === '#DC2626' ? '#FCA5A5' : '#FCD34D'};">
                        Có hiệu lực trong ${msg.expiresInMinutes} phút · Chỉ dùng 1 lần
                      </span>
                    </div>
                  </td>
                </tr>
              </table>

              <!-- Structured Request Metadata -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#161B28;border:1px solid #242B3D;border-radius:14px;padding:12px 16px;margin-bottom:20px;">
                <tr>
                  <td style="padding:8px 0;font-size:12px;color:#94A3B8;">Thao tác</td>
                  <td align="right" style="padding:8px 0;font-size:12px;font-weight:700;color:#F8FAFC;">${escapeHtml(actionLabel)}</td>
                </tr>
                <tr>
                  <td style="padding:8px 0;font-size:12px;color:#94A3B8;border-top:1px solid rgba(255,255,255,0.06);">Email tài khoản</td>
                  <td align="right" style="padding:8px 0;font-size:12px;font-weight:600;color:#E2E8F0;border-top:1px solid rgba(255,255,255,0.06);">${recipientEmailEsc}</td>
                </tr>
                <tr>
                  <td style="padding:8px 0;font-size:12px;color:#94A3B8;border-top:1px solid rgba(255,255,255,0.06);">Thời điểm yêu cầu</td>
                  <td align="right" style="padding:8px 0;font-size:12px;color:#CBD5E1;border-top:1px solid rgba(255,255,255,0.06);">${escapeHtml(nowStr)} (GMT+7)</td>
                </tr>${scheduledRow}
              </table>

              <!-- Security Notice -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:rgba(239,68,68,0.10);border:1px solid rgba(239,68,68,0.28);border-radius:14px;">
                <tr>
                  <td style="padding:13px 15px;font-size:12px;line-height:1.55;color:#FECACA;">
                    <strong style="color:#FCA5A5;">Lưu ý bảo mật:</strong> ${escapeHtml(warningText)} Tuyệt đối không chia sẻ mã OTP này với bất kỳ ai, kể cả nhân viên hỗ trợ.
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:18px 28px 24px;border-top:1px solid #202737;background-color:#0E121B;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td valign="middle" style="font-size:11.5px;line-height:1.5;color:#64748B;">
                    Email tự động từ hệ thống bảo mật <strong style="color:#94A3B8;">Tami Chat™</strong>.<br />
                    Vui lòng không trả lời trực tiếp email này.
                  </td>
                  <td align="right" valign="middle">
                    <img src="${logoSrc}" alt="Tami" width="24" height="24" style="display:inline-block;width:24px;height:24px;border-radius:7px;opacity:0.8;" />
                  </td>
                </tr>
              </table>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();

  return { subject, text, html };
}

function normalizeFromAddress(rawFrom: string | undefined, fallbackUser?: string): string {
  const fallback = fallbackUser?.trim() || 'Tami Chat Security <no-reply@tamichat.app>';
  let value = (rawFrom || '').trim();
  if (!value) return fallback;
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value || fallback;
}

export function createProductionEmailTransport(): EmailTransportAdapter {
  return {
    async sendOtpEmail(msg: EmailDeliveryMessage) {
      const { subject, text, html } = buildAccountOtpEmailContent(msg);
      const maskedTo = maskEmailAddress(msg.to);

      // 1. Resend API (preferred if configured)
      const resendKey = process.env.RESEND_API_KEY?.trim();
      const configuredFrom = normalizeFromAddress(process.env.SMTP_FROM, process.env.SMTP_USER);

      if (resendKey) {
        try {
          const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${resendKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              from: configuredFrom,
              to: [msg.to],
              subject,
              text,
              html,
            }),
          });
          const raw = await res.text().catch(() => '');
          let parsed: { id?: string; message?: string; error?: { message?: string } } = {};
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch {
            // Keep raw
          }
          if (!res.ok) {
            throw new EmailDeliveryError(
              'EMAIL_SEND_FAILED',
              `Không thể gửi email OTP qua Resend (${res.status}): ${parsed?.message || parsed?.error?.message || raw.slice(0, 140)}`,
              502
            );
          }
          logServerEvent('account_otp_email_sent', {
            provider: 'resend',
            purpose: msg.purpose,
            to: maskedTo,
            messageId: parsed.id || null,
          });
          return { provider: 'resend', messageId: parsed.id };
        } catch (err) {
          if (err instanceof EmailDeliveryError) throw err;
          logServerError('account_otp_resend_error', err, { purpose: msg.purpose, to: maskedTo });
          throw new EmailDeliveryError(
            'EMAIL_SEND_FAILED',
            'Lỗi kết nối máy chủ gửi email OTP (Resend).',
            502
          );
        }
      }

      // 2. Nodemailer SMTP fallback
      const smtpHost = process.env.SMTP_HOST?.trim();
      const smtpUser = process.env.SMTP_USER?.trim();
      const smtpPass = process.env.SMTP_PASS?.trim();
      const smtpPort = Number(process.env.SMTP_PORT || 587);
      const smtpSecure =
        String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || smtpPort === 465;

      if (smtpHost && smtpUser && smtpPass) {
        try {
          const transporter = nodemailer.createTransport({
            host: smtpHost,
            port: Number.isFinite(smtpPort) ? smtpPort : 587,
            secure: smtpSecure,
            auth: {
              user: smtpUser,
              pass: smtpPass,
            },
            connectionTimeout: 10_000,
            greetingTimeout: 10_000,
            socketTimeout: 12_000,
          });
          const info = await transporter.sendMail({
            from: normalizeFromAddress(process.env.SMTP_FROM, smtpUser),
            to: msg.to,
            subject,
            text,
            html,
          });
          logServerEvent('account_otp_email_sent', {
            provider: 'smtp',
            purpose: msg.purpose,
            to: maskedTo,
            messageId: info.messageId || null,
          });
          return { provider: 'smtp', messageId: info.messageId };
        } catch (err: any) {
          logServerError('account_otp_smtp_error', err, { purpose: msg.purpose, to: maskedTo });
          throw new EmailDeliveryError(
            'EMAIL_SEND_FAILED',
            `Không thể gửi email OTP qua SMTP: ${err?.message || 'Lỗi kết nối SMTP.'}`,
            502
          );
        }
      }

      // 3. Fail closed: never allow unverified OTP bypass when no email provider is configured
      throw new EmailDeliveryError(
        'EMAIL_PROVIDER_NOT_CONFIGURED',
        'Máy chủ chưa cấu hình dịch vụ gửi email OTP (cần RESEND_API_KEY hoặc SMTP_HOST/SMTP_USER/SMTP_PASS).',
        503
      );
    },
  };
}
