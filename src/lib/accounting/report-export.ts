// Project Joy Accounting: writing a prepared report as CSV, Excel (XLSX) or PDF (Order 35.5). Everything
// runs in the person's own browser from the report already shown: no file is sent to a service, a server or
// an e-mail address. All three formats are written from the same texts, so they cannot disagree.
// Texts that came from people (names, references, notes) can never run as spreadsheet formulas.
import fontAsset from "@/assets/accounting-report-font.ttf.asset.json";
import type { ReportDoc, ReportTable } from "./overview";

const NUMBER_TEXT = /^-?\d+(\.\d+)?$/;
/** A plain number of at most 15 digits: more would lose exactness in a spreadsheet, so it stays text. */
export const isPlainNumber = (text: string): boolean => NUMBER_TEXT.test(text) && text.replace(/[-.]/g, "").length <= 15;
/**
 * A text cell that a spreadsheet must not read as a formula. A cell starting with = + - @ (or a tab or a
 * line break before them) gets an apostrophe in front; the apostrophe is the spreadsheets' own sign for "text".
 */
export function safeCell(text: string): string {
  return /^[\s]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text) ? `'${text}` : text;
}
const cellText = (text: string, numeric: boolean): string => (numeric && isPlainNumber(text) ? text : safeCell(text));

// ---- CSV ----
const csvField = (text: string): string => (/[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
export function toCsv(doc: ReportDoc): string {
  const lines: string[] = [csvField(safeCell(doc.title))];
  for (const [label, value] of doc.meta) lines.push(`${csvField(safeCell(label))},${csvField(safeCell(value))}`);
  for (const note of doc.notes) lines.push(csvField(safeCell(note)));
  for (const table of doc.tables) {
    lines.push("", csvField(safeCell(table.title)), table.columns.map((c) => csvField(safeCell(c))).join(","));
    for (const row of table.rows) lines.push(row.map((cell, i) => csvField(cellText(cell, table.numeric[i] === true))).join(","));
  }
  // The byte order mark lets spreadsheets read the letters of all six languages.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

// ---- XLSX: a small workbook written by hand (plain texts and numbers, no formulas, no macros) ----
// eslint-disable-next-line no-control-regex
const xml = (text: string): string => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function columnName(index: number): string {
  let n = index + 1;
  let name = "";
  while (n > 0) { const r = (n - 1) % 26; name = String.fromCharCode(65 + r) + name; n = Math.floor((n - 1) / 26); }
  return name;
}
function sheetXml(rows: { cells: string[]; numeric?: boolean[] }[]): string {
  const body = rows.map((row, r) => {
    const cells = row.cells.map((cell, c) => {
      const ref = `${columnName(c)}${r + 1}`;
      if (cell === "") return "";
      if (row.numeric?.[c] === true && isPlainNumber(cell)) return `<c r="${ref}"><v>${cell}</v></c>`;
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(safeCell(cell))}</t></is></c>`;
    }).join("");
    return `<row r="${r + 1}">${cells}</row>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}
function sheetNames(tables: ReportTable[], first: string): string[] {
  const used = new Set<string>();
  const clean = (text: string, fallback: string) => {
    const base = (text.replace(/[\[\]:*?/\\']/g, " ").replace(/\s+/g, " ").trim() || fallback).slice(0, 28);
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i += 1) name = `${base} ${i}`;
    used.add(name.toLowerCase());
    return name;
  };
  return [clean(first, "Report"), ...tables.map((t, i) => clean(t.title, `Table ${i + 1}`))];
}
const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  return table;
})();
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = (CRC[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/** Bytes as a file of the given kind. */
function blobOf(chunks: Uint8Array[], type: string): Blob {
  const out = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return new Blob([out.buffer], { type });
}
/** A plain archive without compression: the form a workbook file is kept in. */
function zip(files: { name: string; text: string }[]): Blob {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = encoder.encode(file.text);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
    local.setUint16(12, 0x21, true); local.setUint32(14, crc, true); local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true); local.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(local.buffer), name, data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); entry.setUint16(6, 20, true); entry.setUint16(8, 0x0800, true);
    entry.setUint16(14, 0x21, true); entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true); entry.setUint32(24, data.length, true); entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((sum, c) => sum + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return blobOf([...chunks, ...central, new Uint8Array(end.buffer)], "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
}
export function toXlsx(doc: ReportDoc): Blob {
  const names = sheetNames(doc.tables, doc.title);
  const first = sheetXml([{ cells: [doc.title] }, ...doc.meta.map(([label, value]) => ({ cells: [label, value] })), { cells: [] }, ...doc.notes.map((n) => ({ cells: [n] }))]);
  const sheets = [first, ...doc.tables.map((t) => sheetXml([{ cells: t.columns }, ...t.rows.map((cells) => ({ cells, numeric: t.numeric }))]))];
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const ns = "http://schemas.openxmlformats.org";
  return zip([
    { name: "[Content_Types].xml", text: `${head}<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>` },
    { name: "_rels/.rels", text: `${head}<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: "xl/workbook.xml", text: `${head}<workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>` },
    { name: "xl/_rels/workbook.xml.rels", text: `${head}<Relationships xmlns="${ns}/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>` },
    ...sheets.map((text, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, text })),
  ]);
}

// ---- PDF: a compact, readable summary ----
/** The most rows of one table a PDF carries; a longer table is named as shortened and belongs in CSV or Excel. */
export const PDF_TABLE_ROWS = 400;
export async function toPdf(doc: ReportDoc, shortened: (left: number) => string): Promise<Blob> {
  const [{ PDFDocument, rgb }, fontkit, fontBytes] = await Promise.all([
    import("pdf-lib"), import("@pdf-lib/fontkit"),
    fetch(fontAsset.url).then((r) => { if (!r.ok) throw new Error("font"); return r.arrayBuffer(); }),
  ]);
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit.default);
  const font = await pdf.embedFont(fontBytes, { subset: true });
  pdf.setTitle(doc.title);
  const W = 595.28, H = 841.89, M = 40;
  const ink = rgb(0.1, 0.1, 0.12), soft = rgb(0.4, 0.4, 0.45), rule = rgb(0.8, 0.8, 0.83);
  let page = pdf.addPage([W, H]);
  let y = H - M;
  const room = (need: number) => { if (y - need < M) { page = pdf.addPage([W, H]); y = H - M; } };
  // Letters the font does not hold are shown as "?", so a text is never silently dropped.
  const known = new Set(font.getCharacterSet());
  const clean = (text: string) => Array.from(text.replace(/\s+/g, " ")).map((ch) => (known.has(ch.codePointAt(0) ?? 0) ? ch : "?")).join("");
  const wrap = (text: string, size: number, width: number): string[] => {
    const lines: string[] = [];
    let line = "";
    for (const word of clean(text).split(" ")) {
      let piece = word;
      // A single word wider than its column is broken, never cut off.
      while (font.widthOfTextAtSize(piece, size) > width && piece.length > 1) {
        let cut = piece.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(piece.slice(0, cut), size) > width) cut -= 1;
        if (line) { lines.push(line); line = ""; }
        lines.push(piece.slice(0, cut));
        piece = piece.slice(cut);
      }
      const next = line ? `${line} ${piece}` : piece;
      if (font.widthOfTextAtSize(next, size) <= width) line = next;
      else { if (line) lines.push(line); line = piece; }
    }
    if (line) lines.push(line);
    return lines.length > 0 ? lines : [""];
  };
  const paragraph = (text: string, size: number, color = ink, gap = 3) => {
    for (const line of wrap(text, size, W - 2 * M)) { room(size + gap); y -= size + gap; page.drawText(line, { x: M, y, size, font, color }); }
  };
  paragraph(doc.title, 15, ink, 6);
  y -= 4;
  for (const [label, value] of doc.meta) paragraph(`${label}: ${value}`, 8.5, soft);
  y -= 4;
  for (const note of doc.notes) paragraph(note, 8.5, ink);
  for (const table of doc.tables) {
    const n = Math.max(table.columns.length, 1);
    // The first column holds the names and gets the widest share.
    const shares = table.columns.map((_, i) => (i === 0 ? Math.max(2, n * 0.6) : 1));
    const total = shares.reduce((a, b) => a + b, 0);
    const widths = shares.map((s) => ((W - 2 * M) * s) / total);
    const drawRow = (cells: string[], size: number, color: typeof ink) => {
      const wrapped = cells.map((cell, i) => wrap(cell, size, (widths[i] ?? 60) - 6));
      const height = Math.max(...wrapped.map((w) => w.length)) * (size + 2.5) + 4;
      room(height);
      let x = M;
      wrapped.forEach((cellLines, i) => {
        const width = widths[i] ?? 60;
        cellLines.forEach((line, k) => {
          const right = table.numeric[i] === true;
          const tx = right ? x + width - 3 - font.widthOfTextAtSize(line, size) : x + 3;
          page.drawText(line, { x: tx, y: y - (k + 1) * (size + 2.5), size, font, color });
        });
        x += width;
      });
      y -= height;
      page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.4, color: rule });
    };
    y -= 12;
    room(40);
    paragraph(table.title, 10.5, ink, 5);
    y -= 2;
    drawRow(table.columns, 7.5, soft);
    for (const row of table.rows.slice(0, PDF_TABLE_ROWS)) drawRow(row, 8, ink);
    if (table.rows.length > PDF_TABLE_ROWS) paragraph(shortened(table.rows.length - PDF_TABLE_ROWS), 8, soft);
  }
  const pages = pdf.getPages();
  pages.forEach((p, i) => p.drawText(`${i + 1} / ${pages.length}`, { x: W - M - 30, y: 22, size: 7.5, font, color: soft }));
  const bytes = await pdf.save();
  return blobOf([bytes], "application/pdf");
}

// ---- Handing the file to the person ----
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
