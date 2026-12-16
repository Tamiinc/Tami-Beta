import React from 'react';
import { Briefcase, ExternalLink, Globe, Link2, Share2 } from 'lucide-react';
import { GlassCard } from '@/src/components/ui/GlassCard';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import { sanitizeProfileHttpUrl } from '@/src/lib/firebase/authService';
import type { ProfileLinkItem, ProfileLinkKind, UserProfile } from '@/src/types/tami';

interface ProfileLinksSectionProps {
  profile: UserProfile;
}

const KIND_LABELS: Record<ProfileLinkKind, string> = {
  website: 'Website',
  social: 'Mạng xã hội',
  business: 'Doanh nghiệp',
  other: 'Liên kết',
};

export function ProfileLinksSection({ profile }: ProfileLinksSectionProps) {
  const normalizedLinks: ProfileLinkItem[] = [];
  const seenUrls = new Set<string>();

  const websiteUrl = sanitizeProfileHttpUrl(profile.website);
  if (websiteUrl) {
    seenUrls.add(websiteUrl.toLowerCase());
    normalizedLinks.push({
      id: 'primary-website',
      label: websiteUrl.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0] || 'Website chính thức',
      url: websiteUrl,
      kind: 'website',
    });
  }

  for (const item of profile.links || []) {
    const clean = sanitizeProfileHttpUrl(item.url);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);
    normalizedLinks.push({
      ...item,
      url: clean,
    });
  }

  // Strictly hide when there are no valid links
  if (normalizedLinks.length === 0) return null;

  return (
    <GlassCard padding="md" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link2 strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-[#16A34A] dark:text-[#4ADE80]" />
          <h2 className="text-sm font-bold text-[var(--tami-text-primary)]">Liên kết công khai</h2>
        </div>
        <span className="text-[11px] font-semibold text-[var(--tami-text-muted)] tabular-nums">
          {normalizedLinks.length} liên kết
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {normalizedLinks.map((item) => {
          const IconComp =
            item.kind === 'business'
              ? Briefcase
              : item.kind === 'social'
                ? Share2
                : Globe;
          return (
            <a
              key={item.id}
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="p-3 rounded-2xl tami-glass-subtle border border-[var(--tami-glass-border)] hover:border-[#22C55E]/45 transition-colors flex items-center justify-between gap-3 group"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl tami-gradient-soft flex items-center justify-center text-[#16A34A] dark:text-[#4ADE80] shrink-0">
                  <IconComp strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[var(--tami-text-primary)] group-hover:text-[var(--tami-accent-text)] truncate transition-colors">
                    {item.label}
                  </p>
                  <p className="text-[11px] text-[var(--tami-text-muted)] truncate">
                    {KIND_LABELS[item.kind]} · {item.url.replace(/^https?:\/\//i, '')}
                  </p>
                </div>
              </div>
              <ExternalLink
                strokeWidth={TAMI_ICON_STROKE}
                className="w-3.5 h-3.5 text-[var(--tami-text-muted)] group-hover:text-[var(--tami-accent-text)] shrink-0"
              />
            </a>
          );
        })}
      </div>
    </GlassCard>
  );
}
