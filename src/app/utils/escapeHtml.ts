const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

// For putting user input into HTML (e.g. email bodies).
export const escapeHtml = (value: unknown) =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);

// For single-line contexts such as email subjects: no line breaks.
export const singleLine = (value: unknown) => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
