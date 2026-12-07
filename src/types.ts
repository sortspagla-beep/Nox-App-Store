export type AppStatus = 'draft' | 'published';

export interface StudioApp {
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
  status: AppStatus;
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string;
  order: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoreSettings {
  storeName: string;
  tagline: string;
  announcementText: string;
  supportEmail: string;
  primaryCtaLabel: string;
  maintenanceMode: boolean;
  featuredLimit: number;
  updatedAt: string;
}

export type NavSection =
  | 'dashboard'
  | 'apps'
  | 'create'
  | 'categories'
  | 'featured'
  | 'settings';
