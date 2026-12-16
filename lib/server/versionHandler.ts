export interface VersionHandlerResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

const DEFAULT_APP_VERSION = '27.0';
const DEFAULT_BUILD_GENERATION = 'C26';

function sanitizeCountryCode(raw?: string): string {
  const cleaned = (raw || 'vn')
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .slice(0, 2);
  return cleaned.length === 2 ? cleaned : 'vn';
}

function getBuildGenerationFromVersion(version: string): string {
  const trimmed = (version || DEFAULT_APP_VERSION).trim();
  const major = trimmed.split('.')[0]?.replace(/[^0-9]/g, '') || '27';
  const envGen = (process.env.TAMI_BUILD_GENERATION || '').trim();
  if (/^[A-Za-z0-9]{2,8}$/.test(envGen)) return envGen;
  return major === '27' ? DEFAULT_BUILD_GENERATION : `C${major}`;
}

export async function handleVersionRequest(req: {
  httpMethod: string;
}): Promise<VersionHandlerResult> {
  const method = (req.httpMethod || 'GET').toUpperCase();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
    Pragma: 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  };

  if (method === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }

  if (method !== 'GET' && method !== 'HEAD') {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({
        ok: false,
        error: 'METHOD_NOT_ALLOWED',
        message: 'Only GET requests are supported.',
      }),
    };
  }

  // Strictly expose ONLY non-secret deployment metadata from Vercel/runtime environment
  const isVercel = process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
  const rawVercelEnv = (process.env.VERCEL_ENV || '').trim().toLowerCase();
  const channel: 'production' | 'preview' | 'development' | 'local' =
    rawVercelEnv === 'production'
      ? 'production'
      : rawVercelEnv === 'preview'
        ? 'preview'
        : rawVercelEnv === 'development'
          ? 'development'
          : isVercel
            ? 'preview'
            : 'local';

  const appVersion =
    (process.env.TAMI_APP_VERSION || DEFAULT_APP_VERSION).trim() || DEFAULT_APP_VERSION;
  const buildGeneration = getBuildGenerationFromVersion(appVersion);
  const defaultCountry = sanitizeCountryCode(
    process.env.TAMI_REGION_CODE || process.env.VITE_TAMI_COUNTRY_CODE || 'vn'
  );

  // Only allow Production deployments (or verified non-Vercel self-hosted server) to advertise releases.
  // Preview/Development deployments must never trigger update notifications for Production clients.
  const isProductionDeployment = channel === 'production';

  const commitSha = (process.env.VERCEL_GIT_COMMIT_SHA || '').trim() || null;
  const deploymentId = (process.env.VERCEL_DEPLOYMENT_ID || '').trim() || null;

  const payload = {
    ok: true,
    osName: 'TamiOS',
    version: appVersion,
    buildGeneration,
    defaultCountry,
    buildIdTemplate: `${buildGeneration}-${appVersion.split('.')[0] || '27'}T${appVersion}`,
    channel,
    isProductionDeployment,
    deploymentId: isProductionDeployment ? deploymentId : null,
    commitSha: isProductionDeployment ? commitSha : null,
    serverTimeMs: Date.now(),
  };

  return {
    statusCode: 200,
    headers,
    body: method === 'HEAD' ? '' : JSON.stringify(payload),
  };
}
