import React from 'react';
import { getFileCategoryMeta, getFileExtension } from '@/src/lib/firebase/storageService';

interface FileFormatSvgIconProps {
  fileName?: string | null;
  mimeType?: string | null;
  size?: number;
  className?: string;
}

/**
 * Distinct, uniform format-specific SVG icon set for Tami Chat 27.0.
 * Never falls back to one single generic icon across distinct formats.
 */
export function FileFormatSvgIcon({
  fileName,
  mimeType,
  size = 44,
  className = '',
}: FileFormatSvgIconProps) {
  const meta = getFileCategoryMeta(fileName, mimeType);
  const ext = getFileExtension(fileName).toUpperCase();
  const shortTag = (ext || meta.label || 'FILE').slice(0, 4);
  const height = Math.round((size * 46) / 40);

  switch (meta.category) {
    case 'pdf':
      return (
        <svg
          width={size}
          height={height}
          viewBox="0 0 40 46"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={`shrink-0 ${className}`}
          aria-hidden="true"
        >
          <path
            d="M7 2H26.5L36 11.5V39C36 42.3137 33.3137 45 30 45H7C3.68629 45 1 42.3137 1 39V8C1 4.68629 3.68629 2 7 2Z"
            fill="#2B1418"
            stroke="#EF4444"
            strokeOpacity="0.55"
            strokeWidth="1.4"
          />
          <path d="M26.5 2L36 11.5H29.5C27.8431 11.5 26.5 10.1569 26.5 8.5V2Z" fill="#EF4444" fillOpacity="0.45" />
          <path
            d="M17.5 13C16.8 18.2 14.3 23.6 11.4 26.8C9.8 28.6 11.8 30.2 14.2 28.4C17.4 25.9 22.1 24.4 26.2 25.1C28.4 25.5 29.2 23.4 27.1 22.4C24.2 21 20.6 18.2 19.3 13.6C18.9 12.1 17.7 12.1 17.5 13Z"
            stroke="#F87171"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect x="4" y="31.5" width="32" height="11" rx="4" fill="#DC2626" />
          <text
            x="20"
            y="39.4"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="7.8"
            fontWeight="800"
            fontFamily="Quicksand, system-ui, sans-serif"
            letterSpacing="0.5"
          >
            PDF
          </text>
        </svg>
      );

    case 'word':
      return (
        <svg
          width={size}
          height={height}
          viewBox="0 0 40 46"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={`shrink-0 ${className}`}
          aria-hidden="true"
        >
          <path
            d="M7 2H26.5L36 11.5V39C36 42.3137 33.3137 45 30 45H7C3.68629 45 1 42.3137 1 39V8C1 4.68629 3.68629 2 7 2Z"
            fill="#141F33"
            stroke="#3B82F6"
            strokeOpacity="0.55"
            strokeWidth="1.4"
          />
          <path d="M26.5 2L36 11.5H29.5C27.8431 11.5 26.5 10.1569 26.5 8.5V2Z" fill="#3B82F6" fillOpacity="0.45" />
          <path
            d="M9.5 15L12.5 25L15.8 17L19.1 25L22.1 15"
            stroke="#60A5FA"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M24.5 16.5H30.5M24.5 20.5H30.5M24.5 24.5H28.5" stroke="#93C5FD" strokeWidth="1.7" strokeLinecap="round" />
          <rect x="4" y="31.5" width="32" height="11" rx="4" fill="#2563EB" />
          <text
            x="20"
            y="39.4"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="7.4"
            fontWeight="800"
            fontFamily="Quicksand, system-ui, sans-serif"
            letterSpacing="0.4"
          >
            {ext === 'DOC' ? 'DOC' : 'DOCX'}
          </text>
        </svg>
      );

    case 'sheet':
    case 'csv': {
      const isCsv = meta.category === 'csv';
      return (
        <svg
          width={size}
          height={height}
          viewBox="0 0 40 46"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={`shrink-0 ${className}`}
          aria-hidden="true"
        >
          <path
            d="M7 2H26.5L36 11.5V39C36 42.3137 33.3137 45 30 45H7C3.68629 45 1 42.3137 1 39V8C1 4.68629 3.68629 2 7 2Z"
            fill="#102721"
            stroke={isCsv ? '#14B8A6' : '#10B981'}
            strokeOpacity="0.55"
            strokeWidth="1.4"
          />
          <path
            d="M26.5 2L36 11.5H29.5C27.8431 11.5 26.5 10.1569 26.5 8.5V2Z"
            fill={isCsv ? '#14B8A6' : '#10B981'}
            fillOpacity="0.45"
          />
          <rect x="8.5" y="13.5" width="20" height="13.5" rx="2.5" stroke="#34D399" strokeWidth="1.5" />
          <path d="M8.5 18H28.5M8.5 22.5H28.5M15.5 13.5V27" stroke="#34D399" strokeWidth="1.4" />
          <rect x="4" y="31.5" width="32" height="11" rx="4" fill={isCsv ? '#0D9488' : '#059669'} />
          <text
            x="20"
            y="39.4"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="7.4"
            fontWeight="800"
            fontFamily="Quicksand, system-ui, sans-serif"
            letterSpacing="0.4"
          >
            {isCsv ? 'CSV' : ext === 'XLS' ? 'XLS' : 'XLSX'}
          </text>
        </svg>
      );
    }

    case 'slide':
      return (
        <svg
          width={size}
          height={height}
          viewBox="0 0 40 46"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={`shrink-0 ${className}`}
          aria-hidden="true"
        >
          <path
            d="M7 2H26.5L36 11.5V39C36 42.3137 33.3137 45 30 45H7C3.68629 45 1 42.3137 1 39V8C1 4.68629 3.68629 2 7 2Z"
            fill="#2E1A11"
            stroke="#F97316"
            strokeOpacity="0.58"
            strokeWidth="1.4"
          />
          <path d="M26.5 2L36 11.5H29.5C27.8431 11.5 26.5 10.1569 26.5 8.5V2Z" fill="#F97316" fillOpacity="0.45" />
          <circle cx="15.5" cy="20.5" r="5.5" stroke="#FB923C" strokeWidth="1.7" />
          <path d="M15.5 15V20.5H21" stroke="#FDBA74" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M24.5 17.5H30.5M24.5 21.5H29" stroke="#FDBA74" strokeWidth="1.7" strokeLinecap="round" />
          <rect x="4" y="31.5" width="32" height="11" rx="4" fill="#EA580C" />
          <text
            x="20"
            y="39.4"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="7.4"
            fontWeight="800"
            fontFamily="Quicksand, system-ui, sans-serif"
            letterSpacing="0.4"
          >
            {ext === 'PPT' ? 'PPT' : 'PPTX'}
          </text>
        </svg>
      );

    case 'archive':
      return (
        <svg
          width={size}
          height={height}
          viewBox="0 0 40 46"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={`shrink-0 ${className}`}
          aria-hidden="true"
        >
          <path
            d="M7 2H26.5L36 11.5V39C36 42.3137 33.3137 45 30 45H7C3.68629 45 1 42.3137 1 39V8C1 4.68629 3.68629 2 7 2Z"
            fill="#211833"
            stroke="#A855F7"
            strokeOpacity="0.58"
            strokeWidth="1.4"
          />
          <path d="M26.5 2L36 11.5H29.5C27.8431 11.5 26.5 10.1569 26.5 8.5V2Z" fill="#A855F7" fillOpacity="0.45" />
          <rect x="15.5" y="7" width="3.5" height="2.6" rx="0.8" fill="#C084FC" />
          <rect x="19" y="10.2" width="3.5" height="2.6" rx="0.8" fill="#C084FC" />
          <rect x="15.5" y="13.4" width="3.5" height="2.6" rx="0.8" fill="#C084FC" />
          <rect x="19" y="16.6" width="3.5" height="2.6" rx="0.8" fill="#C084FC" />
          <rect x="14.5" y="20.5" width="9" height="6.8" rx="2.2" stroke="#E9D5FF" strokeWidth="1.6" fill="#7C3AED" fillOpacity="0.45" />
          <circle cx="19" cy="23.9" r="1.2" fill="#FFFFFF" />
          <rect x="4" y="31.5" width="32" height="11" rx="4" fill="#7C3AED" />
          <text
            x="20"
            y="39.4"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="7.6"
            fontWeight="800"
            fontFamily="Quicksand, system-ui, sans-serif"
            letterSpacing="0.5"
          >
            {shortTag || 'ZIP'}
          </text>
        </svg>
      );

    case 'audio':
      return (
        <svg
          width={size}
          height={height}
          viewBox="0 0 40 46"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={`shrink-0 ${className}`}
          aria-hidden="true"
        >
          <path
            d="M7 2H26.5L36 11.5V39C36 42.3137 33.3137 45 30 45H7C3.68629 45 1 42.3137 1 39V8C1 4.68629 3.68629 2 7 2Z"
            fill="#28162D"
            stroke="#EC4899"
            strokeOpacity="0.58"
            strokeWidth="1.4"
          />
          <path d="M26.5 2L36 11.5H29.5C27.8431 11.5 26.5 10.1569 26.5 8.5V2Z" fill="#EC4899" fillOpacity="0.45" />
          <path
            d="M16 25.5V14.5L26 12.8V23.5"
            stroke="#F472B6"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="13.5" cy="25.5" r="2.6" fill="#F472B6" />
          <circle cx="23.5" cy="23.5" r="2.6" fill="#F472B6" />
          <rect x="4" y="31.5" width="32" height="11" rx="4" fill="#DB2777" />
          <text
            x="20"
            y="39.4"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="7.4"
            fontWeight="800"
            fontFamily="Quicksand, system-ui, sans-serif"
            letterSpacing="0.4"
          >
            {shortTag || 'AUDIO'}
          </text>
        </svg>
      );

    case 'video':
      return (
        <svg
          width={size}
          height={height}
          viewBox="0 0 40 46"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={`shrink-0 ${className}`}
          aria-hidden="true"
        >
          <path
            d="M7 2H26.5L36 11.5V39C36 42.3137 33.3137 45 30 45H7C3.68629 45 1 42.3137 1 39V8C1 4.68629 3.68629 2 7 2Z"
            fill="#2B151D"
            stroke="#F43F5E"
            strokeOpacity="0.58"
            strokeWidth="1.4"
          />
          <path d="M26.5 2L36 11.5H29.5C27.8431 11.5 26.5 10.1569 26.5 8.5V2Z" fill="#F43F5E" fillOpacity="0.45" />
          <rect x="8.5" y="13.5" width="21" height="14" rx="3" stroke="#FB7185" strokeWidth="1.6" />
          <path d="M16.5 17.5L22.5 20.5L16.5 23.5V17.5Z" fill="#FDA4AF" />
          <rect x="4" y="31.5" width="32" height="11" rx="4" fill="#E11D48" />
          <text
            x="20"
            y="39.4"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="7.4"
            fontWeight="800"
            fontFamily="Quicksand, system-ui, sans-serif"
            letterSpacing="0.4"
          >
            {shortTag || 'MP4'}
          </text>
        </svg>
      );

    case 'text':
      return (
        <svg
          width={size}
          height={height}
          viewBox="0 0 40 46"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={`shrink-0 ${className}`}
          aria-hidden="true"
        >
          <path
            d="M7 2H26.5L36 11.5V39C36 42.3137 33.3137 45 30 45H7C3.68629 45 1 42.3137 1 39V8C1 4.68629 3.68629 2 7 2Z"
            fill="#14232E"
            stroke="#38BDF8"
            strokeOpacity="0.55"
            strokeWidth="1.4"
          />
          <path d="M26.5 2L36 11.5H29.5C27.8431 11.5 26.5 10.1569 26.5 8.5V2Z" fill="#38BDF8" fillOpacity="0.45" />
          <path
            d="M9.5 15.5H24M9.5 19.8H28.5M9.5 24.1H21.5"
            stroke="#7DD3FC"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <rect x="4" y="31.5" width="32" height="11" rx="4" fill="#0284C7" />
          <text
            x="20"
            y="39.4"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="7.4"
            fontWeight="800"
            fontFamily="Quicksand, system-ui, sans-serif"
            letterSpacing="0.4"
          >
            {shortTag || 'TXT'}
          </text>
        </svg>
      );

    case 'image':
      return (
        <svg
          width={size}
          height={height}
          viewBox="0 0 40 46"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={`shrink-0 ${className}`}
          aria-hidden="true"
        >
          <path
            d="M7 2H26.5L36 11.5V39C36 42.3137 33.3137 45 30 45H7C3.68629 45 1 42.3137 1 39V8C1 4.68629 3.68629 2 7 2Z"
            fill="#211A30"
            stroke="#A855F7"
            strokeOpacity="0.55"
            strokeWidth="1.4"
          />
          <path d="M26.5 2L36 11.5H29.5C27.8431 11.5 26.5 10.1569 26.5 8.5V2Z" fill="#A855F7" fillOpacity="0.45" />
          <circle cx="14" cy="17" r="2.2" fill="#FDBA74" />
          <path
            d="M9.5 26L15.5 20L20 24L24 19L29 26H9.5Z"
            fill="#C084FC"
            fillOpacity="0.7"
          />
          <rect x="4" y="31.5" width="32" height="11" rx="4" fill="#9333EA" />
          <text
            x="20"
            y="39.4"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="7.4"
            fontWeight="800"
            fontFamily="Quicksand, system-ui, sans-serif"
            letterSpacing="0.4"
          >
            {shortTag || 'IMG'}
          </text>
        </svg>
      );

    default:
      return (
        <svg
          width={size}
          height={height}
          viewBox="0 0 40 46"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className={`shrink-0 ${className}`}
          aria-hidden="true"
        >
          <path
            d="M7 2H26.5L36 11.5V39C36 42.3137 33.3137 45 30 45H7C3.68629 45 1 42.3137 1 39V8C1 4.68629 3.68629 2 7 2Z"
            fill="#1E222E"
            stroke="#94A3B8"
            strokeOpacity="0.45"
            strokeWidth="1.4"
          />
          <path d="M26.5 2L36 11.5H29.5C27.8431 11.5 26.5 10.1569 26.5 8.5V2Z" fill="#94A3B8" fillOpacity="0.35" />
          <path d="M10.5 16.5H25.5M10.5 21H22.5M10.5 25.5H18" stroke="#CBD5E1" strokeWidth="1.6" strokeLinecap="round" />
          <rect x="4" y="31.5" width="32" height="11" rx="4" fill="#475569" />
          <text
            x="20"
            y="39.4"
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize="7.2"
            fontWeight="800"
            fontFamily="Quicksand, system-ui, sans-serif"
            letterSpacing="0.4"
          >
            {shortTag || 'FILE'}
          </text>
        </svg>
      );
  }
}
