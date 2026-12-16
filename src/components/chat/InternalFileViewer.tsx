import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Folder,
  File as FileIcon,
  Forward,
  Presentation,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { FileFormatSvgIcon } from '@/src/components/chat/FileFormatSvgIcon';
import { TamiAudioPlayer } from '@/src/components/chat/TamiAudioPlayer';
import { TamiVideoPlayer } from '@/src/components/chat/TamiVideoPlayer';
import { GradientButton } from '@/src/components/ui/GradientButton';
import { TamiGradientSpinner } from '@/src/components/ui/TamiGradientSpinner';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import {
  downloadAuthorizedChatFile,
  fetchAuthorizedChatFileBlob,
  fetchAuthorizedChatMediaUrl,
  formatFileSize,
  getFileCategoryMeta,
  getFileExtension,
} from '@/src/lib/firebase/storageService';
import type { ChatConversation, ChatMessage } from '@/src/types/tami';

interface InternalFileViewerProps {
  msg: ChatMessage;
  conversation: ChatConversation;
  preResolvedUrl?: string;
  senderLabel?: string;
  getDecryptKey: (conv: ChatConversation) => Promise<CryptoKey | null>;
  onClose: () => void;
  onForward?: (msg: ChatMessage) => void;
}

type ViewerMode =
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'spreadsheet'
  | 'docx'
  | 'pptx'
  | 'zip'
  | 'csv'
  | 'json'
  | 'xml'
  | 'markdown'
  | 'text'
  | 'unsupported';

interface ParsedSheet {
  name: string;
  rows: string[][];
}

interface ParsedSlide {
  slideNumber: number;
  paragraphs: string[];
}

interface ParsedZipEntry {
  name: string;
  isDir: boolean;
  size: number;
}

type LoadedPreviewData =
  | { mode: 'image'; url: string }
  | { mode: 'video'; url: string; posterUrl?: string | null }
  | { mode: 'audio'; url: string }
  | { mode: 'pdf'; bytes: Uint8Array }
  | { mode: 'spreadsheet'; sheets: ParsedSheet[] }
  | { mode: 'docx'; htmlString: string }
  | { mode: 'pptx'; slides: ParsedSlide[] }
  | { mode: 'zip'; entries: ParsedZipEntry[] }
  | { mode: 'csv'; rows: string[][] }
  | { mode: 'json' | 'xml' | 'markdown' | 'text'; text: string }
  | { mode: 'unsupported'; reason: string };

function resolveViewerMode(msg: ChatMessage): ViewerMode {
  const ext = getFileExtension(msg.mediaName);
  const meta = getFileCategoryMeta(msg.mediaName, msg.mediaMimeType);

  if (msg.mediaType === 'image' || meta.category === 'image') return 'image';
  if (msg.mediaType === 'video' || meta.category === 'video') return 'video';
  if (msg.mediaType === 'audio' || meta.category === 'audio') return 'audio';
  if (ext === 'pdf' || meta.category === 'pdf') return 'pdf';
  if (ext === 'xls' || ext === 'xlsx' || meta.category === 'sheet') return 'spreadsheet';
  if (ext === 'docx') return 'docx';
  if (ext === 'doc') return 'unsupported';
  if (ext === 'pptx') return 'pptx';
  if (ext === 'ppt') return 'unsupported';
  if (ext === 'zip') return 'zip';
  if (ext === 'rar' || ext === '7z') return 'unsupported';
  if (ext === 'csv' || meta.category === 'csv') return 'csv';
  if (ext === 'json') return 'json';
  if (ext === 'xml') return 'xml';
  if (ext === 'md') return 'markdown';
  if (ext === 'txt' || meta.category === 'text') return 'text';
  return 'unsupported';
}

function getUnsupportedReason(fileName?: string | null): string {
  const ext = getFileExtension(fileName).toUpperCase();
  if (ext === 'DOC') {
    return 'Định dạng Word cũ (.doc nhị phân) chưa hỗ trợ dựng trực tiếp trong trình duyệt. Vui lòng tải tệp gốc để mở bằng Microsoft Word hoặc chuyển sang .docx.';
  }
  if (ext === 'PPT') {
    return 'Định dạng PowerPoint cũ (.ppt nhị phân) chưa hỗ trợ dựng trực tiếp trong trình duyệt. Vui lòng tải tệp gốc để mở bằng PowerPoint hoặc chuyển sang .pptx.';
  }
  if (ext === 'RAR' || ext === '7Z') {
    return `Tệp nén định dạng .${ext} chưa có bộ giải nén trực tiếp trên trình duyệt web. Bạn có thể tải tệp gốc về thiết bị để giải nén.`;
  }
  return `Trình duyệt hiện không hỗ trợ xem trước trực tiếp định dạng ${ext ? `.${ext}` : 'này'}. Bạn có thể tải tệp gốc về thiết bị.`;
}

function getExcelColName(index: number): string {
  let n = index;
  let name = '';
  while (n >= 0) {
    name = String.fromCharCode((n % 26) + 65) + name;
    n = Math.floor(n / 26) - 1;
  }
  return name;
}

function parseCsvRows(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.slice(0, 1000);
}

function formatXmlPretty(raw: string): string {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(raw, 'application/xml');
    if (doc.querySelector('parsererror')) return raw;

    const pad = (depth: number) => '  '.repeat(depth);
    const serializeNode = (node: Node, depth: number): string => {
      if (node.nodeType === Node.TEXT_NODE) {
        const trimmed = (node.textContent || '').trim();
        return trimmed ? `${pad(depth)}${trimmed}` : '';
      }
      if (node.nodeType === Node.COMMENT_NODE) {
        return `${pad(depth)}<!--${node.textContent || ''}-->`;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return '';

      const el = node as Element;
      const attrs = Array.from(el.attributes)
        .map((a) => ` ${a.name}="${a.value}"`)
        .join('');
      const children = Array.from(el.childNodes).filter(
        (c) => c.nodeType !== Node.TEXT_NODE || Boolean((c.textContent || '').trim())
      );

      if (children.length === 0) {
        return `${pad(depth)}<${el.tagName}${attrs} />`;
      }
      if (children.length === 1 && children[0].nodeType === Node.TEXT_NODE) {
        return `${pad(depth)}<${el.tagName}${attrs}>${(children[0].textContent || '').trim()}</${el.tagName}>`;
      }
      const inner = children
        .map((c) => serializeNode(c, depth + 1))
        .filter(Boolean)
        .join('\n');
      return `${pad(depth)}<${el.tagName}${attrs}>\n${inner}\n${pad(depth)}</${el.tagName}>`;
    };

    const formatted = serializeNode(doc.documentElement, 0);
    return formatted || raw;
  } catch {
    return raw;
  }
}

/**
 * Converts HTML produced by mammoth into pure React elements via DOMParser,
 * never passing raw HTML into dangerouslySetInnerHTML.
 */
function renderSafeDocxNodes(htmlString: string): React.ReactNode {
  if (typeof DOMParser === 'undefined') return htmlString;
  const parser = new DOMParser();
  const parsed = parser.parseFromString(htmlString, 'text/html');

  const convertNode = (node: Node, key: string): React.ReactNode => {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return null;
    }
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (['script', 'style', 'iframe', 'object', 'embed', 'form'].includes(tag)) {
      return null;
    }

    const children = Array.from(el.childNodes).map((child, idx) =>
      convertNode(child, `${key}-${idx}`)
    );

    switch (tag) {
      case 'h1':
        return (
          <h1 key={key} className="text-xl font-extrabold text-white mt-4 mb-2 leading-snug">
            {children}
          </h1>
        );
      case 'h2':
        return (
          <h2 key={key} className="text-lg font-bold text-white mt-4 mb-2 leading-snug">
            {children}
          </h2>
        );
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6':
        return (
          <h3 key={key} className="text-base font-bold text-white/95 mt-3 mb-1.5 leading-snug">
            {children}
          </h3>
        );
      case 'p':
        return (
          <p key={key} className="text-sm leading-relaxed text-white/88 mb-2.5 break-words">
            {children}
          </p>
        );
      case 'br':
        return <br key={key} />;
      case 'strong':
      case 'b':
        return (
          <strong key={key} className="font-bold text-white">
            {children}
          </strong>
        );
      case 'em':
      case 'i':
        return (
          <em key={key} className="italic">
            {children}
          </em>
        );
      case 'u':
        return (
          <span key={key} className="underline underline-offset-2">
            {children}
          </span>
        );
      case 'ul':
        return (
          <ul key={key} className="list-disc pl-5 space-y-1 text-sm text-white/88 mb-3">
            {children}
          </ul>
        );
      case 'ol':
        return (
          <ol key={key} className="list-decimal pl-5 space-y-1 text-sm text-white/88 mb-3">
            {children}
          </ol>
        );
      case 'li':
        return (
          <li key={key} className="leading-relaxed">
            {children}
          </li>
        );
      case 'blockquote':
        return (
          <blockquote
            key={key}
            className="pl-3 py-1 my-2 border-l-2 border-[#22C55E]/70 text-white/75 italic"
          >
            {children}
          </blockquote>
        );
      case 'table':
        return (
          <div key={key} className="overflow-x-auto my-3 rounded-xl border border-white/15">
            <table className="w-full text-xs border-collapse text-left">{children}</table>
          </div>
        );
      case 'thead':
        return <thead key={key} className="bg-white/10">{children}</thead>;
      case 'tbody':
        return <tbody key={key}>{children}</tbody>;
      case 'tr':
        return <tr key={key} className="border-b border-white/10 last:border-b-0">{children}</tr>;
      case 'th':
        return (
          <th key={key} className="px-3 py-2 font-bold text-white border-r border-white/10 last:border-r-0">
            {children}
          </th>
        );
      case 'td':
        return (
          <td key={key} className="px-3 py-2 text-white/85 border-r border-white/10 last:border-r-0 align-top">
            {children}
          </td>
        );
      case 'img': {
        const src = el.getAttribute('src') || '';
        if (!src.startsWith('data:image/')) return null;
        return (
          <img
            key={key}
            src={src}
            alt={el.getAttribute('alt') || 'Hình ảnh tài liệu'}
            className="max-w-full rounded-xl my-3 border border-white/10"
          />
        );
      }
      case 'a':
        return (
          <span key={key} className="text-[#4ADE80] underline decoration-[#4ADE80]/50">
            {children}
          </span>
        );
      default:
        return <React.Fragment key={key}>{children}</React.Fragment>;
    }
  };

  return Array.from(parsed.body.childNodes).map((child, idx) =>
    convertNode(child, `docx-root-${idx}`)
  );
}

function renderSafeMarkdown(raw: string): React.ReactNode {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const nodes: React.ReactNode[] = [];
  let inCode = false;
  let codeLines: string[] = [];

  const flushCode = (idx: number) => {
    if (codeLines.length === 0) return;
    nodes.push(
      <pre
        key={`code-${idx}`}
        className="p-3.5 my-2.5 rounded-xl bg-black/45 border border-white/10 text-xs font-mono text-emerald-200 overflow-x-auto"
      >
        {codeLines.join('\n')}
      </pre>
    );
    codeLines = [];
  };

  lines.forEach((line, idx) => {
    if (line.trim().startsWith('```')) {
      if (inCode) {
        inCode = false;
        flushCode(idx);
      } else {
        inCode = true;
      }
      return;
    }
    if (inCode) {
      codeLines.push(line);
      return;
    }
    if (line.startsWith('### ')) {
      nodes.push(
        <h3 key={`h3-${idx}`} className="text-base font-bold text-white mt-3 mb-1">
          {line.slice(4)}
        </h3>
      );
    } else if (line.startsWith('## ')) {
      nodes.push(
        <h2 key={`h2-${idx}`} className="text-lg font-bold text-white mt-4 mb-1.5">
          {line.slice(3)}
        </h2>
      );
    } else if (line.startsWith('# ')) {
      nodes.push(
        <h1 key={`h1-${idx}`} className="text-xl font-extrabold text-white mt-4 mb-2">
          {line.slice(2)}
        </h1>
      );
    } else if (line.startsWith('> ')) {
      nodes.push(
        <blockquote
          key={`bq-${idx}`}
          className="pl-3 py-1 my-1.5 border-l-2 border-[#22C55E]/70 text-sm text-white/75 italic"
        >
          {line.slice(2)}
        </blockquote>
      );
    } else if (/^\s*[-*]\s+/.test(line)) {
      nodes.push(
        <li key={`li-${idx}`} className="ml-5 list-disc text-sm text-white/88 leading-relaxed">
          {line.replace(/^\s*[-*]\s+/, '')}
        </li>
      );
    } else if (!line.trim()) {
      nodes.push(<div key={`sp-${idx}`} className="h-2" />);
    } else {
      nodes.push(
        <p key={`p-${idx}`} className="text-sm text-white/88 leading-relaxed break-words">
          {line}
        </p>
      );
    }
  });

  if (inCode) flushCode(lines.length);
  return nodes;
}

function PdfCanvasPages({ bytes, scale }: { bytes: Uint8Array; scale: number }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [rendering, setRendering] = useState(true);
  const [pageCount, setPageCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pdfError, setPdfError] = useState('');

  useEffect(() => {
    let cancelled = false;
    let pdfDoc: any = null;

    async function loadAndRender() {
      setRendering(true);
      setPdfError('');
      try {
        const pdfjsLib = await import('pdfjs-dist');
        pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

        const copy = new Uint8Array(bytes);
        const loadingTask = pdfjsLib.getDocument({ data: copy });
        pdfDoc = await loadingTask.promise;
        if (cancelled) {
          await pdfDoc.destroy?.();
          return;
        }

        const total = pdfDoc.numPages || 0;
        setPageCount(total);
        const container = containerRef.current;
        if (!container) return;
        container.innerHTML = '';

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const containerWidth = Math.max(280, container.clientWidth - 24);

        for (let pageNum = 1; pageNum <= total; pageNum++) {
          if (cancelled) break;
          const page = await pdfDoc.getPage(pageNum);
          if (cancelled) break;

          const baseViewport = page.getViewport({ scale: 1 });
          const fitScale = Math.min(2.2, containerWidth / Math.max(1, baseViewport.width));
          const renderScale = fitScale * scale;
          const viewport = page.getViewport({ scale: renderScale });

          const wrapper = document.createElement('div');
          wrapper.className =
            'mx-auto rounded-xl overflow-hidden bg-white shadow-xl border border-white/10 relative';
          wrapper.style.width = `${Math.floor(viewport.width)}px`;

          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          canvas.className = 'block';

          if (context) {
            context.setTransform(dpr, 0, 0, dpr, 0, 0);
            await page.render({ canvasContext: context, viewport }).promise;
          }

          const footerLabel = document.createElement('div');
          footerLabel.className =
            'px-3 py-1 bg-[#141720] text-white/70 text-[11px] font-semibold text-center tabular-nums border-t border-white/10';
          footerLabel.textContent = `Trang ${pageNum} / ${total}`;

          wrapper.appendChild(canvas);
          wrapper.appendChild(footerLabel);
          container.appendChild(wrapper);
          if (pageNum === 1) setRendering(false);
        }
        if (!cancelled) setRendering(false);
      } catch (err: any) {
        if (!cancelled) {
          setPdfError(err?.message || 'Không thể hiển thị tài liệu PDF này.');
          setRendering(false);
        }
      }
    }

    void loadAndRender();

    return () => {
      cancelled = true;
      if (pdfDoc && typeof pdfDoc.destroy === 'function') {
        void pdfDoc.destroy().catch(() => {});
      }
    };
  }, [bytes, scale]);

  const jumpPage = (delta: number) => {
    const container = containerRef.current;
    if (!container || pageCount <= 0) return;
    const next = Math.max(1, Math.min(pageCount, currentPage + delta));
    setCurrentPage(next);
    const targetEl = container.children[next - 1] as HTMLElement | undefined;
    targetEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (pdfError) {
    return (
      <div className="py-12 text-center space-y-2 text-xs text-red-300">
        <AlertCircle strokeWidth={TAMI_ICON_STROKE} className="w-6 h-6 mx-auto" />
        <p>{pdfError}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {pageCount > 1 && (
        <div className="sticky top-0 z-10 flex items-center justify-center gap-2 py-1.5">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#181B25]/90 backdrop-blur-xl border border-white/12 shadow-lg text-xs text-white">
            <button
              type="button"
              onClick={() => jumpPage(-1)}
              disabled={currentPage <= 1}
              className="w-7 h-7 rounded-lg hover:bg-white/10 flex items-center justify-center disabled:opacity-35"
              aria-label="Trang trước"
            >
              <ChevronLeft strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
            </button>
            <span className="tabular-nums font-bold px-1">
              {currentPage} / {pageCount} trang
            </span>
            <button
              type="button"
              onClick={() => jumpPage(1)}
              disabled={currentPage >= pageCount}
              className="w-7 h-7 rounded-lg hover:bg-white/10 flex items-center justify-center disabled:opacity-35"
              aria-label="Trang sau"
            >
              <ChevronRight strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {rendering && (
        <div className="py-8 flex items-center justify-center gap-2 text-xs text-white/75">
          <TamiGradientSpinner size={18} />
          <span>Đang dựng trang tài liệu PDF...</span>
        </div>
      )}

      <div ref={containerRef} className="space-y-4 overflow-x-auto pb-4" />
    </div>
  );
}

export function InternalFileViewer({
  msg,
  conversation,
  preResolvedUrl,
  senderLabel,
  getDecryptKey,
  onClose,
  onForward,
}: InternalFileViewerProps) {
  const mode = useMemo(() => resolveViewerMode(msg), [msg]);
  const fileMeta = useMemo(
    () => getFileCategoryMeta(msg.mediaName, msg.mediaMimeType),
    [msg.mediaName, msg.mediaMimeType]
  );

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState<LoadedPreviewData | null>(null);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [isDownloading, setIsDownloading] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);

  const ownedBlobUrlRef = useRef<string | null>(null);

  const revokeOwnedBlob = useCallback(() => {
    if (ownedBlobUrlRef.current) {
      URL.revokeObjectURL(ownedBlobUrlRef.current);
      ownedBlobUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    revokeOwnedBlob();
    setLoading(true);
    setError('');
    setData(null);
    setActiveSheetIdx(0);
    setZoom(1);

    async function loadFileContent() {
      try {
        if (mode === 'unsupported') {
          if (!cancelled) {
            setData({ mode: 'unsupported', reason: getUnsupportedReason(msg.mediaName) });
            setLoading(false);
          }
          return;
        }

        // Local demo / static conversation
        if (conversation.id.startsWith('conv-') && preResolvedUrl) {
          if (mode === 'image') {
            setData({ mode: 'image', url: preResolvedUrl });
            setLoading(false);
            return;
          }
          if (mode === 'video') {
            setData({ mode: 'video', url: preResolvedUrl });
            setLoading(false);
            return;
          }
          if (mode === 'audio') {
            setData({ mode: 'audio', url: preResolvedUrl });
            setLoading(false);
            return;
          }
        }

        // Streamed video/audio/image when unencrypted
        if ((mode === 'video' || mode === 'audio' || mode === 'image') && !msg.isEncrypted) {
          let resolvedMediaUrl = preResolvedUrl || '';
          let posterUrl: string | null = null;
          if (!resolvedMediaUrl || resolvedMediaUrl.includes('/authenticated/')) {
            const signed = await fetchAuthorizedChatMediaUrl({
              conversationId: conversation.id,
              messageId: msg.id,
            });
            resolvedMediaUrl = signed.url;
            posterUrl = signed.thumbnailUrl || null;
          }
          if (cancelled) return;
          if (mode === 'video') setData({ mode: 'video', url: resolvedMediaUrl, posterUrl });
          else if (mode === 'audio') setData({ mode: 'audio', url: resolvedMediaUrl });
          else setData({ mode: 'image', url: resolvedMediaUrl });
          setLoading(false);
          return;
        }

        // Fetch authorized & optionally decrypt file bytes
        const decryptKey =
          msg.isEncrypted && msg.mediaIv ? await getDecryptKey(conversation) : null;
        if (msg.isEncrypted && msg.mediaIv && !decryptKey) {
          throw new Error('Không có khóa giải mã cuộc trò chuyện để mở tệp này.');
        }

        const { blob } = await fetchAuthorizedChatFileBlob({
          conversationId: conversation.id,
          messageId: msg.id,
          fileName: msg.mediaName,
          mimeType: msg.mediaMimeType,
          isEncrypted: msg.isEncrypted,
          mediaIv: msg.mediaIv,
          decryptKey,
        });

        if (cancelled) return;

        if (mode === 'image' || mode === 'video' || mode === 'audio') {
          const objUrl = URL.createObjectURL(blob);
          ownedBlobUrlRef.current = objUrl;
          if (mode === 'image') setData({ mode: 'image', url: objUrl });
          else if (mode === 'video') setData({ mode: 'video', url: objUrl });
          else setData({ mode: 'audio', url: objUrl });
          setLoading(false);
          return;
        }

        if (mode === 'pdf') {
          const buffer = await blob.arrayBuffer();
          if (cancelled) return;
          setData({ mode: 'pdf', bytes: new Uint8Array(buffer) });
          setLoading(false);
          return;
        }

        if (mode === 'spreadsheet') {
          const buffer = await blob.arrayBuffer();
          const { parseSpreadsheetBuffer } = await import('@/lib/shared/xlsxReader');
          const workbook = await parseSpreadsheetBuffer(buffer, msg.mediaName || 'workbook.xlsx');
          const sheets: ParsedSheet[] = workbook.sheets.map((sheet) => ({
            name: sheet.name,
            rows: sheet.rows.slice(0, 1000),
          }));
          if (cancelled) return;
          setData({ mode: 'spreadsheet', sheets });
          setLoading(false);
          return;
        }

        if (mode === 'docx') {
          const buffer = await blob.arrayBuffer();
          const mammothMod = await import('mammoth');
          const mammoth = (mammothMod as any).default ?? mammothMod;
          const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
          if (cancelled) return;
          setData({ mode: 'docx', htmlString: result.value || '' });
          setLoading(false);
          return;
        }

        if (mode === 'pptx') {
          const buffer = await blob.arrayBuffer();
          const JSZip = (await import('jszip')).default;
          const zip = await JSZip.loadAsync(buffer);
          const slidePaths = Object.keys(zip.files)
            .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
            .sort((a, b) => {
              const numA = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
              const numB = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
              return numA - numB;
            });

          const parser = new DOMParser();
          const slides: ParsedSlide[] = [];
          for (const path of slidePaths) {
            const xmlText = await zip.files[path].async('string');
            const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
            const pNodes = Array.from(xmlDoc.getElementsByTagNameNS('*', 'p'));
            const paragraphs: string[] = [];
            for (const pNode of pNodes) {
              const tNodes = Array.from(pNode.getElementsByTagNameNS('*', 't'));
              const line = tNodes.map((t) => t.textContent || '').join('').trim();
              if (line) paragraphs.push(line);
            }
            const slideNum = Number(path.match(/slide(\d+)\.xml/i)?.[1] || slides.length + 1);
            slides.push({ slideNumber: slideNum, paragraphs });
          }

          if (cancelled) return;
          setData({ mode: 'pptx', slides });
          setLoading(false);
          return;
        }

        if (mode === 'zip') {
          const buffer = await blob.arrayBuffer();
          const JSZip = (await import('jszip')).default;
          const zip = await JSZip.loadAsync(buffer);
          const entries: ParsedZipEntry[] = Object.values(zip.files)
            .map((entry: any) => ({
              name: entry.name,
              isDir: Boolean(entry.dir),
              size: Number(entry._data?.uncompressedSize || 0),
            }))
            .sort((a, b) => {
              if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
              return a.name.localeCompare(b.name);
            });
          if (cancelled) return;
          setData({ mode: 'zip', entries });
          setLoading(false);
          return;
        }

        // Text-like formats
        const rawText = await blob.slice(0, 1024 * 1024).text();
        if (cancelled) return;

        if (mode === 'csv') {
          setData({ mode: 'csv', rows: parseCsvRows(rawText) });
        } else if (mode === 'json') {
          try {
            const pretty = JSON.stringify(JSON.parse(rawText), null, 2);
            setData({ mode: 'json', text: pretty });
          } catch {
            setData({ mode: 'json', text: rawText });
          }
        } else if (mode === 'xml') {
          setData({ mode: 'xml', text: formatXmlPretty(rawText) });
        } else if (mode === 'markdown') {
          setData({ mode: 'markdown', text: rawText });
        } else {
          setData({ mode: 'text', text: rawText });
        }
        setLoading(false);
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.message || 'Không thể tải và xử lý nội dung tệp này.');
          setLoading(false);
        }
      }
    }

    void loadFileContent();

    return () => {
      cancelled = true;
      revokeOwnedBlob();
    };
  }, [
    msg.id,
    msg.mediaUrl,
    msg.mediaName,
    msg.mediaMimeType,
    msg.isEncrypted,
    msg.mediaIv,
    conversation,
    mode,
    preResolvedUrl,
    getDecryptKey,
    reloadCount,
    revokeOwnedBlob,
  ]);

  const handleDownloadOriginal = async () => {
    if (isDownloading) return;
    setIsDownloading(true);
    try {
      if (conversation.id.startsWith('conv-') && preResolvedUrl) {
        const a = document.createElement('a');
        a.href = preResolvedUrl;
        a.download = msg.mediaName || 'tami-attachment';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return;
      }
      const key = msg.isEncrypted && msg.mediaIv ? await getDecryptKey(conversation) : null;
      await downloadAuthorizedChatFile({
        conversationId: conversation.id,
        messageId: msg.id,
        fileName: msg.mediaName,
        mimeType: msg.mediaMimeType,
        isEncrypted: msg.isEncrypted,
        mediaIv: msg.mediaIv,
        decryptKey: key,
      });
    } finally {
      setIsDownloading(false);
    }
  };

  const supportsZoom =
    !loading &&
    !error &&
    data !== null &&
    ['image', 'pdf', 'spreadsheet', 'docx', 'pptx', 'csv', 'json', 'xml', 'markdown', 'text'].includes(
      data.mode
    );

  const activeSheet =
    data?.mode === 'spreadsheet' ? data.sheets[activeSheetIdx] || data.sheets[0] : null;
  const maxColsInSheet = useMemo(() => {
    if (!activeSheet) return 0;
    return activeSheet.rows.reduce((max, r) => Math.max(max, r.length), 0);
  }, [activeSheet]);

  return (
    <div
      className="fixed inset-0 z-[130] bg-[#101219]/96 backdrop-blur-2xl flex flex-col text-white"
      role="dialog"
      aria-modal="true"
      aria-label={msg.mediaName || 'Trình xem tệp Tami'}
    >
      {/* Top Header Bar */}
      <header className="shrink-0 flex items-center justify-between gap-2 px-3 sm:px-5 py-2.5 border-b border-white/10 bg-[#151822]/90 backdrop-blur-xl">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-xs font-bold text-white inline-flex items-center gap-1.5 shrink-0 transition-colors"
            aria-label="Quay lại cuộc trò chuyện"
          >
            <ArrowLeft strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
            <span className="hidden sm:inline">Quay lại</span>
          </button>

          <FileFormatSvgIcon
            fileName={msg.mediaName}
            mimeType={msg.mediaMimeType}
            size={30}
          />

          <div className="min-w-0 flex-1">
            <h2 className="text-xs sm:text-sm font-bold text-white truncate">
              {msg.mediaName || 'Tệp đính kèm'}
            </h2>
            <p className="text-[11px] text-white/60 tabular-nums truncate">
              {fileMeta.label}
              {msg.mediaSize ? ` · ${formatFileSize(msg.mediaSize)}` : ''}
              {msg.createdAt ? ` · ${msg.createdAt}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {supportsZoom && (
            <div className="hidden md:flex items-center gap-1 px-1.5 py-1 rounded-xl bg-white/[0.06] border border-white/10">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                aria-label="Thu nhỏ"
                className="w-7 h-7 rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <ZoomOut strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                title="Đặt lại 100%"
                className="px-1.5 text-[11px] font-bold tabular-nums text-white/85 hover:text-white"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
                aria-label="Phóng to"
                className="w-7 h-7 rounded-lg hover:bg-white/10 flex items-center justify-center"
              >
                <ZoomIn strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {onForward && !msg.id.startsWith('temp-') && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onForward(msg);
              }}
              aria-label="Chuyển tiếp tệp"
              title="Chuyển tiếp"
              className="h-10 px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-xs font-bold text-white inline-flex items-center gap-1.5"
            >
              <Forward strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
              <span className="hidden sm:inline">Chuyển tiếp</span>
            </button>
          )}

          {!conversation.id.startsWith('conv-') && (
            <GradientButton
              size="sm"
              onClick={() => void handleDownloadOriginal()}
              disabled={isDownloading}
            >
              {isDownloading ? (
                <TamiGradientSpinner size={14} />
              ) : (
                <Download strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">Tải về</span>
            </GradientButton>
          )}
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 min-h-0 overflow-auto p-3 sm:p-6">
        {loading ? (
          <div className="h-full min-h-[260px] flex flex-col items-center justify-center gap-3 text-center">
            <div className="w-14 h-14 rounded-2xl bg-white/[0.06] border border-white/10 flex items-center justify-center">
              <TamiGradientSpinner size={26} />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-bold text-white">Đang tải và xử lý nội dung tệp</p>
              <p className="text-xs text-white/60">
                {msg.isEncrypted
                  ? 'Đang giải mã và kiểm tra định dạng an toàn...'
                  : 'Vui lòng chờ trong giây lát...'}
              </p>
            </div>
          </div>
        ) : error ? (
          <div className="h-full min-h-[260px] flex flex-col items-center justify-center gap-3 text-center max-w-md mx-auto">
            <div className="w-12 h-12 rounded-2xl bg-red-500/15 border border-red-500/30 text-red-400 flex items-center justify-center">
              <AlertCircle strokeWidth={TAMI_ICON_STROKE} className="w-6 h-6" />
            </div>
            <p className="text-sm font-bold text-white">Không thể xem trước tệp</p>
            <p className="text-xs text-red-300/90 leading-relaxed">{error}</p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setReloadCount((c) => c + 1)}
                className="h-10 px-4 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-[#4ADE80] inline-flex items-center gap-1.5 border border-white/15"
              >
                <RotateCcw strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                <span>Thử lại</span>
              </button>
              {!conversation.id.startsWith('conv-') && (
                <GradientButton size="sm" onClick={() => void handleDownloadOriginal()}>
                  <Download strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                  <span>Tải tệp gốc</span>
                </GradientButton>
              )}
            </div>
          </div>
        ) : data?.mode === 'image' ? (
          <div className="min-h-full flex items-center justify-center">
            <img
              src={data.url}
              alt={msg.mediaName || 'Hình ảnh'}
              referrerPolicy="no-referrer"
              style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
              onDoubleClick={() => setZoom((z) => (z === 1 ? 1.75 : 1))}
              className="max-w-full max-h-[82dvh] rounded-2xl object-contain shadow-2xl transition-transform duration-150 cursor-zoom-in"
            />
          </div>
        ) : data?.mode === 'video' ? (
          <div className="max-w-4xl mx-auto flex flex-col items-center justify-center min-h-full">
            <TamiVideoPlayer
              src={data.url}
              poster={data.posterUrl}
              title={msg.mediaName || 'Video'}
              initialDurationSec={msg.audioDuration || msg.mediaDuration || 0}
              autoPlay
              className="w-full"
              maxHeightClass="max-h-[76dvh]"
              onRetrySource={() => setReloadCount((c) => c + 1)}
            />
          </div>
        ) : data?.mode === 'audio' ? (
          <div className="min-h-full flex items-center justify-center">
            <TamiAudioPlayer
              src={data.url}
              title={msg.mediaName}
              artist={senderLabel}
              mimeType={msg.mediaMimeType}
              fileSize={msg.mediaSize}
              initialDurationSec={msg.audioDuration || msg.mediaDuration || 0}
              isVoiceMessage={Boolean(
                (msg.mediaName &&
                  (msg.mediaName.startsWith('voice-') || msg.mediaName.startsWith('voice-note-'))) ||
                  msg.mediaMimeType?.includes('webm') ||
                  msg.mediaMimeType?.includes('ogg')
              )}
              autoPlay
              variant="viewer"
              onRetrySource={() => setReloadCount((c) => c + 1)}
            />
          </div>
        ) : data?.mode === 'pdf' ? (
          <div className="max-w-4xl mx-auto">
            <PdfCanvasPages bytes={data.bytes} scale={zoom} />
          </div>
        ) : data?.mode === 'spreadsheet' ? (
          <div className="max-w-6xl mx-auto space-y-3">
            {/* Multi-sheet tabs */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-bold shrink-0">
                <FileSpreadsheet strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
                <span>{data.sheets.length} trang tính</span>
              </div>
              {data.sheets.map((sheet, idx) => (
                <button
                  key={`${sheet.name}-${idx}`}
                  type="button"
                  onClick={() => setActiveSheetIdx(idx)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-colors ${
                    idx === activeSheetIdx
                      ? 'tami-accent-gradient text-white shadow-sm'
                      : 'bg-white/[0.07] hover:bg-white/[0.14] text-white/75'
                  }`}
                >
                  {sheet.name}
                </button>
              ))}
            </div>

            {!activeSheet || activeSheet.rows.length === 0 ? (
              <div className="py-16 text-center rounded-2xl bg-white/[0.04] border border-white/10 text-xs text-white/65">
                Trang tính này không có dữ liệu.
              </div>
            ) : (
              <div className="rounded-2xl border border-white/12 bg-[#161923] overflow-auto max-h-[74dvh] shadow-xl">
                <table
                  className="border-collapse text-left tabular-nums"
                  style={{ fontSize: `${Math.round(12 * zoom)}px` }}
                >
                  <thead className="sticky top-0 z-10 bg-[#1E2230] text-white/80">
                    <tr>
                      <th className="sticky left-0 z-20 bg-[#1E2230] px-2.5 py-2 border-b border-r border-white/12 text-[11px] font-bold text-center min-w-[44px]">
                        #
                      </th>
                      {Array.from({ length: Math.max(1, maxColsInSheet) }).map((_, colIdx) => (
                        <th
                          key={`col-${colIdx}`}
                          className="px-3 py-2 border-b border-r border-white/12 text-[11px] font-bold text-center min-w-[110px]"
                        >
                          {getExcelColName(colIdx)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {activeSheet.rows.map((row, rowIdx) => (
                      <tr
                        key={`row-${rowIdx}`}
                        className={rowIdx === 0 ? 'bg-white/[0.04] font-semibold' : 'hover:bg-white/[0.03]'}
                      >
                        <td className="sticky left-0 z-10 bg-[#1A1E2B] px-2.5 py-1.5 border-b border-r border-white/10 text-[11px] text-white/55 text-center">
                          {rowIdx + 1}
                        </td>
                        {Array.from({ length: Math.max(1, maxColsInSheet) }).map((_, colIdx) => (
                          <td
                            key={`cell-${rowIdx}-${colIdx}`}
                            className="px-3 py-1.5 border-b border-r border-white/10 text-white/90 whitespace-pre-wrap break-words max-w-[320px] align-top"
                          >
                            {row[colIdx] ?? ''}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : data?.mode === 'docx' ? (
          <div
            className="max-w-3xl mx-auto rounded-2xl bg-[#181B25] border border-white/12 p-5 sm:p-8 shadow-2xl"
            style={{ fontSize: `${Math.round(15 * zoom)}px` }}
          >
            {data.htmlString.trim() ? (
              renderSafeDocxNodes(data.htmlString)
            ) : (
              <p className="text-xs text-white/60 text-center py-10">
                Tài liệu Word không chứa nội dung văn bản.
              </p>
            )}
          </div>
        ) : data?.mode === 'pptx' ? (
          <div className="max-w-4xl mx-auto space-y-4">
            <div className="flex items-center gap-2 text-xs font-bold text-orange-300">
              <Presentation strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
              <span>Bản trình bày · {data.slides.length} trang chiếu</span>
            </div>
            {data.slides.length === 0 ? (
              <div className="py-16 text-center rounded-2xl bg-white/[0.04] border border-white/10 text-xs text-white/65">
                Không trích xuất được nội dung trang chiếu từ tệp này.
              </div>
            ) : (
              data.slides.map((slide) => (
                <div
                  key={slide.slideNumber}
                  className="rounded-2xl bg-[#181B25] border border-white/12 p-5 sm:p-6 shadow-xl space-y-2.5"
                  style={{ fontSize: `${Math.round(14 * zoom)}px` }}
                >
                  <div className="flex items-center justify-between border-b border-white/10 pb-2">
                    <span className="text-xs font-extrabold text-[#4ADE80] tabular-nums">
                      Slide {slide.slideNumber}
                    </span>
                    <span className="text-[11px] text-white/50 tabular-nums">
                      {slide.paragraphs.length} đoạn nội dung
                    </span>
                  </div>
                  {slide.paragraphs.length === 0 ? (
                    <p className="text-xs text-white/50 italic">
                      (Trang chiếu chỉ chứa hình ảnh hoặc bố cục đồ họa)
                    </p>
                  ) : (
                    slide.paragraphs.map((p, idx) => (
                      <p
                        key={`sp-${slide.slideNumber}-${idx}`}
                        className={
                          idx === 0
                            ? 'text-base font-bold text-white leading-snug'
                            : 'text-sm text-white/85 leading-relaxed'
                        }
                      >
                        {p}
                      </p>
                    ))
                  )}
                </div>
              ))
            )}
          </div>
        ) : data?.mode === 'zip' ? (
          <div className="max-w-3xl mx-auto rounded-2xl bg-[#181B25] border border-white/12 overflow-hidden shadow-xl">
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2 bg-white/[0.03]">
              <div className="flex items-center gap-2 text-xs font-bold text-purple-300">
                <Archive strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                <span>Danh sách tệp trong gói nén ZIP</span>
              </div>
              <span className="text-[11px] text-white/60 tabular-nums">
                {data.entries.length} mục
              </span>
            </div>
            {data.entries.length === 0 ? (
              <p className="py-12 text-center text-xs text-white/60">Tệp nén rỗng.</p>
            ) : (
              <div className="divide-y divide-white/[0.07] max-h-[70dvh] overflow-y-auto">
                {data.entries.map((entry) => (
                  <div
                    key={entry.name}
                    className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-white/[0.03]"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {entry.isDir ? (
                        <Folder strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-amber-400 shrink-0" />
                      ) : (
                        <FileIcon strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4 text-sky-300 shrink-0" />
                      )}
                      <span className="truncate text-white/90 font-medium">{entry.name}</span>
                    </div>
                    {!entry.isDir && entry.size > 0 && (
                      <span className="text-[11px] text-white/55 tabular-nums shrink-0">
                        {formatFileSize(entry.size)}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : data?.mode === 'csv' ? (
          <div className="max-w-6xl mx-auto rounded-2xl border border-white/12 bg-[#161923] overflow-auto max-h-[78dvh] shadow-xl">
            <table
              className="w-full border-collapse text-left tabular-nums"
              style={{ fontSize: `${Math.round(12 * zoom)}px` }}
            >
              <tbody>
                {data.rows.map((row, rIdx) => (
                  <tr
                    key={`csv-r-${rIdx}`}
                    className={
                      rIdx === 0
                        ? 'bg-[#1E2230] font-bold text-white sticky top-0'
                        : 'hover:bg-white/[0.03] border-t border-white/10'
                    }
                  >
                    {row.map((cell, cIdx) => (
                      <td
                        key={`csv-c-${rIdx}-${cIdx}`}
                        className="px-3 py-2 border-r border-white/10 last:border-r-0 text-white/88 whitespace-pre-wrap break-words max-w-[300px]"
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : data?.mode === 'markdown' ? (
          <div
            className="max-w-3xl mx-auto rounded-2xl bg-[#181B25] border border-white/12 p-5 sm:p-8 shadow-2xl"
            style={{ fontSize: `${Math.round(14 * zoom)}px` }}
          >
            {renderSafeMarkdown(data.text)}
          </div>
        ) : data?.mode === 'json' || data?.mode === 'xml' || data?.mode === 'text' ? (
          <pre
            className="max-w-5xl mx-auto rounded-2xl bg-[#161923] border border-white/12 p-4 sm:p-6 font-mono text-white/90 whitespace-pre-wrap break-words overflow-auto shadow-xl leading-relaxed"
            style={{ fontSize: `${Math.round(13 * zoom)}px` }}
          >
            {data.text}
          </pre>
        ) : (
          <div className="h-full min-h-[280px] flex flex-col items-center justify-center gap-4 text-center max-w-md mx-auto">
            <FileFormatSvgIcon
              fileName={msg.mediaName}
              mimeType={msg.mediaMimeType}
              size={64}
            />
            <div className="space-y-1.5">
              <p className="text-sm font-bold text-white">{msg.mediaName || 'Tệp đính kèm'}</p>
              <p className="text-xs text-white/70 leading-relaxed">
                {data?.mode === 'unsupported'
                  ? data.reason
                  : getUnsupportedReason(msg.mediaName)}
              </p>
              <p className="text-[11px] text-white/50 tabular-nums">
                {fileMeta.label}
                {msg.mediaSize ? ` · ${formatFileSize(msg.mediaSize)}` : ''}
              </p>
            </div>
            {!conversation.id.startsWith('conv-') && (
              <GradientButton size="md" onClick={() => void handleDownloadOriginal()}>
                {isDownloading ? (
                  <TamiGradientSpinner size={15} />
                ) : (
                  <Download strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
                )}
                <span>Tải tệp gốc về thiết bị</span>
              </GradientButton>
            )}
          </div>
        )}
      </main>

      {/* Mobile Bottom Zoom Bar when needed */}
      {supportsZoom && (
        <div className="md:hidden shrink-0 px-4 py-2 border-t border-white/10 bg-[#151822]/90 flex items-center justify-between">
          <span className="text-[11px] text-white/60">Thu phóng nội dung</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
              aria-label="Thu nhỏ"
              className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center"
            >
              <ZoomOut strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="px-2 text-xs font-bold tabular-nums text-white"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
              aria-label="Phóng to"
              className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center"
            >
              <ZoomIn strokeWidth={TAMI_ICON_STROKE} className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
