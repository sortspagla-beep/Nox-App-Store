import { auth } from './firebase';
import type { Category, StoreSettings, StudioApp } from '../types';

let currentCsrfToken: string | null = null;

export interface SessionUser {
  uid: string;
  email: string;
  name: string;
  picture: string;
}

export async function syncAuthSession(idToken: string): Promise<SessionUser | null> {
  const res = await fetch('/api/admin/session', {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ idToken }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    csrfToken?: string;
    user?: SessionUser;
  };
  if (!res.ok) {
    throw new Error(data.error || `Session verification failed (${res.status})`);
  }
  currentCsrfToken = data.csrfToken || null;
  return data.user || null;
}

export async function clearServerSession(): Promise<void> {
  try {
    await fetch('/api/admin/logout', {
      method: 'POST',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
        ...(currentCsrfToken ? { 'X-CSRF-Token': currentCsrfToken } : {}),
      },
      body: JSON.stringify({}),
    });
  } finally {
    currentCsrfToken = null;
  }
}

async function ensureSession(): Promise<void> {
  if (currentCsrfToken) return;

  if (auth.currentUser) {
    const idToken = await auth.currentUser.getIdToken();
    await syncAuthSession(idToken);
    return;
  }

  const res = await fetch('/api/admin/session', {
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });
  if (res.ok) {
    const data = (await res.json().catch(() => ({}))) as { csrfToken?: string };
    currentCsrfToken = data.csrfToken || null;
  }
}

async function apiFetch<T>(url: string, options: RequestInit = {}, isRetry = false): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const isMutation = method !== 'GET' && method !== 'HEAD';

  if (isMutation) {
    await ensureSession();
  }

  const headers = new Headers(options.headers || {});
  headers.set('Accept', 'application/json');

  if (isMutation) {
    headers.set('Content-Type', 'application/json');
    headers.set('X-Requested-With', 'XMLHttpRequest');
    if (currentCsrfToken) {
      headers.set('X-CSRF-Token', currentCsrfToken);
    }
  }

  const res = await fetch(url, {
    ...options,
    credentials: 'include',
    headers,
  });

  if ((res.status === 401 || res.status === 403) && !isRetry && (isMutation || auth.currentUser)) {
    currentCsrfToken = null;
    if (auth.currentUser) {
      const freshToken = await auth.currentUser.getIdToken(true);
      await syncAuthSession(freshToken);
    } else {
      await ensureSession();
    }
    return apiFetch<T>(url, options, true);
  }

  const contentType = res.headers.get('content-type') || '';
  const rawText = await res.text().catch(() => '');
  let data: Record<string, unknown> = {};
  if (rawText) {
    try {
      data = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      if (res.ok) {
        throw new Error(
          contentType.includes('text/html')
            ? 'API endpoint returned HTML instead of JSON. Check server or API rewrite configuration.'
            : 'Invalid JSON response received from server.'
        );
      }
    }
  }

  if (!res.ok) {
    throw new Error(
      (typeof data.error === 'string' && data.error) || `Request failed (${res.status})`
    );
  }
  return data as T;
}

export async function fetchApps(): Promise<StudioApp[]> {
  const res = await apiFetch<{ apps?: StudioApp[] }>('/api/admin/apps');
  return Array.isArray(res?.apps) ? res.apps : [];
}

export type AppPayload = Omit<StudioApp, 'id' | 'createdAt' | 'updatedAt'>;

export async function createApp(payload: AppPayload): Promise<StudioApp> {
  const res = await apiFetch<{ app: StudioApp }>('/api/admin/apps', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.app;
}

export async function updateApp(id: string, payload: AppPayload): Promise<StudioApp> {
  const res = await apiFetch<{ app: StudioApp }>(`/api/admin/apps/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return res.app;
}

export async function setAppStatus(id: string, status: 'draft' | 'published'): Promise<void> {
  await apiFetch(`/api/admin/apps/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export async function setAppFeatured(id: string, featured: boolean): Promise<void> {
  await apiFetch(`/api/admin/apps/${encodeURIComponent(id)}/featured`, {
    method: 'PATCH',
    body: JSON.stringify({ featured }),
  });
}

export async function deleteApp(id: string): Promise<void> {
  await apiFetch(`/api/admin/apps/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    body: JSON.stringify({}),
  });
}

export async function fetchCategories(): Promise<Category[]> {
  const res = await apiFetch<{ categories?: Category[] }>('/api/admin/categories');
  return Array.isArray(res?.categories) ? res.categories : [];
}

export async function createCategory(payload: {
  name: string;
  slug?: string;
  description: string;
  order: number;
}): Promise<Category> {
  const res = await apiFetch<{ category: Category }>('/api/admin/categories', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.category;
}

export async function updateCategory(
  id: string,
  payload: { name: string; slug?: string; description: string; order: number }
): Promise<Category> {
  const res = await apiFetch<{ category: Category }>(
    `/api/admin/categories/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
  return res.category;
}

export async function deleteCategory(id: string): Promise<void> {
  await apiFetch(`/api/admin/categories/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    body: JSON.stringify({}),
  });
}

export async function fetchStoreSettings(): Promise<StoreSettings> {
  const res = await apiFetch<{ settings?: StoreSettings }>('/api/admin/settings');
  return {
    storeName: res?.settings?.storeName || 'Nox Studio Store',
    tagline: res?.settings?.tagline || '',
    announcementText: res?.settings?.announcementText || '',
    supportEmail: res?.settings?.supportEmail || '',
    primaryCtaLabel: res?.settings?.primaryCtaLabel || 'Download',
    maintenanceMode: Boolean(res?.settings?.maintenanceMode),
    featuredLimit: Number(res?.settings?.featuredLimit || 6),
    updatedAt: res?.settings?.updatedAt || new Date().toISOString(),
  };
}

export async function saveStoreSettings(
  payload: Omit<StoreSettings, 'updatedAt'>
): Promise<StoreSettings> {
  const res = await apiFetch<{ settings: StoreSettings }>('/api/admin/settings', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return res.settings;
}

export async function uploadImageToBackend(
  file: File,
  onProgress?: (percent: number) => void
): Promise<string> {
  onProgress?.(15);
  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  onProgress?.(45);
  const res = await apiFetch<{ url: string }>('/api/admin/upload-image', {
    method: 'POST',
    body: JSON.stringify({
      imageBase64: base64,
      name: file.name.replace(/\.[^.]+$/, ''),
    }),
  });
  onProgress?.(100);
  return res.url;
}

export async function resolveImageUrl(rawUrl: string): Promise<string> {
  const trimmed = rawUrl.trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith('http://i.ibb.co/')) {
    return `https://${trimmed.slice('http://'.length)}`;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      host !== 'ibb.co' &&
      host !== 'www.ibb.co' &&
      host !== 'ibb.co.com' &&
      host !== 'www.ibb.co.com'
    ) {
      return trimmed;
    }
    const res = await apiFetch<{ url?: string }>('/api/admin/resolve-image-url', {
      method: 'POST',
      body: JSON.stringify({ url: trimmed }),
    });
    return res?.url || trimmed;
  } catch {
    return trimmed;
  }
}
