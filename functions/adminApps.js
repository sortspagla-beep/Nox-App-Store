const express = require('express');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { resolveImgbbDirectUrl } = require('./imageUpload');

/**
 * @param {string} input
 * @returns {string}
 */
function slugify(input) {
  return String(input || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * @param {string} raw
 * @returns {boolean}
 */
function isValidHttpUrl(raw) {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * @param {unknown} val
 * @returns {string}
 */
function toIso(val) {
  if (val && typeof val.toDate === 'function') {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

/**
 * @param {string} id
 * @param {Record<string, unknown>} d
 */
function mapAppDoc(id, d) {
  return {
    id,
    name: String(d.name || ''),
    slug: String(d.slug || id),
    iconUrl: String(d.iconUrl || ''),
    shortDescription: String(d.shortDescription || ''),
    fullDescription: String(d.fullDescription || ''),
    category: String(d.category || ''),
    screenshots: Array.isArray(d.screenshots) ? d.screenshots.map(String) : [],
    externalUrl: String(d.externalUrl || ''),
    version: String(d.version || '1.0.0'),
    featured: Boolean(d.featured),
    status: d.status === 'published' ? 'published' : 'draft',
    createdAt: toIso(d.createdAt),
    updatedAt: toIso(d.updatedAt || d.createdAt),
  };
}

/**
 * @param {Record<string, unknown>} body
 */
function validateAppPayload(body) {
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

  const screenshots = Array.isArray(body.screenshots)
    ? body.screenshots.filter((s) => typeof s === 'string' && s.trim().length > 0).map((s) => s.trim())
    : [];

  if (name.length < 2 || name.length > 100) {
    return { valid: false, error: 'Application Name must be between 2 and 100 characters.' };
  }
  if (!slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    return { valid: false, error: 'Valid slug is required.' };
  }
  if (!isValidHttpUrl(iconUrl)) {
    return { valid: false, error: 'Valid Application Icon URL is required.' };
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
  if (screenshots.length > 12 || screenshots.some((s) => !isValidHttpUrl(s))) {
    return { valid: false, error: 'All screenshots must be valid http(s) URLs (max 12).' };
  }
  if (!isValidHttpUrl(externalUrl)) {
    return { valid: false, error: 'Valid External Download / Access URL is required.' };
  }
  if (version.length < 1 || version.length > 32) {
    return { valid: false, error: 'Version is required.' };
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

function createAdminRouter() {
  const router = express.Router();

  // ---- Apps ----
  router.get('/apps', async (_req, res) => {
    try {
      const snap = await getFirestore().collection('apps').get();
      const apps = snap.docs
        .map((doc) => mapAppDoc(doc.id, doc.data()))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      res.json({ apps });
    } catch (err) {
      console.error('GET /apps failed:', err);
      res.status(500).json({ error: 'Failed to load applications.' });
    }
  });

  router.get('/apps/:id', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      if (!id) {
        res.status(400).json({ error: 'Application ID is required.' });
        return;
      }
      const doc = await getFirestore().collection('apps').doc(id).get();
      if (!doc.exists) {
        res.status(404).json({ error: 'Application not found.' });
        return;
      }
      res.json({ app: mapAppDoc(doc.id, doc.data() || {}) });
    } catch (err) {
      console.error('GET /apps/:id failed:', err);
      res.status(500).json({ error: 'Failed to load application.' });
    }
  });

  router.post('/apps', async (req, res) => {
    try {
      const check = validateAppPayload(req.body || {});
      if (!check.valid || !check.data) {
        res.status(400).json({ error: check.error });
        return;
      }

      const db = getFirestore();
      const dup = await db.collection('apps').where('slug', '==', check.data.slug).limit(1).get();
      if (!dup.empty) {
        res.status(409).json({ error: `Slug "${check.data.slug}" is already in use.` });
        return;
      }

      const resolvedIconUrl = await resolveImgbbDirectUrl(check.data.iconUrl);
      const resolvedScreenshots = await Promise.all(
        check.data.screenshots.map((s) => resolveImgbbDirectUrl(s))
      );
      const normalizedData = {
        ...check.data,
        iconUrl: resolvedIconUrl,
        screenshots: resolvedScreenshots,
      };

      const docRef = db.collection('apps').doc();
      await docRef.set({
        ...normalizedData,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      const savedSnap = await docRef.get();
      res.status(201).json({
        app: mapAppDoc(docRef.id, savedSnap.data() || normalizedData),
      });
    } catch {
      res.status(500).json({ error: 'Failed to create application.' });
    }
  });

  router.put('/apps/:id', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const check = validateAppPayload(req.body || {});
      if (!check.valid || !check.data) {
        res.status(400).json({ error: check.error });
        return;
      }

      const db = getFirestore();
      const docRef = db.collection('apps').doc(id);
      const snap = await docRef.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'Application not found.' });
        return;
      }

      const dup = await db.collection('apps').where('slug', '==', check.data.slug).limit(2).get();
      if (dup.docs.some((d) => d.id !== id)) {
        res.status(409).json({ error: `Slug "${check.data.slug}" is already used by another app.` });
        return;
      }

      const resolvedIconUrl = await resolveImgbbDirectUrl(check.data.iconUrl);
      const resolvedScreenshots = await Promise.all(
        check.data.screenshots.map((s) => resolveImgbbDirectUrl(s))
      );
      const normalizedData = {
        ...check.data,
        iconUrl: resolvedIconUrl,
        screenshots: resolvedScreenshots,
      };

      await docRef.update({
        ...normalizedData,
        updatedAt: FieldValue.serverTimestamp(),
      });

      const updatedSnap = await docRef.get();
      res.json({
        app: mapAppDoc(id, updatedSnap.data() || normalizedData),
      });
    } catch {
      res.status(500).json({ error: 'Failed to update application.' });
    }
  });

  async function updateAppPublicationStatus(id, status, res) {
    const docRef = getFirestore().collection('apps').doc(id);
    const snap = await docRef.get();
    if (!snap.exists) {
      res.status(404).json({ error: 'Application not found.' });
      return;
    }

    await docRef.update({ status, updatedAt: FieldValue.serverTimestamp() });
    const updatedSnap = await docRef.get();
    res.json({
      id,
      status,
      app: mapAppDoc(id, updatedSnap.data() || {}),
      updatedAt: toIso(updatedSnap.data()?.updatedAt),
    });
  }

  router.patch('/apps/:id/status', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const status = req.body?.status;
      if (status !== 'draft' && status !== 'published') {
        res.status(400).json({ error: 'Status must be "draft" or "published".' });
        return;
      }
      await updateAppPublicationStatus(id, status, res);
    } catch (err) {
      console.error('PATCH /apps/:id/status failed:', err);
      res.status(500).json({ error: 'Failed to update status.' });
    }
  });

  router.post('/apps/:id/publish', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      await updateAppPublicationStatus(id, 'published', res);
    } catch (err) {
      console.error('POST /apps/:id/publish failed:', err);
      res.status(500).json({ error: 'Failed to publish application.' });
    }
  });

  router.post('/apps/:id/unpublish', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      await updateAppPublicationStatus(id, 'draft', res);
    } catch (err) {
      console.error('POST /apps/:id/unpublish failed:', err);
      res.status(500).json({ error: 'Failed to unpublish application.' });
    }
  });

  router.patch('/apps/:id/featured', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      if (typeof req.body?.featured !== 'boolean') {
        res.status(400).json({ error: 'featured must be boolean.' });
        return;
      }

      const docRef = getFirestore().collection('apps').doc(id);
      const snap = await docRef.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'Application not found.' });
        return;
      }

      await docRef.update({ featured: req.body.featured, updatedAt: FieldValue.serverTimestamp() });
      const updatedSnap = await docRef.get();
      res.json({ id, featured: req.body.featured, updatedAt: toIso(updatedSnap.data()?.updatedAt) });
    } catch {
      res.status(500).json({ error: 'Failed to update featured flag.' });
    }
  });

  router.delete('/apps/:id', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const docRef = getFirestore().collection('apps').doc(id);
      const snap = await docRef.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'Application not found.' });
        return;
      }
      await docRef.delete();
      res.json({ deleted: true, id });
    } catch {
      res.status(500).json({ error: 'Failed to delete application.' });
    }
  });

  // ---- Categories ----
  router.get('/categories', async (_req, res) => {
    try {
      const snap = await getFirestore().collection('categories').get();
      const categories = snap.docs
        .map((doc) => {
          const d = doc.data();
          return {
            id: doc.id,
            name: String(d.name || ''),
            slug: String(d.slug || doc.id),
            description: String(d.description || ''),
            order: Number(d.order || 0),
            createdAt: toIso(d.createdAt),
            updatedAt: toIso(d.updatedAt || d.createdAt),
          };
        })
        .sort((a, b) => a.order - b.order);
      res.json({ categories });
    } catch {
      res.status(500).json({ error: 'Failed to load categories.' });
    }
  });

  router.post('/categories', async (req, res) => {
    try {
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
      const order = Number.isFinite(Number(req.body?.order)) ? Number(req.body.order) : 0;
      const slug = slugify(req.body?.slug || name);

      if (name.length < 2 || name.length > 50 || !slug) {
        res.status(400).json({ error: 'Valid category name and slug are required.' });
        return;
      }

      const db = getFirestore();
      const dup = await db.collection('categories').where('slug', '==', slug).limit(1).get();
      if (!dup.empty) {
        res.status(409).json({ error: 'Category slug already exists.' });
        return;
      }

      const docRef = db.collection('categories').doc();
      await docRef.set({
        name,
        slug,
        description,
        order,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      const saved = await docRef.get();
      const d = saved.data() || {};
      res.status(201).json({
        category: {
          id: docRef.id,
          name,
          slug,
          description,
          order,
          createdAt: toIso(d.createdAt),
          updatedAt: toIso(d.updatedAt),
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to create category.' });
    }
  });

  router.put('/categories/:id', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
      const order = Number.isFinite(Number(req.body?.order)) ? Number(req.body.order) : 0;
      const slug = slugify(req.body?.slug || name);

      if (name.length < 2 || name.length > 50 || !slug) {
        res.status(400).json({ error: 'Valid category name and slug are required.' });
        return;
      }

      const db = getFirestore();
      const docRef = db.collection('categories').doc(id);
      const snap = await docRef.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'Category not found.' });
        return;
      }

      const dup = await db.collection('categories').where('slug', '==', slug).limit(2).get();
      if (dup.docs.some((d) => d.id !== id)) {
        res.status(409).json({ error: 'Category slug already in use.' });
        return;
      }

      await docRef.update({ name, slug, description, order, updatedAt: FieldValue.serverTimestamp() });
      const saved = await docRef.get();
      const d = saved.data() || {};
      res.json({
        category: {
          id,
          name,
          slug,
          description,
          order,
          createdAt: toIso(d.createdAt),
          updatedAt: toIso(d.updatedAt),
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to update category.' });
    }
  });

  router.delete('/categories/:id', async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const docRef = getFirestore().collection('categories').doc(id);
      const snap = await docRef.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'Category not found.' });
        return;
      }
      await docRef.delete();
      res.json({ deleted: true, id });
    } catch {
      res.status(500).json({ error: 'Failed to delete category.' });
    }
  });

  // ---- Store Settings ----
  router.get('/settings', async (_req, res) => {
    try {
      const doc = await getFirestore().collection('storeSettings').doc('public').get();
      const d = doc.exists ? doc.data() : {};
      res.json({
        settings: {
          storeName: String(d.storeName || 'Nox Studio Store'),
          tagline: String(d.tagline || ''),
          announcementText: String(d.announcementText || ''),
          supportEmail: String(d.supportEmail || ''),
          primaryCtaLabel: String(d.primaryCtaLabel || 'Get App'),
          maintenanceMode: Boolean(d.maintenanceMode),
          featuredLimit: Number(d.featuredLimit || 6),
          updatedAt: toIso(d.updatedAt),
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to load store settings.' });
    }
  });

  router.put('/settings', async (req, res) => {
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
        res.status(400).json({ error: 'Support email must be valid.' });
        return;
      }

      const docRef = getFirestore().collection('storeSettings').doc('public');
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
      const saved = await docRef.get();
      res.json({
        settings: {
          storeName,
          tagline,
          announcementText,
          supportEmail,
          primaryCtaLabel,
          maintenanceMode,
          featuredLimit,
          updatedAt: toIso(saved.data()?.updatedAt),
        },
      });
    } catch {
      res.status(500).json({ error: 'Failed to save store settings.' });
    }
  });

  return router;
}

module.exports = { createAdminRouter };
