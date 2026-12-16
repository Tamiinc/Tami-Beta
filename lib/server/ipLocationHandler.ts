export interface IpLocationResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export interface IpLocationPayload {
  ok: boolean;
  ip: string;
  city: string | null;
  region: string | null;
  country: string | null;
  countryCode: string | null;
  isp: string | null;
  timezone: string | null;
  latitude: number | null;
  longitude: number | null;
  source: 'vercel_edge' | 'ipwhois' | 'ipapi' | 'fallback';
  checkedAtMs: number;
}

function getHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      if (Array.isArray(v)) return String(v[0] || '');
      return String(v || '');
    }
  }
  return '';
}

function extractClientIp(
  headers: Record<string, string | string[] | undefined>,
  rawClientIp?: string | null
): string {
  const candidates = [
    getHeader(headers, 'x-vercel-forwarded-for'),
    getHeader(headers, 'x-forwarded-for'),
    getHeader(headers, 'x-real-ip'),
    getHeader(headers, 'cf-connecting-ip'),
    rawClientIp || '',
  ];

  for (const candidate of candidates) {
    const first = candidate.split(',')[0]?.trim() || '';
    if (!first) continue;
    const stripped = first.startsWith('::ffff:') ? first.slice(7) : first;
    if (stripped) return stripped;
  }
  return '';
}

function isPrivateOrLocalIp(ip: string): boolean {
  if (!ip) return true;
  if (
    ip === '127.0.0.1' ||
    ip === '::1' ||
    ip === 'localhost' ||
    ip === '0.0.0.0' ||
    ip.startsWith('10.') ||
    ip.startsWith('192.168.') ||
    ip.startsWith('fc') ||
    ip.startsWith('fd') ||
    ip.startsWith('fe80:')
  ) {
    return true;
  }
  if (ip.startsWith('172.')) {
    const second = Number(ip.split('.')[1] || 0);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function safeDecode(value: string): string | null {
  if (!value) return null;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export async function handleIpLocationRequest(req: {
  httpMethod: string;
  headers: Record<string, string | string[] | undefined>;
  clientIp?: string | null;
}): Promise<IpLocationResult> {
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
      }),
    };
  }

  const clientIp = extractClientIp(req.headers, req.clientIp);
  const vercelCity = safeDecode(getHeader(req.headers, 'x-vercel-ip-city'));
  const vercelRegion = safeDecode(getHeader(req.headers, 'x-vercel-ip-country-region'));
  const vercelCountryCode = getHeader(req.headers, 'x-vercel-ip-country').trim().toUpperCase() || null;
  const vercelTimezone = safeDecode(getHeader(req.headers, 'x-vercel-ip-timezone'));
  const vercelLatRaw = Number(getHeader(req.headers, 'x-vercel-ip-latitude'));
  const vercelLonRaw = Number(getHeader(req.headers, 'x-vercel-ip-longitude'));

  if (vercelCity && vercelCountryCode && !isPrivateOrLocalIp(clientIp)) {
    const payload: IpLocationPayload = {
      ok: true,
      ip: clientIp,
      city: vercelCity,
      region: vercelRegion,
      country: vercelCountryCode === 'VN' ? 'Vietnam' : vercelCountryCode,
      countryCode: vercelCountryCode,
      isp: null,
      timezone: vercelTimezone,
      latitude: Number.isFinite(vercelLatRaw) ? vercelLatRaw : null,
      longitude: Number.isFinite(vercelLonRaw) ? vercelLonRaw : null,
      source: 'vercel_edge',
      checkedAtMs: Date.now(),
    };
    return {
      statusCode: 200,
      headers,
      body: method === 'HEAD' ? '' : JSON.stringify(payload),
    };
  }

  // Query ipwho.is (supports lookup by explicit public IP or caller outbound IP when running locally)
  const targetSegment = !isPrivateOrLocalIp(clientIp) ? encodeURIComponent(clientIp) : '';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const resp = await fetch(`https://ipwho.is/${targetSegment}`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (resp.ok) {
      const data = (await resp.json()) as Record<string, any>;
      if (data && data.success !== false && (data.ip || clientIp)) {
        const countryCode =
          typeof data.country_code === 'string'
            ? data.country_code.trim().toUpperCase()
            : vercelCountryCode;
        const payload: IpLocationPayload = {
          ok: true,
          ip: String(data.ip || clientIp || '0.0.0.0'),
          city: typeof data.city === 'string' && data.city ? data.city : vercelCity,
          region: typeof data.region === 'string' && data.region ? data.region : vercelRegion,
          country: typeof data.country === 'string' && data.country ? data.country : null,
          countryCode: countryCode || null,
          isp:
            typeof data.connection?.isp === 'string' && data.connection.isp
              ? data.connection.isp
              : typeof data.connection?.org === 'string'
                ? data.connection.org
                : null,
          timezone:
            typeof data.timezone?.id === 'string' && data.timezone.id
              ? data.timezone.id
              : vercelTimezone,
          latitude: typeof data.latitude === 'number' ? data.latitude : null,
          longitude: typeof data.longitude === 'number' ? data.longitude : null,
          source: 'ipwhois',
          checkedAtMs: Date.now(),
        };
        return {
          statusCode: 200,
          headers,
          body: method === 'HEAD' ? '' : JSON.stringify(payload),
        };
      }
    }
  } catch {
    // Fall through to secondary geo provider / safe fallback
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const url = !isPrivateOrLocalIp(clientIp)
      ? `https://ipapi.co/${encodeURIComponent(clientIp)}/json/`
      : 'https://ipapi.co/json/';
    const resp = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'TamiChat/27.0' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (resp.ok) {
      const data = (await resp.json()) as Record<string, any>;
      if (data && !data.error && (data.ip || clientIp)) {
        const payload: IpLocationPayload = {
          ok: true,
          ip: String(data.ip || clientIp || '0.0.0.0'),
          city: typeof data.city === 'string' ? data.city : vercelCity,
          region: typeof data.region === 'string' ? data.region : vercelRegion,
          country: typeof data.country_name === 'string' ? data.country_name : null,
          countryCode:
            typeof data.country_code === 'string'
              ? data.country_code.trim().toUpperCase()
              : vercelCountryCode,
          isp: typeof data.org === 'string' ? data.org : null,
          timezone: typeof data.timezone === 'string' ? data.timezone : vercelTimezone,
          latitude: typeof data.latitude === 'number' ? data.latitude : null,
          longitude: typeof data.longitude === 'number' ? data.longitude : null,
          source: 'ipapi',
          checkedAtMs: Date.now(),
        };
        return {
          statusCode: 200,
          headers,
          body: method === 'HEAD' ? '' : JSON.stringify(payload),
        };
      }
    }
  } catch {
    // Fall through to graceful edge/fallback payload
  }

  const fallbackPayload: IpLocationPayload = {
    ok: true,
    ip: clientIp || '127.0.0.1',
    city: vercelCity,
    region: vercelRegion,
    country: vercelCountryCode === 'VN' ? 'Việt Nam' : vercelCountryCode,
    countryCode: vercelCountryCode,
    isp: null,
    timezone: vercelTimezone,
    latitude: Number.isFinite(vercelLatRaw) ? vercelLatRaw : null,
    longitude: Number.isFinite(vercelLonRaw) ? vercelLonRaw : null,
    source: vercelCountryCode ? 'vercel_edge' : 'fallback',
    checkedAtMs: Date.now(),
  };

  return {
    statusCode: 200,
    headers,
    body: method === 'HEAD' ? '' : JSON.stringify(fallbackPayload),
  };
}
