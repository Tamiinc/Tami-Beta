import React from 'react';

export interface TamiStickerArtworkProps {
  stickerId: string;
  size?: number;
}

/**
 * Custom crisp SVG Sticker Illustrations for Tami Chat
 * Replaces arbitrary emoji pairs with expressive scalable vector artwork.
 */
export function TamiStickerArtwork({ stickerId, size = 56 }: TamiStickerArtworkProps) {
  switch (stickerId) {
    case 'stk-hi':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="tamiStkHi" x1="8" y1="8" x2="56" y2="56" gradientUnits="userSpaceOnUse">
              <stop stopColor="#FFF700" />
              <stop offset="0.55" stopColor="#FFB300" />
              <stop offset="1" stopColor="#FF6500" />
            </linearGradient>
          </defs>
          <circle cx="32" cy="32" r="26" fill="url(#tamiStkHi)" fillOpacity="0.22" stroke="url(#tamiStkHi)" strokeWidth="2.5" />
          <path d="M24 38c0 4.5 3.6 8 8 8s8-3.5 8-8" stroke="#FF6500" strokeWidth="3" strokeLinecap="round" />
          <circle cx="23.5" cy="26" r="3" fill="#FFB300" />
          <circle cx="40.5" cy="26" r="3" fill="#FFB300" />
          <path d="M48 16l3-5m4 9l5-1m-14-7l-1-4" stroke="#FFF700" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      );
    case 'stk-love':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="tamiStkLove" x1="12" y1="12" x2="52" y2="52" gradientUnits="userSpaceOnUse">
              <stop stopColor="#FF6500" />
              <stop offset="1" stopColor="#FF1600" />
            </linearGradient>
          </defs>
          <path
            d="M32 52S11 38.6 11 23.5C11 16.6 16.4 11 23.2 11c4 0 7.6 2 9.8 5.1C35.2 13 38.8 11 42.8 11 49.6 11 55 16.6 55 23.5 55 38.6 32 52 32 52z"
            fill="url(#tamiStkLove)"
            fillOpacity="0.88"
            stroke="#FFF700"
            strokeWidth="2"
          />
          <path d="M21 21c1.5-2.5 4.2-3.5 6.5-3" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeOpacity="0.7" />
        </svg>
      );
    case 'stk-coffee':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <path d="M16 27h26v14c0 7.2-5.8 13-13 13s-13-5.8-13-13V27z" fill="#FFB300" fillOpacity="0.24" stroke="#FFB300" strokeWidth="2.6" strokeLinejoin="round" />
          <path d="M42 30h4.5c3 0 5.5 2.5 5.5 5.5S49.5 41 46.5 41H42" stroke="#FF6500" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M23 19c0-3 3-4.5 3-7.5M30 19c0-3 3-4.5 3-7.5M37 19c0-3 3-4.5 3-7.5" stroke="#FFF700" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );
    case 'stk-fire':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="tamiStkFire" x1="32" y1="10" x2="32" y2="54" gradientUnits="userSpaceOnUse">
              <stop stopColor="#FFF700" />
              <stop offset="0.5" stopColor="#FF6500" />
              <stop offset="1" stopColor="#FF1600" />
            </linearGradient>
          </defs>
          <path
            d="M34 10c1 9-6 13-6 20 0 3.2 2.2 5.6 5.2 5.6 3.5 0 5.8-3 5.8-7.4 5.5 4.5 9 10.6 9 17.3C48 54 40.8 56 32 56s-16-4.8-16-14.2c0-8.6 6-16.5 10.5-21.3.4 4.2 2.5 6.5 5 6.5 2.4 0 2.5-9.5 2.5-17z"
            fill="url(#tamiStkFire)"
            fillOpacity="0.88"
            stroke="#FFF700"
            strokeWidth="2"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'stk-clap':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <circle cx="32" cy="34" r="20" fill="#FFB300" fillOpacity="0.2" stroke="#FFB300" strokeWidth="2.5" />
          <path d="M22 35l7 7 14-15" stroke="#FFF700" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M18 14l4 5m24-5l-4 5M32 9v6" stroke="#FF6500" strokeWidth="2.6" strokeLinecap="round" />
        </svg>
      );
    case 'stk-cool':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <circle cx="32" cy="32" r="24" fill="#38BDF8" fillOpacity="0.18" stroke="#38BDF8" strokeWidth="2.5" />
          <rect x="14" y="23" width="15" height="9" rx="3" fill="#0F172A" stroke="#38BDF8" strokeWidth="2" />
          <rect x="35" y="23" width="15" height="9" rx="3" fill="#0F172A" stroke="#38BDF8" strokeWidth="2" />
          <path d="M29 27h6M24 41c2.5 2.5 13.5 2.5 16 0" stroke="#38BDF8" strokeWidth="2.8" strokeLinecap="round" />
        </svg>
      );
    case 'stk-sleep':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <path
            d="M44.5 39.5A17.5 17.5 0 0 1 24.5 19.5c0-2.5.5-4.9 1.5-7C16.8 14.8 10 23.1 10 33c0 11.6 9.4 21 21 21 9.9 0 18.2-6.8 20.5-16-2.1 1-4.5 1.5-7 1.5z"
            fill="#818CF8"
            fillOpacity="0.28"
            stroke="#A5B4FC"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          <path d="M41 14h9l-9 9h9M48 27h6l-6 6h6" stroke="#FFF700" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'stk-music':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <path d="M25 46V21l23-5v25" stroke="#F472B6" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="19" cy="46" r="6" fill="#F472B6" fillOpacity="0.3" stroke="#F472B6" strokeWidth="2.5" />
          <circle cx="42" cy="41" r="6" fill="#A855F7" fillOpacity="0.3" stroke="#A855F7" strokeWidth="2.5" />
        </svg>
      );
    case 'stk-ok':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <circle cx="32" cy="32" r="23" fill="#10B981" fillOpacity="0.2" stroke="#10B981" strokeWidth="2.6" />
          <path d="M21 32.5l7.5 7.5L44 24.5" stroke="#34D399" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'stk-rocket':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <path
            d="M36 12c9 2 14 7 16 16-7 7-15 12-23 14l-7-7c2-8 7-16 14-23z"
            fill="#FF6500"
            fillOpacity="0.26"
            stroke="#FFB300"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
          <circle cx="39" cy="25" r="4" fill="#FFF700" />
          <path d="M20 40l-7 7m11-3l-5 8m-2-15l-8 5" stroke="#FF6500" strokeWidth="2.6" strokeLinecap="round" />
        </svg>
      );
    case 'stk-hug':
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <circle cx="32" cy="32" r="23" fill="#FFB300" fillOpacity="0.2" stroke="#FFB300" strokeWidth="2.5" />
          <path d="M21 28c1.5-2 4.5-2 6 0M37 28c1.5-2 4.5-2 6 0" stroke="#FFB300" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M24 38c3 4 13 4 16 0" stroke="#FF6500" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M13 38c3-3 7-2 9 1m29-1c-3-3-7-2-9 1" stroke="#FFF700" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
      );
    case 'stk-laugh':
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <circle cx="32" cy="32" r="23" fill="#FBBF24" fillOpacity="0.22" stroke="#FBBF24" strokeWidth="2.5" />
          <path d="M19 26l6 3-6 3M45 26l-6 3 6 3" stroke="#FFB300" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M21 37h22c0 6.5-4.9 11-11 11s-11-4.5-11-11z" fill="#FF6500" fillOpacity="0.8" stroke="#FFF700" strokeWidth="2" />
        </svg>
      );
  }
}
