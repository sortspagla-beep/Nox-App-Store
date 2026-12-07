import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import { initializeApp, cert, getApps, type App as FirebaseAdminApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';

const PORT = 3000;
const PROJECT_ID = 'nox-2-a3244';
const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
const SESSION_COOKIE_NAME = '__session';
const SESSION_TTL_MS = 4 * 60 * 60 * 1000;

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

interface AppRecord {
  id: string;
  name: string;
  slug: string;
  iconUrl: string;
  shortDescription: string;
  fullDescription: string;
  category: string;
  screenshots: string[];
  externalUrl: string;
  version: string;
  featured: boolean;
  status: 'draft' | 'published';
  createdAt: string;
  updatedAt: string;
}

interface CategoryRecord {
  id: string;
  name: string;
  slug: string;
  description: string;
  order: number;
  createdAt: string;
  updatedAt: string;
}

interface StoreSettingsRecord {
  storeName: string;
  tagline: string;
  announcementText: string;
  supportEmail: string;
  primaryCtaLabel: string;
  maintenanceMode: boolean;
  featuredLimit: number;
  updatedAt: string;
}

interface SessionPayload {
  jti: string;
  uid: string;
  email: string;
  name: string;
  picture: string;
  iat: number;
  exp: number;
}

// ---------- Firebase Admin Initialization (Application Default Credentials) ----------
function getAdminApp(): FirebaseAdminApp {
  if (getApps().length === 0) {
    const saRaw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (saRaw && saRaw.trim().startsWith('{')) {
      return initializeApp({
        credential: cert(JSON.parse(saRaw)),
        projectId: PROJECT_ID,
      });
    }
    return initializeApp({
      projectId: PROJECT_ID,
    });
  }
  return getApps()[0];
}

const adminApp = getAdminApp();
const adminDb: Firestore = getFirestore(adminApp);
const adminAuth: Auth = getAuth(adminApp);

function isAllowedAdminEmail(email: string | undefined): boolean {
  if (!email) return false;
  const raw = process.env.ADMIN_ALLOWED_EMAILS?.trim() || 'sortspagla@gmail.com';
  const allowed = raw
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(email.trim().toLowerCase());
}

// ---------- Session & CSRF Helpers ----------
function signSessionToken(payload: SessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string | undefined): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!payload.jti || !payload.uid || !payload.exp || Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function deriveCsrfToken(sessionJti: string): string {
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`csrf:${sessionJti}`)
    .digest('base64url');
}

function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
    maxAge: SESSION_TTL_MS,
  });
}

function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
  });
}

// ---------- Rate Limiting ----------
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function rateLimit(keyPrefix: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);

    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    if (bucket.count >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Too many requests. Try again in ${retryAfterSec} seconds.`,
      });
      return;
    }

    bucket.count += 1;
    next();
  };
}

// ---------- Origin, Header & Session Verification ----------
function verifyOrigin(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  const forwardedHost = req.get('x-forwarded-host');
  const host = (forwardedHost || req.get('host') || '').split(',')[0].trim();
  const origin = req.get('origin');
  const referer = req.get('referer');

  let sourceHost = '';
  if (origin) {
    try {
      sourceHost = new URL(origin).host;
    } catch {
      res.status(400).json({ error: 'Invalid request origin.' });
      return;
    }
  } else if (referer) {
    try {
      sourceHost = new URL(referer).host;
    } catch {
      res.status(400).json({ error: 'Invalid request referer.' });
      return;
    }
  }

  if (sourceHost && host && sourceHost !== host) {
    res.status(401).json({ error: 'Cross-origin mutation blocked.' });
    return;
  }

  if (req.get('x-requested-with') !== 'XMLHttpRequest') {
    res.status(400).json({ error: 'Missing required security header.' });
    return;
  }

  next();
}

function requireAdminSession(req: Request, res: Response, next: NextFunction): void {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  const session = verifySessionToken(token);
  if (!session || !session.uid) {
    clearSessionCookie(res);
    res.status(401).json({ error: 'Google sign-in required. Please sign in to continue.' });
    return;
  }

  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  const providedCsrf = req.get('x-csrf-token') || '';
  const expectedCsrf = deriveCsrfToken(session.jti);
  const a = Buffer.from(providedCsrf);
  const b = Buffer.from(expectedCsrf);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(401).json({ error: 'Invalid or missing CSRF token.' });
    return;
  }

  next();
}

// ---------- Validation Helpers ----------
function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function isValidHttpUrl(raw: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function isValidImageUrl(raw: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (/^\/uploads\/[a-f0-9-]+\.(png|jpg|webp|gif)$/i.test(trimmed)) {
    return true;
  }
  return isValidHttpUrl(trimmed);
}

function normalizeImageHttpProtocol(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('http://i.ibb.co/')) {
    return `https://${trimmed.slice('http://'.length)}`;
  }
  return trimmed;
}

async function resolveImgbbDirectUrl(raw: string): Promise<string> {
  const trimmed = normalizeImageHttpProtocol(raw);
  let parsed: URL;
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
    // Keep original URL if ImgBB viewer page resolution fails
  }
  return trimmed;
}

function detectImageFormat(buf: Buffer): { ext: 'png' | 'jpg' | 'webp' | 'gif'; mime: string } | null {
  if (buf.length < 12) return null;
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

function validateAppInput(body: Record<string, unknown>): {
  valid: boolean;
  error?: string;
  data?: Omit<AppRecord, 'id' | 'createdAt' | 'updatedAt'>;
} {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const rawSlug = typeof body.slug === 'string' ? body.slug.trim() : '';
  const slug = slugify(rawSlug || name);
  const iconUrl = typeof body.iconUrl === 'string' ? body.iconUrl.trim() : '';
  const shortDescription = typeof body.shortDescription === 'string' ? body.shortDescription.trim() : '';
  const fullDescription = typeof body.fullDescription === 'string' ? body.fullDescription.trim() : '';
  const category = typeof body.category === 'string' ? body.category.trim() : '';
  const externalUrl = typeof body.externalUrl === 'string' ? body.externalUrl.trim() : '';
  const version = typeof body.version === 'string' ? body.version.trim() : '';
  const featured = Boolean(body.featured);
  const status = body.status === 'published' ? 'published' : 'draft';

  const rawScreenshots = Array.isArray(body.screenshots) ? body.screenshots : [];
  const screenshots = rawScreenshots
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());

  if (name.length < 2 || name.length > 100) {
    return { valid: false, error: 'Application Name must be between 2 and 100 characters.' };
  }
  if (!slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    return { valid: false, error: 'Slug must contain lowercase letters, numbers, and hyphens only.' };
  }
  if (!isValidImageUrl(iconUrl)) {
    return { valid: false, error: 'A valid Application Icon image or URL is required.' };
  }
  if (shortDescription.length < 5 || shortDescription.length > 220) {
    return { valid: false, error: 'Short Description must be between 5 and 220 characters.' };
  }
  if (fullDescription.length < 10 || fullDescription.length > 8000) {
    return { valid: false, error: 'Full Description must be between 10 and 8000 characters.' };
  }
  if (!category) {
    return { valid: false, error: 'Category is required.' };
  }
  if (screenshots.length > 12 || screenshots.some((s) => !isValidImageUrl(s))) {
    return { valid: false, error: 'All screenshots must be valid uploaded images or http(s) URLs (maximum 12).' };
  }
  if (!isValidHttpUrl(externalUrl)) {
    return { valid: false, error: 'A valid External Download / Access URL is required.' };
  }
  if (version.length < 1 || version.length > 32) {
    return { valid: false, error: 'Version is required (max 32 characters).' };
  }

  return {
    valid: true,
    data: {
      name,
      slug,
      iconUrl,
      shortDescription,
      fullDescription,
      category,
      screenshots,
      externalUrl,
      version,
      featured,
      status,
    },
  };
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (val && typeof (val as { toDate?: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

function mapAppDoc(id: string, data: Record<string, unknown>): AppRecord {
  return {
    id,
    name: String(data.name || ''),
    slug: String(data.slug || id),
    iconUrl: String(data.iconUrl || ''),
    shortDescription: String(data.shortDescription || ''),
    fullDescription: String(data.fullDescription || ''),
    category: String(data.category || ''),
    screenshots: Array.isArray(data.screenshots) ? data.screenshots.map(String) : [],
    externalUrl: String(data.externalUrl || ''),
    version: String(data.version || '1.0.0'),
    featured: Boolean(data.featured),
    status: data.status === 'published' ? 'published' : 'draft',
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt || data.createdAt),
  };
}

function handleFirestoreError(res: Response, err: unknown, fallbackMsg: string): void {
  const message = (err as Error)?.message || '';
  if (
    message.includes('Could not load the default credentials') ||
    message.includes('PERMISSION_DENIED') ||
    message.includes('UNAUTHENTICATED')
  ) {
    res.status(500).json({
      error:
        'Firestore Admin permission denied for project nox-2-a3244 in this preview container. Add FIREBASE_SERVICE_ACCOUNT in Secrets or deploy Cloud Functions to nox-2-a3244.',
    });
    return;
  }
  res.status(500).json({ error: fallbackMsg });
}

// ---------- Data Access Layer (100% Real Firestore, Zero Mock Fallback) ----------
async function listApps(): Promise<AppRecord[]> {
  const snap = await adminDb.collection('apps').get();
  return snap.docs
    .map((d) => mapAppDoc(d.id, d.data()))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

async function listCategories(): Promise<CategoryRecord[]> {
  const snap = await adminDb.collection('categories').get();
  return snap.docs
    .map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: String(data.name || ''),
        slug: String(data.slug || d.id),
        description: String(data.description || ''),
        order: Number(data.order || 0),
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt || data.createdAt),
      };
    })
    .sort((a, b) => a.order - b.order);
}

async function getStoreSettings(): Promise<StoreSettingsRecord> {
  const doc = await adminDb.collection('storeSettings').doc('public').get();
  const data = doc.exists ? doc.data()! : {};
  return {
    storeName: String(data.storeName || 'Nox Studio Store'),
    tagline: String(data.tagline || ''),
    announcementText: String(data.announcementText || ''),
    supportEmail: String(data.supportEmail || ''),
    primaryCtaLabel: String(data.primaryCtaLabel || 'Get App'),
    maintenanceMode: Boolean(data.maintenanceMode),
    featuredLimit: Number(data.featuredLimit || 6),
    updatedAt: toIsoString(data.updatedAt),
  };
}

// ---------- Server Bootstrap ----------
async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(cookieParser());
  app.use(express.json({ limit: '12mb' }));
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    next();
  });
  app.use('/api', verifyOrigin);

  // ---- Google Auth Session Exchange & Logout ----
  app.get('/api/admin/session', (req: Request, res: Response) => {
    const existing = verifySessionToken(req.cookies?.[SESSION_COOKIE_NAME]);
    if (existing && existing.uid) {
      res.json({
        authenticated: true,
        user: {
          uid: existing.uid,
          email: existing.email,
          name: existing.name,
          picture: existing.picture,
        },
        csrfToken: deriveCsrfToken(existing.jti),
        expiresAt: existing.exp,
      });
      return;
    }

    res.json({
      authenticated: false,
      user: null,
      csrfToken: null,
    });
  });

  app.post(
    '/api/admin/session',
    rateLimit('auth', 20, 15 * 60 * 1000),
    async (req: Request, res: Response) => {
      try {
        const authHeader = req.get('authorization') || '';
        const bearerToken = authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : '';
        const bodyToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
        const idToken = bodyToken || bearerToken;

        if (!idToken) {
          res.status(401).json({ error: 'Google ID token is required.' });
          return;
        }

        const decoded = await adminAuth.verifyIdToken(idToken);
        if (!isAllowedAdminEmail(decoded.email)) {
          clearSessionCookie(res);
          res.status(401).json({
            error: 'This Google account is not authorized to access Nox Studio Control.',
          });
          return;
        }

        const now = Date.now();
        const payload: SessionPayload = {
          jti: crypto.randomUUID(),
          uid: decoded.uid,
          email: String(decoded.email || ''),
          name: String(decoded.name || decoded.email || 'Admin User'),
          picture: String(decoded.picture || ''),
          iat: now,
          exp: now + SESSION_TTL_MS,
        };
        const token = signSessionToken(payload);
        setSessionCookie(res, token);
        res.json({
          authenticated: true,
          user: {
            uid: payload.uid,
            email: payload.email,
            name: payload.name,
            picture: payload.picture,
          },
          csrfToken: deriveCsrfToken(payload.jti),
          expiresAt: payload.exp,
        });
      } catch {
        clearSessionCookie(res);
        res.status(401).json({
          error: 'Invalid or expired Google sign-in token. Please sign in again.',
        });
      }
    }
  );

  app.post('/api/admin/logout', (_req: Request, res: Response) => {
    clearSessionCookie(res);
    res.json({ loggedOut: true });
  });

  app.use('/api/admin', requireAdminSession);

  // ---- Applications CRUD (Real Firestore `apps` collection) ----
  app.get('/api/admin/apps', async (_req: Request, res: Response) => {
    try {
      const apps = await listApps();
      res.json({ apps });
    } catch (err) {
      handleFirestoreError(res, err, 'Failed to load applications from Firestore.');
    }
  });

  app.post(
    '/api/admin/apps',
    rateLimit('write', 60, 60 * 1000),
    async (req: Request, res: Response) => {
      try {
        const validation = validateAppInput(req.body || {});
        if (!validation.valid || !validation.data) {
          res.status(400).json({ error: validation.error });
          return;
        }

        const dup = await adminDb
          .collection('apps')
          .where('slug', '==', validation.data.slug)
          .limit(1)
          .get();
        if (!dup.empty) {
          res.status(409).json({
            error: `An application with slug "${validation.data.slug}" already exists.`,
          });
          return;
        }

        const resolvedIconUrl = await resolveImgbbDirectUrl(validation.data.iconUrl);
        const resolvedScreenshots = await Promise.all(
          validation.data.screenshots.map((s) => resolveImgbbDirectUrl(s))
        );
        const normalizedAppData = {
          ...validation.data,
          iconUrl: resolvedIconUrl,
          screenshots: resolvedScreenshots,
        };

        const docRef = adminDb.collection('apps').doc();
        await docRef.set({
          ...normalizedAppData,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        const savedSnap = await docRef.get();
        res.status(201).json({
          app: mapAppDoc(docRef.id, savedSnap.data() || normalizedAppData),
        });
      } catch (err) {
        handleFirestoreError(res, err, 'Failed to save application to Firestore.');
      }
    }
  );

  app.put(
    '/api/admin/apps/:id',
    rateLimit('write', 60, 60 * 1000),
    async (req: Request, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        if (!id) {
          res.status(400).json({ error: 'Application ID is required.' });
          return;
        }

        const validation = validateAppInput(req.body || {});
        if (!validation.valid || !validation.data) {
          res.status(400).json({ error: validation.error });
          return;
        }

        const docRef = adminDb.collection('apps').doc(id);
        const snap = await docRef.get();
        if (!snap.exists) {
          res.status(404).json({ error: 'Application not found.' });
          return;
        }

        const dup = await adminDb
          .collection('apps')
          .where('slug', '==', validation.data.slug)
          .limit(2)
          .get();
        if (dup.docs.some((d) => d.id !== id)) {
          res.status(409).json({
            error: `Another application already uses slug "${validation.data.slug}".`,
          });
          return;
        }

        const resolvedIconUrl = await resolveImgbbDirectUrl(validation.data.iconUrl);
        const resolvedScreenshots = await Promise.all(
          validation.data.screenshots.map((s) => resolveImgbbDirectUrl(s))
        );
        const normalizedAppData = {
          ...validation.data,
          iconUrl: resolvedIconUrl,
          screenshots: resolvedScreenshots,
        };

        await docRef.update({
          ...normalizedAppData,
          updatedAt: FieldValue.serverTimestamp(),
        });

        const updatedSnap = await docRef.get();
        res.json({
          app: mapAppDoc(id, updatedSnap.data() || normalizedAppData),
        });
      } catch (err) {
        handleFirestoreError(res, err, 'Failed to update application in Firestore.');
      }
    }
  );

  app.patch(
    '/api/admin/apps/:id/status',
    rateLimit('write', 60, 60 * 1000),
    async (req: Request, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        const status = req.body?.status;
        if (status !== 'draft' && status !== 'published') {
          res.status(400).json({ error: 'Status must be "draft" or "published".' });
          return;
        }

        const docRef = adminDb.collection('apps').doc(id);
        const snap = await docRef.get();
        if (!snap.exists) {
          res.status(404).json({ error: 'Application not found.' });
          return;
        }

        await docRef.update({
          status,
          updatedAt: FieldValue.serverTimestamp(),
        });
        const updatedSnap = await docRef.get();
        res.json({
          id,
          status,
          updatedAt: toIsoString(updatedSnap.data()?.updatedAt),
        });
      } catch (err) {
        handleFirestoreError(res, err, 'Failed to update publication status in Firestore.');
      }
    }
  );

  app.patch(
    '/api/admin/apps/:id/featured',
    rateLimit('write', 60, 60 * 1000),
    async (req: Request, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        if (typeof req.body?.featured !== 'boolean') {
          res.status(400).json({ error: 'featured must be a boolean.' });
          return;
        }
        const featured = req.body.featured;

        const docRef = adminDb.collection('apps').doc(id);
        const snap = await docRef.get();
        if (!snap.exists) {
          res.status(404).json({ error: 'Application not found.' });
          return;
        }

        await docRef.update({
          featured,
          updatedAt: FieldValue.serverTimestamp(),
        });
        const updatedSnap = await docRef.get();
        res.json({
          id,
          featured,
          updatedAt: toIsoString(updatedSnap.data()?.updatedAt),
        });
      } catch (err) {
        handleFirestoreError(res, err, 'Failed to update featured status in Firestore.');
      }
    }
  );

  app.delete(
    '/api/admin/apps/:id',
    rateLimit('write', 40, 60 * 1000),
    async (req: Request, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        const docRef = adminDb.collection('apps').doc(id);
        const snap = await docRef.get();
        if (!snap.exists) {
          res.status(404).json({ error: 'Application not found.' });
          return;
        }
        await docRef.delete();
        res.json({ deleted: true, id });
      } catch (err) {
        handleFirestoreError(res, err, 'Failed to delete application from Firestore.');
      }
    }
  );

  // ---- Categories CRUD ----
  app.get('/api/admin/categories', async (_req: Request, res: Response) => {
    try {
      const categories = await listCategories();
      res.json({ categories });
    } catch (err) {
      handleFirestoreError(res, err, 'Failed to load categories from Firestore.');
    }
  });

  app.post(
    '/api/admin/categories',
    rateLimit('write', 40, 60 * 1000),
    async (req: Request, res: Response) => {
      try {
        const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
        const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
        const order = Number.isFinite(Number(req.body?.order)) ? Number(req.body.order) : 0;
        const slug = slugify(typeof req.body?.slug === 'string' && req.body.slug.trim() ? req.body.slug : name);

        if (name.length < 2 || name.length > 50 || !slug) {
          res.status(400).json({ error: 'Valid category name and slug are required.' });
          return;
        }

        const existing = await listCategories();
        if (existing.some((c) => c.slug === slug || c.name.toLowerCase() === name.toLowerCase())) {
          res.status(409).json({ error: 'A category with that name or slug already exists.' });
          return;
        }

        const docRef = adminDb.collection('categories').doc();
        await docRef.set({
          name,
          slug,
          description,
          order,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
        const savedSnap = await docRef.get();
        const data = savedSnap.data() || {};
        res.status(201).json({
          category: {
            id: docRef.id,
            name,
            slug,
            description,
            order,
            createdAt: toIsoString(data.createdAt),
            updatedAt: toIsoString(data.updatedAt),
          },
        });
      } catch (err) {
        handleFirestoreError(res, err, 'Failed to create category in Firestore.');
      }
    }
  );

  app.put(
    '/api/admin/categories/:id',
    rateLimit('write', 40, 60 * 1000),
    async (req: Request, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
        const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
        const order = Number.isFinite(Number(req.body?.order)) ? Number(req.body.order) : 0;
        const slug = slugify(typeof req.body?.slug === 'string' && req.body.slug.trim() ? req.body.slug : name);

        if (name.length < 2 || name.length > 50 || !slug) {
          res.status(400).json({ error: 'Valid category name and slug are required.' });
          return;
        }

        const docRef = adminDb.collection('categories').doc(id);
        const snap = await docRef.get();
        if (!snap.exists) {
          res.status(404).json({ error: 'Category not found.' });
          return;
        }

        const existing = await listCategories();
        if (existing.some((c) => c.id !== id && (c.slug === slug || c.name.toLowerCase() === name.toLowerCase()))) {
          res.status(409).json({ error: 'Another category already uses that name or slug.' });
          return;
        }

        await docRef.update({
          name,
          slug,
          description,
          order,
          updatedAt: FieldValue.serverTimestamp(),
        });
        const updatedSnap = await docRef.get();
        const data = updatedSnap.data() || {};
        res.json({
          category: {
            id,
            name,
            slug,
            description,
            order,
            createdAt: toIsoString(data.createdAt),
            updatedAt: toIsoString(data.updatedAt),
          },
        });
      } catch (err) {
        handleFirestoreError(res, err, 'Failed to update category in Firestore.');
      }
    }
  );

  app.delete(
    '/api/admin/categories/:id',
    rateLimit('write', 40, 60 * 1000),
    async (req: Request, res: Response) => {
      try {
        const id = String(req.params.id || '').trim();
        const docRef = adminDb.collection('categories').doc(id);
        const snap = await docRef.get();
        if (!snap.exists) {
          res.status(404).json({ error: 'Category not found.' });
          return;
        }
        await docRef.delete();
        res.json({ deleted: true, id });
      } catch (err) {
        handleFirestoreError(res, err, 'Failed to delete category from Firestore.');
      }
    }
  );

  // ---- Store Settings ----
  app.get('/api/admin/settings', async (_req: Request, res: Response) => {
    try {
      const settings = await getStoreSettings();
      res.json({ settings });
    } catch (err) {
      handleFirestoreError(res, err, 'Failed to load store settings from Firestore.');
    }
  });

  app.put(
    '/api/admin/settings',
    rateLimit('write', 30, 60 * 1000),
    async (req: Request, res: Response) => {
      try {
        const storeName = typeof req.body?.storeName === 'string' ? req.body.storeName.trim() : '';
        const tagline = typeof req.body?.tagline === 'string' ? req.body.tagline.trim() : '';
        const announcementText = typeof req.body?.announcementText === 'string' ? req.body.announcementText.trim() : '';
        const supportEmail = typeof req.body?.supportEmail === 'string' ? req.body.supportEmail.trim() : '';
        const primaryCtaLabel = typeof req.body?.primaryCtaLabel === 'string' ? req.body.primaryCtaLabel.trim() : 'Get App';
        const maintenanceMode = Boolean(req.body?.maintenanceMode);
        const featuredLimit = Math.min(24, Math.max(1, Number(req.body?.featuredLimit) || 6));

        if (storeName.length < 2 || storeName.length > 80) {
          res.status(400).json({ error: 'Store name must be between 2 and 80 characters.' });
          return;
        }
        if (supportEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail)) {
          res.status(400).json({ error: 'Support email must be a valid email address.' });
          return;
        }

        const docRef = adminDb.collection('storeSettings').doc('public');
        await docRef.set(
          {
            storeName,
            tagline,
            announcementText,
            supportEmail,
            primaryCtaLabel,
            maintenanceMode,
            featuredLimit,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
        const saved = await getStoreSettings();
        res.json({ settings: saved });
      } catch (err) {
        handleFirestoreError(res, err, 'Failed to save store settings to Firestore.');
      }
    }
  );

  // ---- ImgBB / Local Preview Upload ----
  app.get('/uploads/:filename', (req: Request, res: Response) => {
    const filename = path.basename(String(req.params.filename || ''));
    const match = filename.match(/^[a-f0-9-]+\.(png|jpg|webp|gif)$/i);
    if (!match) {
      res.status(404).end();
      return;
    }
    const resolved = path.resolve(UPLOADS_DIR, filename);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).end();
      return;
    }
    const ext = match[1].toLowerCase();
    const mimeMap: Record<string, string> = {
      png: 'image/png',
      jpg: 'image/jpeg',
      webp: 'image/webp',
      gif: 'image/gif',
    };
    res.setHeader('Content-Type', mimeMap[ext] || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(resolved);
  });

  app.post(
    '/api/admin/resolve-image-url',
    rateLimit('resolve', 60, 5 * 60 * 1000),
    async (req: Request, res: Response) => {
      try {
        const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
        if (!isValidHttpUrl(rawUrl)) {
          res.status(400).json({ error: 'Valid image URL is required.' });
          return;
        }
        const resolvedUrl = await resolveImgbbDirectUrl(rawUrl);
        res.json({ url: resolvedUrl });
      } catch {
        res.status(500).json({ error: 'Failed to resolve image URL.' });
      }
    }
  );

  app.post(
    '/api/admin/upload-image',
    rateLimit('upload', 30, 5 * 60 * 1000),
    async (req: Request, res: Response) => {
      try {
        const rawImage = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64.trim() : '';
        const name = typeof req.body?.name === 'string'
          ? req.body.name.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60)
          : 'nox_asset';

        const base64Clean = rawImage.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
        if (!base64Clean || !/^[A-Za-z0-9+/=]+$/.test(base64Clean)) {
          res.status(400).json({ error: 'Invalid image payload. Supported formats: PNG, JPEG, WEBP, GIF.' });
          return;
        }

        const imageBuffer = Buffer.from(base64Clean, 'base64');
        if (imageBuffer.length > 8 * 1024 * 1024) {
          res.status(413).json({ error: 'Image size exceeds the 8 MB limit.' });
          return;
        }

        const detected = detectImageFormat(imageBuffer);
        if (!detected) {
          res.status(400).json({ error: 'Unsupported or corrupted image file. Use PNG, JPEG, WEBP, or GIF.' });
          return;
        }

        const imgbbApiKey = (process.env.IMGBB_API_KEY || '').trim().replace(/^["']|["']$/g, '');
        if (!imgbbApiKey) {
          res.status(400).json({
            error:
              'IMGBB_API_KEY is not configured in Secrets. Add IMGBB_API_KEY in AI Studio Secrets to upload files directly to ImgBB, or paste an ImgBB/image URL.',
          });
          return;
        }

        const formBody = new URLSearchParams();
        formBody.append('key', imgbbApiKey);
        formBody.append('image', base64Clean);
        if (name) {
          formBody.append('name', name);
        }

        const upstream = await fetch('https://api.imgbb.com/1/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: formBody.toString(),
          signal: AbortSignal.timeout(20000),
        });

        const payload = (await upstream.json().catch(() => ({}))) as {
          success?: boolean;
          data?: { display_url?: string; url?: string; image?: { url?: string } };
          error?: { message?: string };
        };

        const rawUploadedUrl =
          payload.data?.image?.url || payload.data?.url || payload.data?.display_url;

        if (!upstream.ok || !payload.success || !rawUploadedUrl) {
          res.status(502).json({
            error: payload.error?.message || 'ImgBB upload failed.',
          });
          return;
        }

        const url = normalizeImageHttpProtocol(rawUploadedUrl);
        res.json({ url, storage: 'imgbb' });
      } catch {
        res.status(500).json({ error: 'Image upload request failed.' });
      }
    }
  );

  // Guarantee JSON responses for unknown /api routes and JSON parse errors (never HTML)
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use('/api', (err: { type?: string; status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    if (err && err.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload exceeds the 12 MB limit.' });
      return;
    }
    if (err && err.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    res.status(err?.status || 500).json({ error: 'Internal server error.' });
  });

  // ---- Vite Dev / Static Prod Serving ----
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Nox Studio Control server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Nox Studio Control server:', err);
  process.exit(1);
});
