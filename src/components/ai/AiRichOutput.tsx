import React, { useMemo, useState } from 'react';
import { AlertCircle, Check, CheckCircle2, Code2, Copy, Download, Wrench } from 'lucide-react';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';
import type { AiToolExecutionTrace } from '@/src/types/tami';

interface AiRichOutputProps {
  title: string;
  text: string;
  provider?: string;
  model?: string;
  requestId?: string;
  toolExecutions?: AiToolExecutionTrace[];
  copied?: boolean;
  onCopy: () => void;
  downloadFilename?: string;
  extraAction?: React.ReactNode;
}

const CODE_KEYWORDS = new Set([
  'import',
  'export',
  'from',
  'default',
  'const',
  'let',
  'var',
  'function',
  'async',
  'await',
  'return',
  'if',
  'else',
  'for',
  'while',
  'switch',
  'case',
  'break',
  'continue',
  'try',
  'catch',
  'finally',
  'throw',
  'new',
  'class',
  'extends',
  'implements',
  'interface',
  'type',
  'enum',
  'public',
  'private',
  'protected',
  'readonly',
  'true',
  'false',
  'null',
  'undefined',
  'def',
  'elif',
  'None',
  'True',
  'False',
  'SELECT',
  'FROM',
  'WHERE',
  'INSERT',
  'UPDATE',
  'DELETE',
  'JOIN',
  'ON',
  'GROUP',
  'ORDER',
  'BY',
  'CREATE',
  'TABLE',
]);

function renderHighlightedLine(line: string, lineIdx: number): React.ReactNode {
  const tokenRegex =
    /(\/\/.*$|#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${lineIdx}-${match.index}`;

    if (token.startsWith('//') || token.startsWith('#')) {
      nodes.push(
        <span key={key} className="text-slate-400 italic">
          {token}
        </span>
      );
    } else if (token.startsWith('"') || token.startsWith("'") || token.startsWith('`')) {
      nodes.push(
        <span key={key} className="text-emerald-400">
          {token}
        </span>
      );
    } else if (/^\d/.test(token)) {
      nodes.push(
        <span key={key} className="text-amber-300">
          {token}
        </span>
      );
    } else if (CODE_KEYWORDS.has(token)) {
      nodes.push(
        <span key={key} className="text-[#4ADE80] font-semibold">
          {token}
        </span>
      );
    } else if (/^[A-Z][A-Za-z0-9_]*$/.test(token)) {
      nodes.push(
        <span key={key} className="text-sky-300">
          {token}
        </span>
      );
    } else {
      nodes.push(
        <span key={key} className="text-slate-100">
          {token}
        </span>
      );
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }

  return nodes.length > 0 ? nodes : ' ';
}

function renderInlineFormatting(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded-md bg-black/15 dark:bg-white/10 font-mono text-[0.86em] text-[var(--tami-accent-text)]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
      return (
        <strong key={idx} className="font-extrabold text-[var(--tami-text-primary)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

type Segment =
  | { kind: 'text'; content: string }
  | { kind: 'code'; lang: string; content: string };

function splitCodeBlocks(raw: string): Segment[] {
  const segments: Segment[] = [];
  const fenceRegex = /```([A-Za-z0-9_+-]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRegex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      const before = raw.slice(lastIndex, match.index).trim();
      if (before) segments.push({ kind: 'text', content: before });
    }
    segments.push({
      kind: 'code',
      lang: match[1] || 'code',
      content: match[2].replace(/\n$/, ''),
    });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < raw.length) {
    const tail = raw.slice(lastIndex).trim();
    if (tail) segments.push({ kind: 'text', content: tail });
  }

  if (segments.length === 0 && raw.trim()) {
    segments.push({ kind: 'text', content: raw });
  }
  return segments;
}

export function AiRichOutput({
  title,
  text,
  provider,
  model,
  requestId,
  toolExecutions,
  copied = false,
  onCopy,
  downloadFilename,
  extraAction,
}: AiRichOutputProps) {
  const [copiedCodeIdx, setCopiedCodeIdx] = useState<number | null>(null);
  const segments = useMemo(() => splitCodeBlocks(text), [text]);

  const handleCopyCodeBlock = async (code: string, idx: number) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCodeIdx(idx);
      window.setTimeout(() => {
        setCopiedCodeIdx((prev) => (prev === idx ? null : prev));
      }, 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleDownload = () => {
    if (!downloadFilename) return;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = downloadFilename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rounded-2xl p-4 sm:p-5 tami-glass border border-[var(--tami-glass-border)] space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--tami-divider)]">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="text-xs font-extrabold uppercase tracking-wider tami-gradient-text">
            {title}
          </span>
          {(provider || model) && (
            <span className="px-2 py-0.5 rounded-lg tami-glass-subtle text-[10px] font-bold text-[var(--tami-text-muted)] truncate">
              {[provider?.toUpperCase(), model].filter(Boolean).join(' · ')}
            </span>
          )}
          {requestId && (
            <span
              title={`Request ID: ${requestId}`}
              className="px-2 py-0.5 rounded-lg tami-glass-subtle text-[10px] font-mono text-[var(--tami-text-muted)]"
            >
              {requestId}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {extraAction}
          {downloadFilename && (
            <button
              type="button"
              onClick={handleDownload}
              className="px-3 py-1.5 rounded-xl tami-glass-btn text-[11px] font-bold inline-flex items-center gap-1.5"
            >
              <Download strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
              <span>Tải về</span>
            </button>
          )}
          <button
            type="button"
            onClick={onCopy}
            className="px-3 py-1.5 rounded-xl tami-glass-btn text-[11px] font-bold inline-flex items-center gap-1.5"
          >
            {copied ? (
              <Check strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <Copy strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
            )}
            <span>{copied ? 'Đã sao chép' : 'Sao chép'}</span>
          </button>
        </div>
      </div>

      {toolExecutions && toolExecutions.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pb-1">
          {toolExecutions.map((trace, i) => (
            <span
              key={`${trace.name}-${i}`}
              title={trace.summary}
              className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border inline-flex items-center gap-1.5 ${
                trace.ok
                  ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-400'
                  : 'bg-red-500/12 border-red-500/30 text-red-400'
              }`}
            >
              {trace.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              )}
              <Wrench className="w-3 h-3 shrink-0 opacity-75" />
              <span>{trace.name}</span>
              <span className="opacity-75 font-normal truncate max-w-[220px]">
                · {trace.summary} ({trace.durationMs}ms)
              </span>
            </span>
          ))}
        </div>
      )}

      <div className="space-y-3 text-sm leading-relaxed text-[var(--tami-text-primary)]">
        {segments.map((seg, idx) =>
          seg.kind === 'code' ? (
            <div
              key={idx}
              className="rounded-2xl overflow-hidden bg-[#0e1118] border border-white/15 shadow-inner"
            >
              <div className="px-3.5 py-2 bg-white/5 border-b border-white/10 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold text-amber-300 uppercase">
                  <Code2 className="w-3.5 h-3.5" />
                  <span>{seg.lang}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyCodeBlock(seg.content, idx)}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-bold text-slate-200 inline-flex items-center gap-1.5 transition-colors"
                >
                  {copiedCodeIdx === idx ? (
                    <Check className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{copiedCodeIdx === idx ? 'Đã chép' : 'Sao chép code'}</span>
                </button>
              </div>
              <pre className="p-3.5 overflow-x-auto text-xs sm:text-[13px] font-mono leading-relaxed">
                <code>
                  {seg.content.split('\n').map((line, lineIdx) => (
                    <div key={lineIdx} className="table-row">
                      <span className="table-cell pr-3 select-none text-slate-600 text-right tabular-nums">
                        {lineIdx + 1}
                      </span>
                      <span className="table-cell whitespace-pre">
                        {renderHighlightedLine(line, lineIdx)}
                      </span>
                    </div>
                  ))}
                </code>
              </pre>
            </div>
          ) : (
            <div key={idx} className="space-y-1.5 break-words">
              {seg.content.split('\n').map((line, lIdx) => {
                const trimmed = line.trim();
                if (!trimmed) return <div key={lIdx} className="h-1.5" />;
                if (trimmed.startsWith('### ') || trimmed.startsWith('## ') || trimmed.startsWith('# ')) {
                  const heading = trimmed.replace(/^#{1,4}\s+/, '');
                  return (
                    <h4
                      key={lIdx}
                      className="text-sm font-extrabold text-[var(--tami-accent-text)] pt-1"
                    >
                      {renderInlineFormatting(heading)}
                    </h4>
                  );
                }
                return (
                  <p key={lIdx} className="text-sm leading-relaxed text-[var(--tami-text-primary)]">
                    {renderInlineFormatting(line)}
                  </p>
                );
              })}
            </div>
          )
        )}
      </div>
    </div>
  );
}
