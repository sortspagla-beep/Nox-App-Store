const express = require('express');
const { createRateLimiter } = require('./middleware');

/**
 * Inspect magic bytes to confirm actual image format (PNG, JPEG, WEBP, GIF).
 * @param {Buffer} buf
 * @returns {{ ext: string, mime: string } | null}
 */
function detectImageFormat(buf) {
  if (!buf || buf.length < 12) return null;
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return { ext: 'gif', mime: 'image/gif' };
  }
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

function isValidHttpUrl(raw) {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function normalizeImageHttpProtocol(raw) {
  const trimmed = String(raw || '').trim();
  if (trimmed.startsWith('http://i.ibb.co/')) {
    return `https://${trimmed.slice('http://'.length)}`;
  }
  return trimmed;
}

async function resolveImgbbDirectUrl(raw) {
  const trimmed = normalizeImageHttpProtocol(raw);
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }

  const host = parsed.hostname.toLowerCase();
  const isViewerHost =
    host === 'ibb.co' ||
    host === 'www.ibb.co' ||
    host === 'ibb.co.com' ||
    host === 'www.ibb.co.com';

  if (!isViewerHost || !parsed.pathname || parsed.pathname === '/') {
    return trimmed;
  }

  try {
    const resp = await fetch(parsed.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; NoxStudioStore/1.0)',
        Accept: 'text/html',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return trimmed;
    const html = await resp.text();
    const ogMatch =
      html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) ||
      html.match(/<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["']/i);
    const candidate = ogMatch?.[1]?.trim();
    if (candidate && isValidHttpUrl(candidate)) {
      return normalizeImageHttpProtocol(candidate);
    }
  } catch {
    // Fallback to original URL
  }
  return trimmed;
}

/**
 * @param {{ getImgbbApiKey: () => string }} deps
 */
function createImageUploadRouter({ getImgbbApiKey }) {
  const router = express.Router();
  const uploadLimiter = createRateLimiter('admin_upload', 30, 5 * 60 * 1000);
  const resolveLimiter = createRateLimiter('admin_resolve', 60, 5 * 60 * 1000);

  router.post('/resolve-image-url', resolveLimiter, async (req, res) => {
    try {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!isValidHttpUrl(rawUrl)) {
        res.status(400).json({ error: 'Valid image URL is required.' });
        return;
      }
      const url = await resolveImgbbDirectUrl(rawUrl);
      res.json({ url });
    } catch {
      res.status(500).json({ error: 'Failed to resolve image URL.' });
    }
  });

  router.post('/upload-image', uploadLimiter, async (req, res) => {
    try {
      const apiKey = typeof getImgbbApiKey === 'function'
        ? String(getImgbbApiKey() || '').trim().replace(/^["']|["']$/g, '')
        : '';
      if (!apiKey) {
        res.status(400).json({ error: 'IMGBB_API_KEY secret is not configured.' });
        return;
      }

      const rawImage = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64.trim() : '';
      const name = typeof req.body?.name === 'string'
        ? req.body.name.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60)
        : 'nox_asset';

      const base64Clean = rawImage.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
      if (!base64Clean || !/^[A-Za-z0-9+/=]+$/.test(base64Clean)) {
        res.status(400).json({ error: 'Invalid image payload. Allowed formats: PNG, JPEG, WEBP, GIF.' });
        return;
      }

      const imageBuffer = Buffer.from(base64Clean, 'base64');
      if (imageBuffer.length > 8 * 1024 * 1024) {
        res.status(413).json({ error: 'Image size exceeds 8 MB limit.' });
        return;
      }

      if (!detectImageFormat(imageBuffer)) {
        res.status(400).json({ error: 'Unsupported or corrupted image file. Use PNG, JPEG, WEBP, or GIF.' });
        return;
      }

      const form = new URLSearchParams();
      form.append('key', apiKey);
      form.append('image', base64Clean);
      if (name) form.append('name', name);

      const upstream = await fetch('https://api.imgbb.com/1/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        signal: AbortSignal.timeout(20000),
      });

      const payload = await upstream.json();
      const rawUploadedUrl =
        payload.data?.image?.url || payload.data?.url || payload.data?.display_url;

      if (!upstream.ok || !payload.success || !rawUploadedUrl) {
        res.status(502).json({ error: payload.error?.message || 'ImgBB upload failed.' });
        return;
      }

      const url = normalizeImageHttpProtocol(rawUploadedUrl);
      res.json({ url, storage: 'imgbb' });
    } catch (err) {
      console.error('Image upload error:', err);
      res.status(500).json({ error: 'Image upload failed.' });
    }
  });

  return router;
}

module.exports = { createImageUploadRouter, resolveImgbbDirectUrl };
