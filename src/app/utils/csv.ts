// CSV for Studio exports (M6). RFC 4180 rows (CRLF, quoted when needed), plus
// spreadsheet formula-injection protection: a text cell starting with
// = + - @ TAB or CR is prefixed with ' so Excel / Sheets show it as text
// instead of running it (OWASP "CSV Injection").

// UTF-8 byte order mark: without it Excel opens the file as ANSI and breaks
// names with special characters (Lukšė, Øyvind…).
export const CSV_BOM = '﻿';

const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]|^\s|\s$/;

export type CsvValue = string | number | boolean | Date | null | undefined;

export const csvCell = (value: CsvValue): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  let text = value instanceof Date ? (Number.isNaN(value.getTime()) ? '' : value.toISOString()) : String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return NEEDS_QUOTES.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const csvRow = (cells: CsvValue[]) => `${cells.map(csvCell).join(',')}\r\n`;
