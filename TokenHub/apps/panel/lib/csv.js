// CSV cell for Excel exports: neutralise spreadsheet formulas and never emit a bare CR
// that could split a row, then quote fields containing separators, quotes or newlines.
export const csvCell = (value) => {
  let text = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  text = text.replace(/\r/g, "\\r");
  return /[";\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
