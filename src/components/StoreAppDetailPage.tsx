import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Share2,
  X,
} from 'lucide-react';
import type { StudioApp } from '../types';

interface StoreAppDetailPageProps {
  app: StudioApp;
  ctaLabel?: string;
  onBack: () => void;
  onShare: (app: StudioApp) => void;
}

function normalizeDisplayImageUrl(raw: string): string {
  const trimmed = (raw || '').trim();
  if (trimmed.startsWith('http://i.ibb.co/')) {
    return `https://${trimmed.slice('http://'.length)}`;
  }
  return trimmed;
}

export function StoreAppDetailPage({
  app,
  ctaLabel = 'Download',
  onBack,
  onShare,
}: StoreAppDetailPageProps) {
  const [iconFailed, setIconFailed] = useState(false);
  const [failedShots, setFailedShots] = useState<Record<number, boolean>>({});
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const iconSrc = normalizeDisplayImageUrl(app.iconUrl);
  const screenshots = Array.isArray(app.screenshots)
    ? app.screenshots.map(normalizeDisplayImageUrl).filter(Boolean)
    : [];

  useEffect(() => {
    setIconFailed(false);
    setFailedShots({});
    setLightboxIndex(null);
  }, [app.id, app.iconUrl, app.screenshots]);

  return (
    <div className="min-h-screen bg-white text-[#0F172A] flex flex-col">
      {/* Full-Page Sticky Header */}
      <header className="sticky top-0 z-40 bg-[linear-gradient(135deg,#7D2AE8_0%,#00C4CC_100%)] text-white shadow-sm">
        <div className="max-w-5xl mx-auto h-14 px-2 sm:px-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Nox Studio Store"
            className="min-h-[44px] px-2.5 flex items-center gap-1.5 text-sm font-semibold rounded-full hover:bg-white/15 active:bg-white/25 transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
            <span>Back</span>
          </button>

          <h1 className="font-display text-sm sm:text-base font-bold truncate px-2">
            {app.name}
          </h1>

          <button
            type="button"
            onClick={() => onShare(app)}
            aria-label={`Share ${app.name}`}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-white/15 active:bg-white/25 transition-colors cursor-pointer shrink-0"
          >
            <Share2 className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Full-Page Content */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-8">
        {/* Hero Info Block */}
        <section className="flex flex-col sm:flex-row sm:items-start gap-5 sm:gap-6">
          <div className="flex items-start gap-4 sm:gap-6 flex-1 min-w-0">
            <div className="w-22 h-22 sm:w-28 sm:h-28 rounded-[22px] bg-[#F5F0FF] border border-[#E9D8FD] overflow-hidden shrink-0 flex items-center justify-center shadow-xs">
              {iconSrc && !iconFailed ? (
                <img
                  src={iconSrc}
                  alt={app.name}
                  referrerPolicy="no-referrer"
                  onError={() => setIconFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="text-2xl font-bold text-[#7D2AE8]">
                  {(app.name || 'NX').slice(0, 2).toUpperCase()}
                </span>
              )}
            </div>

            <div className="flex-1 min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold bg-[#F5F0FF] text-[#7D2AE8] border border-[#E9D8FD]">
                  {app.category || 'Application'}
                </span>
                {app.featured && (
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold bg-[#ECFEFF] text-[#0891B2] border border-[#A5F3FC]">
                    Featured
                  </span>
                )}
              </div>

              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#0F172A] leading-tight break-words">
                {app.name}
              </h2>

              <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
                {app.shortDescription}
              </p>
            </div>
          </div>
        </section>

        {/* Action Buttons */}
        <section className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <a
            href={app.externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 sm:flex-initial sm:min-w-[240px] min-h-[48px] px-6 py-3 bg-[linear-gradient(135deg,#7D2AE8_0%,#00C4CC_100%)] hover:opacity-95 active:scale-[0.99] text-white text-sm sm:text-base font-semibold rounded-full transition-all flex items-center justify-center gap-2.5 whitespace-nowrap shadow-sm"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>{ctaLabel || 'Download'}</span>
            <ExternalLink className="w-4 h-4 opacity-85 shrink-0" />
          </a>

          <button
            type="button"
            onClick={() => onShare(app)}
            className="min-h-[48px] px-5 py-3 bg-white hover:bg-[#F8FAFC] border border-[#EAECF0] text-[#0F172A] text-sm font-semibold rounded-full transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Share2 className="w-4 h-4 text-[#7D2AE8]" />
            <span>Share App</span>
          </button>
        </section>

        {/* App Metadata Strip */}
        <section
          aria-label="Application details"
          className="grid grid-cols-2 sm:grid-cols-4 gap-3"
        >
          <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#EAECF0]">
            <div className="text-[11px] font-medium text-[#64748B] uppercase tracking-wide">
              Version
            </div>
            <div className="mt-1 text-sm font-bold font-mono tabular-nums text-[#0F172A]">
              v{app.version || '1.0.0'}
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#EAECF0]">
            <div className="text-[11px] font-medium text-[#64748B] uppercase tracking-wide">
              Category
            </div>
            <div className="mt-1 text-sm font-bold text-[#0F172A] truncate">
              {app.category || 'General'}
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#EAECF0]">
            <div className="text-[11px] font-medium text-[#64748B] uppercase tracking-wide">
              Updated
            </div>
            <div className="mt-1 text-sm font-bold text-[#0F172A]">
              {app.updatedAt ? new Date(app.updatedAt).toLocaleDateString() : 'Recently'}
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#EAECF0]">
            <div className="text-[11px] font-medium text-[#64748B] uppercase tracking-wide">
              Identifier
            </div>
            <div className="mt-1 text-sm font-semibold font-mono text-[#7D2AE8] truncate">
              /{app.slug}
            </div>
          </div>
        </section>

        {/* Screenshots Gallery */}
        {screenshots.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base sm:text-lg font-bold text-[#0F172A]">
                Screenshots
              </h3>
              <span className="text-xs text-[#64748B]">
                {screenshots.length} {screenshots.length === 1 ? 'image' : 'images'}
              </span>
            </div>

            <div className="flex gap-3.5 overflow-x-auto pb-2 snap-x">
              {screenshots.map((src, idx) => (
                <button
                  key={`${src}-${idx}`}
                  type="button"
                  onClick={() => {
                    if (!failedShots[idx]) setLightboxIndex(idx);
                  }}
                  className="w-72 sm:w-88 aspect-video shrink-0 snap-start rounded-2xl overflow-hidden bg-[#F8FAFC] border border-[#EAECF0] hover:border-[#7D2AE8]/50 transition-colors cursor-pointer flex items-center justify-center"
                >
                  {!failedShots[idx] ? (
                    <img
                      src={src}
                      alt={`${app.name} screenshot ${idx + 1}`}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setFailedShots((prev) => ({ ...prev, [idx]: true }))
                      }
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="text-xs text-[#64748B] px-4 text-center">
                      Screenshot unavailable
                    </span>
                  )}
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Full Description */}
        <section className="space-y-3 pt-5 border-t border-[#EAECF0]">
          <h3 className="text-base sm:text-lg font-bold text-[#0F172A]">
            About this app
          </h3>
          <div className="text-sm sm:text-base text-[#334155] whitespace-pre-line leading-relaxed">
            {app.fullDescription}
          </div>
        </section>
      </main>

      {/* Fullscreen Screenshot Lightbox */}
      {lightboxIndex !== null && screenshots[lightboxIndex] && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxIndex(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxIndex(null)}
            aria-label="Close screenshot viewer"
            className="absolute top-4 right-4 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          {screenshots.length > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLightboxIndex((prev) =>
                  prev === null ? 0 : (prev - 1 + screenshots.length) % screenshots.length
                );
              }}
              aria-label="Previous screenshot"
              className="absolute left-3 sm:left-6 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
          )}

          <img
            src={screenshots[lightboxIndex]}
            alt={`${app.name} screenshot ${lightboxIndex + 1}`}
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[85vh] object-contain rounded-xl"
          />

          {screenshots.length > 1 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLightboxIndex((prev) =>
                  prev === null ? 0 : (prev + 1) % screenshots.length
                );
              }}
              aria-label="Next screenshot"
              className="absolute right-3 sm:right-6 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
            >
              <ChevronRight className="w-6 h-6" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
