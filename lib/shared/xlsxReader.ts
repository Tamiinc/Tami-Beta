import JSZip from 'jszip';

export interface ParsedSpreadsheetSheet {
  name: string;
  rows: string[][];
}

export interface ParsedSpreadsheetWorkbook {
  sheets: ParsedSpreadsheetSheet[];
}

const MAX_SPREADSHEET_BYTES = 15 * 1024 * 1024; // 15 MB binary safety limit
const MAX_XML_ENTRY_CHARS = 8 * 1024 * 1024; // Anti-zip-bomb XML character limit per entry
const MAX_SHEETS = 20;
const MAX_ROWS_PER_SHEET = 2000;
const MAX_COLS_PER_ROW = 128;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_match, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    });
}

function parseXmlAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = Object.create(null);
  const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(attrText)) !== null) {
    const key = m[1];
    if (!key || FORBIDDEN_KEYS.has(key)) continue;
    attrs[key] = decodeXmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

function columnLettersToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Z]/gi, '').toUpperCase();
  if (!letters) return -1;
  let index = 0;
  for (let i = 0; i < letters.length; i++) {
    index = index * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, index - 1);
}

function normalizeZipPath(baseDir: string, target: string): string {
  const cleanTarget = target.replace(/^\/+/, '');
  if (target.startsWith('/')) return cleanTarget;
  const parts = (baseDir ? `${baseDir}/${cleanTarget}` : cleanTarget).split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

async function readZipEntryTextBounded(zip: JSZip, path: string): Promise<string | null> {
  const file = zip.file(path);
  if (!file) return null;
  const text = await file.async('string');
  if (text.length > MAX_XML_ENTRY_CHARS) {
    throw new Error(`Tệp bảng tính quá lớn hoặc vượt ngưỡng giải nén an toàn (${path}).`);
  }
  return text;
}

function parseSharedStrings(xml: string | null): string[] {
  if (!xml) return [];
  const strings: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRe.exec(xml)) !== null) {
    const block = siMatch[1] || '';
    const runs = Array.from(block.matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g)).map((m) =>
      decodeXmlEntities(m[1] || '')
    );
    strings.push(runs.join(''));
    if (strings.length >= 250_000) break;
  }
  return strings;
}

function parseWorksheetXml(xml: string, sharedStrings: string[]): string[][] {
  const rows: string[][] = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;

  while ((rowMatch = rowRe.exec(xml)) !== null) {
    if (rows.length >= MAX_ROWS_PER_SHEET) break;
    const rowBody = rowMatch[1] || '';
    const rowCells: string[] = [];
    let autoCol = 0;

    const cellRe = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRe.exec(rowBody)) !== null) {
      const attrs = parseXmlAttributes(cellMatch[1] || '');
      const body = cellMatch[2] || '';
      const cellRef = attrs.r || '';
      const colIdx = cellRef ? columnLettersToIndex(cellRef) : autoCol;
      if (colIdx < 0 || colIdx >= MAX_COLS_PER_ROW) continue;
      autoCol = colIdx + 1;

      const cellType = attrs.t || '';
      let value = '';

      if (cellType === 'inlineStr') {
        const tParts = Array.from(body.matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g)).map((m) =>
          decodeXmlEntities(m[1] || '')
        );
        value = tParts.join('');
      } else {
        const vMatch = /<v(?:\s+[^>]*)?>([\s\S]*?)<\/v>/.exec(body);
        const rawVal = vMatch ? decodeXmlEntities(vMatch[1] || '') : '';
        if (cellType === 's') {
          const idx = Number(rawVal);
          value = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length
            ? sharedStrings[idx]
            : rawVal;
        } else if (cellType === 'b') {
          value = rawVal === '1' || rawVal.toLowerCase() === 'true' ? 'TRUE' : 'FALSE';
        } else {
          value = rawVal;
        }
      }

      while (rowCells.length <= colIdx) {
        rowCells.push('');
      }
      rowCells[colIdx] = value;
    }

    if (rowCells.some((c) => c.trim().length > 0)) {
      rows.push(rowCells);
    }
  }

  return rows;
}

export function parseDelimitedSpreadsheetText(text: string, delimiter = ','): ParsedSpreadsheetSheet {
  const rows: string[][] = [];
  const clean = text.replace(/^\uFEFF/, '');
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      if (row.length < MAX_COLS_PER_ROW) row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      if (row.length < MAX_COLS_PER_ROW) row.push(field);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      field = '';
      if (rows.length >= MAX_ROWS_PER_SHEET) break;
    } else if (ch === '\n') {
      if (row.length < MAX_COLS_PER_ROW) row.push(field);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      field = '';
      if (rows.length >= MAX_ROWS_PER_SHEET) break;
    } else {
      field += ch;
    }
  }

  if ((field.length > 0 || row.length > 0) && rows.length < MAX_ROWS_PER_SHEET) {
    if (row.length < MAX_COLS_PER_ROW) row.push(field);
    if (row.some((c) => c.trim().length > 0)) rows.push(row);
  }

  return { name: 'Sheet1', rows };
}

function isOle2BinarySpreadsheet(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  );
}

function isZipArchive(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

export async function parseSpreadsheetBuffer(
  input: ArrayBuffer | Uint8Array,
  filename = 'workbook.xlsx'
): Promise<ParsedSpreadsheetWorkbook> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength === 0) {
    throw new Error('Tệp bảng tính trống.');
  }
  if (bytes.byteLength > MAX_SPREADSHEET_BYTES) {
    throw new Error('Tệp bảng tính vượt quá giới hạn dung lượng 15 MB.');
  }

  const lower = filename.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.tsv')) {
    const decoder = new TextDecoder('utf-8');
    const sheet = parseDelimitedSpreadsheetText(
      decoder.decode(bytes),
      lower.endsWith('.tsv') ? '\t' : ','
    );
    return { sheets: [sheet] };
  }

  if (isOle2BinarySpreadsheet(bytes)) {
    throw new Error(
      'Định dạng Excel nhị phân cũ (.xls) không được hỗ trợ vì lý do bảo mật. Vui lòng lưu lại dưới dạng .xlsx hoặc .csv.'
    );
  }

  if (!isZipArchive(bytes)) {
    // Graceful fallback if plain text CSV was given an .xlsx/.xls extension
    const sampleText = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 4096));
    if (/^[\t\r\n\x20-\x7E\u00A0-\uFFFF]+$/.test(sampleText)) {
      const delimiter = sampleText.includes('\t') ? '\t' : ',';
      const sheet = parseDelimitedSpreadsheetText(new TextDecoder('utf-8').decode(bytes), delimiter);
      return { sheets: [sheet] };
    }
    throw new Error('Tệp bảng tính không đúng định dạng OOXML (.xlsx) hợp lệ.');
  }

  const zip = await JSZip.loadAsync(bytes);
  const workbookXml = await readZipEntryTextBounded(zip, 'xl/workbook.xml');
  if (!workbookXml) {
    throw new Error('Tệp .xlsx thiếu cấu trúc xl/workbook.xml hợp lệ.');
  }

  const relsXml = await readZipEntryTextBounded(zip, 'xl/_rels/workbook.xml.rels');
  const relTargetById = new Map<string, string>();
  if (relsXml) {
    const relRe = /<Relationship\b([^>]*)\/?>(?:<\/Relationship>)?/g;
    let relMatch: RegExpExecArray | null;
    while ((relMatch = relRe.exec(relsXml)) !== null) {
      const attrs = parseXmlAttributes(relMatch[1] || '');
      if (attrs.Id && attrs.Target) {
        relTargetById.set(attrs.Id, normalizeZipPath('xl', attrs.Target));
      }
    }
  }

  const sharedStringsXml = await readZipEntryTextBounded(zip, 'xl/sharedStrings.xml');
  const sharedStrings = parseSharedStrings(sharedStringsXml);

  const sheetEntries: Array<{ name: string; path: string }> = [];
  const sheetTagRe = /<sheet\b([^>]*)\/?>(?:<\/sheet>)?/g;
  let sheetTagMatch: RegExpExecArray | null;
  let sheetSeq = 1;
  while ((sheetTagMatch = sheetTagRe.exec(workbookXml)) !== null) {
    if (sheetEntries.length >= MAX_SHEETS) break;
    const attrs = parseXmlAttributes(sheetTagMatch[1] || '');
    const sheetName = (attrs.name || `Sheet ${sheetSeq}`).slice(0, 80);
    const relId = attrs['r:id'] || attrs.id || '';
    const resolvedPath =
      (relId ? relTargetById.get(relId) : undefined) || `xl/worksheets/sheet${sheetSeq}.xml`;
    sheetEntries.push({ name: sheetName, path: resolvedPath });
    sheetSeq += 1;
  }

  if (sheetEntries.length === 0) {
    const fallbackSheetPaths = Object.keys(zip.files)
      .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
      .sort()
      .slice(0, MAX_SHEETS);
    fallbackSheetPaths.forEach((path, idx) => {
      sheetEntries.push({ name: `Sheet ${idx + 1}`, path });
    });
  }

  const sheets: ParsedSpreadsheetSheet[] = [];
  for (const entry of sheetEntries) {
    const xml = await readZipEntryTextBounded(zip, entry.path);
    if (!xml) continue;
    sheets.push({
      name: entry.name,
      rows: parseWorksheetXml(xml, sharedStrings),
    });
  }

  if (sheets.length === 0) {
    throw new Error('Tệp bảng tính không có trang tính (sheet) nào đọc được.');
  }

  return { sheets };
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export async function extractSpreadsheetText(
  input: ArrayBuffer | Uint8Array,
  filename = 'workbook.xlsx'
): Promise<string> {
  const { sheets } = await parseSpreadsheetBuffer(input, filename);
  const blocks: string[] = [];
  for (const sheet of sheets.slice(0, 15)) {
    if (sheet.rows.length === 0) continue;
    const csv = sheet.rows.map((r) => r.map((c) => escapeCsvCell(c)).join(',')).join('\n').trim();
    if (csv) {
      blocks.push(`--- Sheet: ${sheet.name} ---\n${csv}`);
    }
  }
  return blocks.join('\n\n').trim();
}
