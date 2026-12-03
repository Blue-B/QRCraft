const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_ICON_BYTES = 256 * 1024;
const ICON_HEADERS = {
  'Cache-Control': 'public, max-age=3600',
  'Content-Security-Policy': "default-src 'none'",
  'X-Content-Type-Options': 'nosniff',
};

function matchesDomain(domain: string, host: string) {
  return domain === host || domain.endsWith(`.${host}`);
}

async function readPng(response: Response) {
  if (
    !response.ok ||
    response.headers.get('content-type')?.toLowerCase() !== 'image/png' ||
    Number(response.headers.get('content-length')) > MAX_ICON_BYTES ||
    !response.body
  ) {
    await response.body?.cancel();
    return null;
  }

  const reader = response.body.getReader();
  const buffer = new Uint8Array(MAX_ICON_BYTES);
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (length + value.length > MAX_ICON_BYTES) {
        await reader.cancel();
        return null;
      }
      buffer.set(value, length);
      length += value.length;
    }
  } finally {
    reader.releaseLock();
  }

  if (length < PNG_SIGNATURE.length || !PNG_SIGNATURE.every((byte, i) => buffer[i] === byte)) {
    return null;
  }
  return buffer.subarray(0, length);
}

export async function GET(request: Request) {
  const domain = new URL(request.url).searchParams.get('domain_url')?.toLowerCase().replace(/\.$/, '');
  if (!domain || domain.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(domain)) {
    return new Response('A valid domain_url is required', { status: 400 });
  }

  if (matchesDomain(domain, 'youtube.com') || matchesDomain(domain, 'youtu.be')) {
    // 유튜브 고해상도 SVG 로고 직접 생성 (256x256 고해상도)
    const youtubeSvg = `<svg width="256" height="256" viewBox="0 0 256 256" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect width="256" height="256" rx="48" fill="#FF0000"/>
      <path d="M104 80L168 128L104 176V80Z" fill="white"/>
    </svg>`;

    return new Response(youtubeSvg, {
      headers: {
        ...ICON_HEADERS,
        'Content-Type': 'image/svg+xml',
        'x-logo-source': 'youtube-svg-hd',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache',
        'Expires': '0'
      }
    });
  }

  if (matchesDomain(domain, 'github.com')) {
    // GitHub 고해상도 SVG 로고 직접 생성
    const githubSvg = `
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
        <rect width="64" height="64" rx="12" fill="#24292e"/>
        <path d="M32 12c-11.046 0-20 8.954-20 20 0 8.837 5.739 16.347 13.708 18.986 1.002.184 1.367-.435 1.367-.968 0-.477-.018-1.74-.027-3.415-5.565 1.209-6.74-2.684-6.74-2.684-.912-2.316-2.226-2.932-2.226-2.932-1.819-1.244.138-1.218.138-1.218 2.012.142 3.07 2.066 3.07 2.066 1.788 3.064 4.688 2.179 5.832 1.666.18-1.296.699-2.179 1.271-2.681-4.448-.506-9.126-2.224-9.126-9.896 0-2.187.779-3.974 2.058-5.375-.206-.507-.892-2.547.196-5.309 0 0 1.679-.538 5.496 2.052a19.138 19.138 0 0 1 5.002-.672c1.697.008 3.408.229 5.002.672 3.816-2.59 5.494-2.052 5.494-2.052 1.089 2.762.403 4.802.197 5.309 1.281 1.401 2.056 3.188 2.056 5.375 0 7.689-4.685 9.384-9.148 9.88.719.62 1.359 1.845 1.359 3.719 0 2.684-.024 4.849-.024 5.508 0 .537.36 1.161 1.375.964C46.26 48.339 52 40.833 52 32c0-11.046-8.954-20-20-20z" fill="white"/>
      </svg>
    `;

    return new Response(githubSvg, {
      headers: {
        ...ICON_HEADERS,
        'Content-Type': 'image/svg+xml',
        'x-logo-source': 'github-svg-custom'
      }
    });
  }

  // Keep the request on the icon provider, including when it returns a redirect.
  const provider = new URL('https://t0.gstatic.com/faviconV2');
  provider.search = new URLSearchParams({
    client: 'SOCIAL',
    type: 'FAVICON',
    fallback_opts: 'TYPE,SIZE,URL',
    url: `https://${domain}`,
    size: '256',
  }).toString();

  try {
    const upstream = await fetch(provider, {
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    const icon = await readPng(upstream);
    if (icon) {
      return new Response(icon, {
        headers: {
          ...ICON_HEADERS,
          'Content-Type': 'image/png',
          'x-logo-source': 'google-favicons',
        },
      });
    }
  } catch {
    // Keep the QR generator's existing no-icon fallback when the provider is unavailable.
  }

  return new Response('Could not fetch favicon', { status: 404 });
}