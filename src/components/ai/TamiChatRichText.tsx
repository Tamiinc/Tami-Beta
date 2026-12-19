import React, { useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { Check, Copy } from 'lucide-react';
import { TAMI_ICON_STROKE } from '@/src/components/ui/TamiIcons';

/**
 * Renders LaTeX expressions safely via KaTeX with trust disabled
 * and without injecting untrusted raw HTML into React.
 */
function LatexMath({ expr, displayMode }: { expr: string; displayMode: boolean }) {
  const containerRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    try {
      katex.render(expr.trim(), el, {
        displayMode,
        throwOnError: false,
        trust: false,
        strict: false,
      });
    } catch {
      el.textContent = displayMode ? `$$${expr}$$` : `$${expr}$`;
    }
  }, [expr, displayMode]);

  if (displayMode) {
    return (
      <div className="my-2.5 px-3.5 py-3 rounded-2xl bg-[#0B0E15]/85 border border-white/[0.09] overflow-x-auto text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] [&_.katex]:text-[#F1F5F9] [&_.katex]:text-[1.03em] [&_.katex-display]:m-0">
        <span ref={containerRef} className="inline-block min-w-0" />
      </div>
    );
  }

  return (
    <span
      ref={containerRef}
      className="inline-block align-baseline px-0.5 [&_.katex]:text-[#F8FAFC] [&_.katex]:text-[1.01em]"
    />
  );
}

const LANGUAGE_LABELS: Record<string, string> = {
  js: 'JavaScript',
  javascript: 'JavaScript',
  jsx: 'JSX',
  ts: 'TypeScript',
  typescript: 'TypeScript',
  tsx: 'TSX',
  py: 'Python',
  python: 'Python',
  sh: 'Bash',
  bash: 'Bash',
  zsh: 'Shell',
  shell: 'Shell',
  sql: 'SQL',
  html: 'HTML',
  xml: 'XML',
  css: 'CSS',
  scss: 'SCSS',
  json: 'JSON',
  yaml: 'YAML',
  yml: 'YAML',
  md: 'Markdown',
  markdown: 'Markdown',
  java: 'Java',
  kt: 'Kotlin',
  kotlin: 'Kotlin',
  swift: 'Swift',
  go: 'Go',
  golang: 'Go',
  rs: 'Rust',
  rust: 'Rust',
  c: 'C',
  cpp: 'C++',
  'c++': 'C++',
  cs: 'C#',
  csharp: 'C#',
  php: 'PHP',
  rb: 'Ruby',
  ruby: 'Ruby',
  latex: 'LaTeX',
  tex: 'LaTeX',
  text: 'Văn bản',
  txt: 'Văn bản',
};

const CODE_KEYWORDS = new Set([
  'as', 'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
  'def', 'default', 'delete', 'do', 'elif', 'else', 'enum', 'except', 'export',
  'extends', 'finally', 'fn', 'for', 'from', 'fun', 'func', 'function', 'global',
  'if', 'implements', 'import', 'in', 'instanceof', 'interface', 'is', 'lambda',
  'let', 'match', 'new', 'not', 'of', 'or', 'and', 'package', 'pass', 'private',
  'protected', 'public', 'raise', 'readonly', 'return', 'static', 'struct', 'super',
  'switch', 'this', 'self', 'throw', 'throws', 'try', 'type', 'typeof', 'use', 'val',
  'var', 'void', 'while', 'with', 'yield',
  // SQL keywords
  'select', 'where', 'insert', 'into', 'values', 'update', 'set', 'join', 'left',
  'right', 'inner', 'outer', 'on', 'group', 'order', 'by', 'limit', 'having',
  'create', 'table', 'alter', 'drop', 'distinct', 'union', 'all', 'and', 'or', 'desc', 'asc',
]);

const CODE_LITERALS = new Set([
  'true', 'false', 'null', 'undefined', 'none', 'True', 'False', 'None', 'NaN', 'Infinity',
]);

interface TokenSpan {
  text: string;
  className?: string;
}

function tokenizeCodeLine(line: string, lang: string): TokenSpan[] {
  const tokens: TokenSpan[] = [];
  const lowerLang = lang.toLowerCase();
  const isHashComment =
    lowerLang === 'py' ||
    lowerLang === 'python' ||
    lowerLang === 'sh' ||
    lowerLang === 'bash' ||
    lowerLang === 'zsh' ||
    lowerLang === 'shell' ||
    lowerLang === 'yaml' ||
    lowerLang === 'yml' ||
    lowerLang === 'rb' ||
    lowerLang === 'ruby';
  const isSqlComment = lowerLang === 'sql';
  const isPlain = lowerLang === 'text' || lowerLang === 'txt';

  if (isPlain) return [{ text: line }];

  const pushToken = (text: string, className?: string) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.className === className) {
      prev.text += text;
    } else {
      tokens.push({ text, className });
    }
  };

  let i = 0;
  const len = line.length;

  while (i < len) {
    const rest = line.slice(i);

    // Line comments
    if (
      rest.startsWith('//') ||
      (isHashComment && rest.startsWith('#')) ||
      (isSqlComment && rest.startsWith('--'))
    ) {
      pushToken(rest, 'text-[#64748B] italic');
      break;
    }

    // Inline block comment /* ... */
    if (rest.startsWith('/*')) {
      const end = rest.indexOf('*/', 2);
      if (end >= 0) {
        pushToken(rest.slice(0, end + 2), 'text-[#64748B] italic');
        i += end + 2;
        continue;
      }
      pushToken(rest, 'text-[#64748B] italic');
      break;
    }

    // Strings: ", ', `
    const ch = line[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < len) {
        if (line[j] === '\\' && j + 1 < len) {
          j += 2;
          continue;
        }
        if (line[j] === ch) {
          j += 1;
          break;
        }
        j += 1;
      }
      pushToken(line.slice(i, j), 'text-[#86EFAC]');
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[A-Za-z0-9_$]/.test(line[i - 1]))) {
      const match = rest.match(/^(?:0x[0-9a-fA-F]+|[0-9]+(?:\.[0-9]+)?)/);
      if (match) {
        pushToken(match[0], 'text-[#FDBA74]');
        i += match[0].length;
        continue;
      }
    }

    // Identifiers / keywords / function calls
    if (/[A-Za-z_$]/.test(ch)) {
      const match = rest.match(/^[A-Za-z_$][A-Za-z0-9_$]*/);
      if (match) {
        const word = match[0];
        const nextChar = line[i + word.length];
        if (CODE_LITERALS.has(word)) {
          pushToken(word, 'text-[#F472B6] font-medium');
        } else if (CODE_KEYWORDS.has(word) || (lowerLang === 'sql' && CODE_KEYWORDS.has(word.toLowerCase()))) {
          pushToken(word, 'text-[#C084FC] font-medium');
        } else if (nextChar === '(') {
          pushToken(word, 'text-[#60A5FA]');
        } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word) && word.length > 1) {
          pushToken(word, 'text-[#FDE68A]');
        } else {
          pushToken(word, 'text-[#E2E8F0]');
        }
        i += word.length;
        continue;
      }
    }

    // Operators / punctuation
    if (/[{}()[\].,;:+\-*/%=<>!&|?^~]/.test(ch)) {
      pushToken(ch, 'text-[#94A3B8]');
      i += 1;
      continue;
    }

    pushToken(ch, 'text-[#E2E8F0]');
    i += 1;
  }

  return tokens;
}

/**
 * Polished dark editor card for fenced code blocks with line numbers,
 * safe syntax highlighting, smooth horizontal scroll, and copy button.
 */
function CodeBlockCard({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState(false);
  const cleanCode = useMemo(() => code.replace(/\r\n/g, '\n').replace(/\n$/, ''), [code]);
  const lines = useMemo(() => cleanCode.split('\n'), [cleanCode]);
  const rawLang = language.trim().toLowerCase();
  const displayLang = LANGUAGE_LABELS[rawLang] || (language.trim() ? language.trim() : 'Code');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(cleanCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="my-2.5 rounded-2xl bg-[#070A10] border border-white/[0.12] overflow-hidden shadow-[0_12px_32px_-14px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.06)]">
      {/* Editor Chrome Header */}
      <div className="px-3.5 py-2 bg-white/[0.04] border-b border-white/[0.08] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
            <span className="w-2.5 h-2.5 rounded-full bg-[#FF5F56]/75" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#FFBD2E]/75" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#27C93F]/75" />
          </div>
          <span className="text-[11px] font-semibold tracking-wide text-[#CBD5E1] truncate font-mono">
            {displayLang}
          </span>
        </div>

        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label="Sao chép mã nguồn"
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors shrink-0 ${
            copied
              ? 'bg-[#16A34A]/20 border-[#22C55E]/40 text-[#4ADE80]'
              : 'bg-white/[0.05] hover:bg-white/[0.11] border-white/[0.10] text-[#CBD5E1] hover:text-white'
          }`}
        >
          {copied ? (
            <>
              <Check strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
              <span>Đã chép</span>
            </>
          ) : (
            <>
              <Copy strokeWidth={TAMI_ICON_STROKE} className="w-3.5 h-3.5" />
              <span>Sao chép</span>
            </>
          )}
        </button>
      </div>

      {/* Code Content with Line Number Gutter */}
      <div className="overflow-x-auto py-3">
        <pre className="m-0 font-mono text-[12.5px] leading-[1.68] min-w-max">
          <code>
            {lines.map((line, idx) => {
              const lineTokens = tokenizeCodeLine(line, rawLang);
              return (
                <div key={idx} className="flex pr-4 hover:bg-white/[0.025] transition-colors">
                  {lines.length > 1 && (
                    <span
                      aria-hidden="true"
                      className="w-10 pr-3 text-right select-none shrink-0 text-[#475569] tabular-nums text-[11.5px]"
                    >
                      {idx + 1}
                    </span>
                  )}
                  <span className={lines.length > 1 ? 'pl-1' : 'pl-4'}>
                    {lineTokens.length > 0 ? (
                      lineTokens.map((tok, tIdx) => (
                        <span key={tIdx} className={tok.className}>
                          {tok.text}
                        </span>
                      ))
                    ) : (
                      '\u200B'
                    )}
                  </span>
                </div>
              );
            })}
          </code>
        </pre>
      </div>
    </div>
  );
}

/**
 * Finds the matching closing `$` for inline LaTeX while avoiding currency values like "$5 and $10".
 */
function findInlineDollarClose(text: string, startAfterOpen: number): number {
  if (startAfterOpen >= text.length) return -1;
  const first = text[startAfterOpen];
  if (/\s/.test(first) || first === '$') return -1;

  for (let i = startAfterOpen; i < text.length; i += 1) {
    if (text[i] === '\\' && i + 1 < text.length) {
      i += 1;
      continue;
    }
    if (text[i] === '$') {
      if (i === startAfterOpen) return -1;
      const prev = text[i - 1];
      const next = text[i + 1];
      if (/\s/.test(prev)) continue;
      if (next && /[0-9]/.test(next)) continue;
      return i;
    }
  }
  return -1;
}

function isSafeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Recursive inline Markdown + LaTeX parser (bold, italic, bold-italic,
 * inline code, inline math, strikethrough, safe links, escapes).
 */
function renderInlineNodes(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let buf = '';
  let i = 0;
  let k = 0;

  const flush = () => {
    if (buf) {
      nodes.push(<React.Fragment key={`${keyPrefix}-t-${k++}`}>{buf}</React.Fragment>);
      buf = '';
    }
  };

  while (i < text.length) {
    const rest = text.slice(i);

    // Escaped markdown/latex symbols
    if (text[i] === '\\' && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!$>~]/.test(text[i + 1])) {
      // Check for inline LaTeX \( ... \) first
      if (text[i + 1] === '(') {
        const closeIdx = text.indexOf('\\)', i + 2);
        if (closeIdx > i + 2) {
          flush();
          nodes.push(
            <LatexMath
              key={`${keyPrefix}-lm-${k++}`}
              expr={text.slice(i + 2, closeIdx)}
              displayMode={false}
            />
          );
          i = closeIdx + 2;
          continue;
        }
      }
      buf += text[i + 1];
      i += 2;
      continue;
    }

    // Inline code `...`
    if (text[i] === '`') {
      const closeIdx = text.indexOf('`', i + 1);
      if (closeIdx > i + 1) {
        flush();
        nodes.push(
          <code
            key={`${keyPrefix}-ic-${k++}`}
            className="px-1.5 py-0.5 mx-0.5 rounded-md bg-black/40 border border-white/[0.12] font-mono text-[12.5px] text-[#7DD3FC]"
          >
            {text.slice(i + 1, closeIdx)}
          </code>
        );
        i = closeIdx + 1;
        continue;
      }
    }

    // Inline display math $$...$$ inside a single line
    if (rest.startsWith('$$')) {
      const closeIdx = text.indexOf('$$', i + 2);
      if (closeIdx > i + 2) {
        flush();
        nodes.push(
          <LatexMath
            key={`${keyPrefix}-dm-${k++}`}
            expr={text.slice(i + 2, closeIdx)}
            displayMode={true}
          />
        );
        i = closeIdx + 2;
        continue;
      }
    }

    // Inline math $...$
    if (text[i] === '$') {
      const closeIdx = findInlineDollarClose(text, i + 1);
      if (closeIdx > i + 1) {
        flush();
        nodes.push(
          <LatexMath
            key={`${keyPrefix}-im-${k++}`}
            expr={text.slice(i + 1, closeIdx)}
            displayMode={false}
          />
        );
        i = closeIdx + 1;
        continue;
      }
    }

    // Safe Markdown link [label](https://...)
    if (text[i] === '[') {
      const linkMatch = rest.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/);
      if (linkMatch && isSafeUrl(linkMatch[2])) {
        flush();
        nodes.push(
          <a
            key={`${keyPrefix}-a-${k++}`}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#4ADE80] underline decoration-[#4ADE80]/50 hover:decoration-[#4ADE80] underline-offset-2 transition-colors"
          >
            {renderInlineNodes(linkMatch[1], `${keyPrefix}-al-${k}`)}
          </a>
        );
        i += linkMatch[0].length;
        continue;
      }
    }

    // Bold + Italic ***...*** or ___...___
    if (rest.startsWith('***') || rest.startsWith('___')) {
      const marker = rest.slice(0, 3);
      const closeIdx = text.indexOf(marker, i + 3);
      if (closeIdx > i + 3 && !/\s/.test(text[i + 3])) {
        flush();
        nodes.push(
          <strong key={`${keyPrefix}-bi-${k++}`} className="font-bold italic text-white">
            {renderInlineNodes(text.slice(i + 3, closeIdx), `${keyPrefix}-bi-${k}`)}
          </strong>
        );
        i = closeIdx + 3;
        continue;
      }
    }

    // Bold **...** or __...__
    if (rest.startsWith('**') || rest.startsWith('__')) {
      const marker = rest.slice(0, 2);
      const closeIdx = text.indexOf(marker, i + 2);
      if (closeIdx > i + 2 && !/\s/.test(text[i + 2])) {
        flush();
        nodes.push(
          <strong key={`${keyPrefix}-b-${k++}`} className="font-bold text-white">
            {renderInlineNodes(text.slice(i + 2, closeIdx), `${keyPrefix}-b-${k}`)}
          </strong>
        );
        i = closeIdx + 2;
        continue;
      }
    }

    // Strikethrough ~~...~~
    if (rest.startsWith('~~')) {
      const closeIdx = text.indexOf('~~', i + 2);
      if (closeIdx > i + 2 && !/\s/.test(text[i + 2])) {
        flush();
        nodes.push(
          <del key={`${keyPrefix}-del-${k++}`} className="line-through text-[#94A3B8]">
            {renderInlineNodes(text.slice(i + 2, closeIdx), `${keyPrefix}-del-${k}`)}
          </del>
        );
        i = closeIdx + 2;
        continue;
      }
    }

    // Italic *...* (avoid bullet starts)
    if (text[i] === '*' && i + 1 < text.length && !/\s/.test(text[i + 1])) {
      const closeIdx = text.indexOf('*', i + 1);
      if (closeIdx > i + 1 && !/\s/.test(text[closeIdx - 1])) {
        flush();
        nodes.push(
          <em key={`${keyPrefix}-em-${k++}`} className="italic text-[#F1F5F9]">
            {renderInlineNodes(text.slice(i + 1, closeIdx), `${keyPrefix}-em-${k}`)}
          </em>
        );
        i = closeIdx + 1;
        continue;
      }
    }

    // Italic _..._ (ignore intra-word snake_case)
    if (
      text[i] === '_' &&
      (i === 0 || !/[A-Za-z0-9]/.test(text[i - 1])) &&
      i + 1 < text.length &&
      !/\s/.test(text[i + 1])
    ) {
      const closeIdx = text.indexOf('_', i + 1);
      if (
        closeIdx > i + 1 &&
        !/\s/.test(text[closeIdx - 1]) &&
        (closeIdx + 1 >= text.length || !/[A-Za-z0-9]/.test(text[closeIdx + 1]))
      ) {
        flush();
        nodes.push(
          <em key={`${keyPrefix}-emu-${k++}`} className="italic text-[#F1F5F9]">
            {renderInlineNodes(text.slice(i + 1, closeIdx), `${keyPrefix}-emu-${k}`)}
          </em>
        );
        i = closeIdx + 1;
        continue;
      }
    }

    buf += text[i];
    i += 1;
  }

  flush();
  return nodes;
}

type Block =
  | { type: 'code'; language: string; code: string }
  | { type: 'math'; expr: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'hr' }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'ul'; items: Array<{ text: string; indent: number }> }
  | { type: 'ol'; items: Array<{ num: string; text: string; indent: number }> }
  | { type: 'paragraph'; lines: string[] };

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') && !trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length >= 1 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function parseBlocks(raw: string): Block[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block ```lang
    const fenceMatch = trimmed.match(/^```([\w+#.-]*)\s*$/);
    if (fenceMatch) {
      const language = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing ```
      blocks.push({ type: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    // Display LaTeX block $$ ... $$
    if (trimmed.startsWith('$$')) {
      const singleLineMatch = trimmed.match(/^\$\$(.+?)\$\$$/);
      if (singleLineMatch) {
        blocks.push({ type: 'math', expr: singleLineMatch[1].trim() });
        i += 1;
        continue;
      }
      const mathLines: string[] = [];
      const firstRest = trimmed.slice(2);
      if (firstRest.trim()) mathLines.push(firstRest);
      i += 1;
      while (i < lines.length) {
        const cur = lines[i];
        const closePos = cur.indexOf('$$');
        if (closePos >= 0) {
          const before = cur.slice(0, closePos);
          if (before.trim()) mathLines.push(before);
          i += 1;
          break;
        }
        mathLines.push(cur);
        i += 1;
      }
      blocks.push({ type: 'math', expr: mathLines.join('\n').trim() });
      continue;
    }

    // Display LaTeX block \[ ... \]
    if (trimmed.startsWith('\\[')) {
      const singleLineMatch = trimmed.match(/^\\\[(.+?)\\\]$/);
      if (singleLineMatch) {
        blocks.push({ type: 'math', expr: singleLineMatch[1].trim() });
        i += 1;
        continue;
      }
      const mathLines: string[] = [];
      const firstRest = trimmed.slice(2);
      if (firstRest.trim()) mathLines.push(firstRest);
      i += 1;
      while (i < lines.length) {
        const cur = lines[i];
        const closePos = cur.indexOf('\\]');
        if (closePos >= 0) {
          const before = cur.slice(0, closePos);
          if (before.trim()) mathLines.push(before);
          i += 1;
          break;
        }
        mathLines.push(cur);
        i += 1;
      }
      blocks.push({ type: 'math', expr: mathLines.join('\n').trim() });
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({ type: 'heading', level: headingMatch[1].length, text: headingMatch[2] });
      i += 1;
      continue;
    }

    // Markdown table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'blockquote', lines: qLines });
      continue;
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: Array<{ text: string; indent: number }> = [];
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)[-*•]\s+(.+)$/);
        if (!m) break;
        items.push({ indent: m[1].length, text: m[2] });
        i += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: Array<{ num: string; text: string; indent: number }> = [];
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)(\d+)[.)]\s+(.+)$/);
        if (!m) break;
        items.push({ indent: m[1].length, num: m[2], text: m[3] });
        i += 1;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    // Regular paragraph
    const pLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      const curTrim = cur.trim();
      if (!curTrim) break;
      if (
        /^```/.test(curTrim) ||
        /^\$\$/.test(curTrim) ||
        /^\\\[/.test(curTrim) ||
        /^#{1,4}\s+/.test(curTrim) ||
        /^>/.test(curTrim) ||
        /^(?:---+|\*\*\*+|___+)$/.test(curTrim) ||
        /^\s*[-*•]\s+/.test(cur) ||
        /^\s*\d+[.)]\s+/.test(cur) ||
        (cur.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      pLines.push(cur);
      i += 1;
    }
    if (pLines.length > 0) {
      blocks.push({ type: 'paragraph', lines: pLines });
    }
  }

  return blocks;
}

export function TamiChatRichText({ text }: { text: string }) {
  const blocks = useMemo(() => parseBlocks(text), [text]);

  return (
    <div className="space-y-2 text-[14px] leading-relaxed break-words [overflow-wrap:anywhere] text-[#E6EBF5]">
      {blocks.map((block, bIdx) => {
        switch (block.type) {
          case 'code':
            return <CodeBlockCard key={bIdx} code={block.code} language={block.language} />;

          case 'math':
            return <LatexMath key={bIdx} expr={block.expr} displayMode={true} />;

          case 'hr':
            return <hr key={bIdx} className="my-2.5 border-0 border-t border-white/[0.12]" />;

          case 'heading': {
            const cls =
              block.level === 1
                ? 'text-[17px] font-bold text-white pt-1.5 tracking-tight'
                : block.level === 2
                  ? 'text-[15.5px] font-bold text-white pt-1 tracking-tight'
                  : 'text-[14.5px] font-bold text-[#F1F5F9] pt-0.5';
            return (
              <p key={bIdx} className={cls}>
                {renderInlineNodes(block.text, `h-${bIdx}`)}
              </p>
            );
          }

          case 'blockquote':
            return (
              <blockquote
                key={bIdx}
                className="my-2 pl-3.5 pr-3 py-2 rounded-r-xl border-l-2 border-[#22C55E]/70 bg-white/[0.035] text-[#CBD5E1] space-y-1"
              >
                {block.lines.map((ln, lIdx) => (
                  <p key={lIdx}>{renderInlineNodes(ln, `q-${bIdx}-${lIdx}`)}</p>
                ))}
              </blockquote>
            );

          case 'table':
            return (
              <div
                key={bIdx}
                className="my-2.5 rounded-xl border border-white/[0.12] bg-[#0B0E15]/75 overflow-x-auto"
              >
                <table className="w-full border-collapse text-left text-[13px]">
                  <thead>
                    <tr className="bg-white/[0.06] border-b border-white/[0.10]">
                      {block.headers.map((head, hIdx) => (
                        <th key={hIdx} className="px-3 py-2 font-bold text-white whitespace-nowrap">
                          {renderInlineNodes(head, `th-${bIdx}-${hIdx}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rIdx) => (
                      <tr
                        key={rIdx}
                        className="border-b border-white/[0.06] last:border-b-0 hover:bg-white/[0.025]"
                      >
                        {block.headers.map((_, cIdx) => (
                          <td key={cIdx} className="px-3 py-2 text-[#DCE3F0] align-top">
                            {renderInlineNodes(row[cIdx] ?? '', `td-${bIdx}-${rIdx}-${cIdx}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );

          case 'ul':
            return (
              <ul key={bIdx} className="space-y-1.5 my-1">
                {block.items.map((item, iIdx) => (
                  <li
                    key={iIdx}
                    className={`flex items-start gap-2.5 ${item.indent >= 2 ? 'pl-5' : 'pl-1'}`}
                  >
                    <span
                      aria-hidden="true"
                      className="mt-[0.55em] w-1.5 h-1.5 rounded-full bg-[#4ADE80]/85 shrink-0"
                    />
                    <span className="flex-1 min-w-0">
                      {renderInlineNodes(item.text, `ul-${bIdx}-${iIdx}`)}
                    </span>
                  </li>
                ))}
              </ul>
            );

          case 'ol':
            return (
              <ol key={bIdx} className="space-y-1.5 my-1">
                {block.items.map((item, iIdx) => (
                  <li
                    key={iIdx}
                    className={`flex items-start gap-2 ${item.indent >= 2 ? 'pl-5' : 'pl-1'}`}
                  >
                    <span className="shrink-0 font-semibold text-[#4ADE80] tabular-nums min-w-[1.25rem]">
                      {item.num}.
                    </span>
                    <span className="flex-1 min-w-0">
                      {renderInlineNodes(item.text, `ol-${bIdx}-${iIdx}`)}
                    </span>
                  </li>
                ))}
              </ol>
            );

          case 'paragraph':
            return (
              <p key={bIdx} className="space-y-0.5">
                {block.lines.map((ln, lIdx) => (
                  <React.Fragment key={lIdx}>
                    {lIdx > 0 && <br />}
                    {renderInlineNodes(ln, `p-${bIdx}-${lIdx}`)}
                  </React.Fragment>
                ))}
              </p>
            );
        }
      })}
    </div>
  );
}

/**
 * Cleans markdown/LaTeX markers lightly so TTS reads replies more naturally.
 */
export function stripFormattingForTts(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' (đoạn mã nguồn) ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' (công thức toán học) ')
    .replace(/\\\[[\s\S]*?\\\]/g, ' (công thức toán học) ')
    .replace(/\\\([\s\S]*?\\\)/g, ' ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,4}\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}
