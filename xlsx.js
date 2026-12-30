/* Excel (.xlsx) and CSV reading and writing, copied from the Wadi El Nil app (src/app.html).
   Reading uses the browser's DecompressionStream; writing stores each part with a CRC (no compression library).
   window.XLSX exposes: readXlsxSheets(bytes), parseDelimited(text), writeXlsx(headers, rows, sheetName, opt),
   writeXlsxBook(sheets), readZip(bytes). */
(function () {
"use strict";
const clean = s => String(s ?? "").replace(/[\u200e\u200f\u202a-\u202e]/g, "").replace(/\s+/g, " ").trim();
async function streamBytes(u8, transform) { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(transform)).arrayBuffer()); }

async function readZip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let e = u8.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("الملف ليس ملف Word/Excel صالح");
  const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true);
  const dec = new TextDecoder(); const files = [];
  for (let i = 0; i < n; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("ملف مضغوط تالف");
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
    const raw = u8.subarray(start, start + csize);
    let data;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = await streamBytes(raw, new DecompressionStream("deflate-raw"));
    else throw new Error("طريقة ضغط غير مدعومة: " + method);
    if (!name.endsWith("/")) files.push({ name, data });
    p += 46 + nlen + xlen + clen;
  }
  return files;
}

const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();

function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

async function writeZip(files, mime) {
  const enc = new TextEncoder(), parts = [], central = [];
  const d = new Date();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), comp = await streamBytes(f.data, new CompressionStream("deflate-raw"));
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 8, true);
    h.setUint16(10, dosTime, true); h.setUint16(12, dosDate, true); h.setUint32(14, crc, true);
    h.setUint32(18, comp.length, true); h.setUint32(22, f.data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(h, name, comp);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 8, true);
    c.setUint16(12, dosTime, true); c.setUint16(14, dosDate, true); c.setUint32(16, crc, true); c.setUint32(20, comp.length, true);
    c.setUint32(24, f.data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(c, name);
    offset += 30 + name.length + comp.length;
  }
  const cdSize = central.reduce((s, x) => s + x.byteLength, 0);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true); eocd.setUint16(8, files.length, true); eocd.setUint16(10, files.length, true);
  eocd.setUint32(12, cdSize, true); eocd.setUint32(16, offset, true);
  return new Blob([...parts, ...central, eocd], { type: mime });
}

function colIndex(ref) { let n = 0; for (const ch of ref.replace(/\d+/g, "")) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; }

async function readXlsxSheets(bytes) {
  const files = await readZip(bytes), dec = new TextDecoder(), P = new DOMParser();
  const get = n => files.find(f => f.name === n);
  const wb = get("xl/workbook.xml"), rels = get("xl/_rels/workbook.xml.rels");
  if (!wb || !rels) return [{ name: "", rows: await readXlsxRows(bytes) }];
  const target = {};
  for (const r of P.parseFromString(dec.decode(rels.data), "application/xml").getElementsByTagNameNS("*", "Relationship")) target[r.getAttribute("Id")] = r.getAttribute("Target").replace(/^\/?(xl\/)?/, "xl/");
  const out = [];
  for (const sh of P.parseFromString(dec.decode(wb.data), "application/xml").getElementsByTagNameNS("*", "sheet")) {
    const rid = sh.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    if (target[rid]) out.push({ name: sh.getAttribute("name"), rows: await readXlsxRows(bytes, target[rid], files) });
  }
  return out;
}

async function readXlsxRows(bytes, sheetPath, preRead) {
  const files = preRead || await readZip(bytes), dec = new TextDecoder(), P = new DOMParser();
  const get = n => files.find(f => f.name === n);
  const parse = f => P.parseFromString(dec.decode(f.data), "application/xml");
  let ss = [];
  if (get("xl/sharedStrings.xml")) ss = [...parse(get("xl/sharedStrings.xml")).getElementsByTagNameNS("*", "si")].map(si => [...si.getElementsByTagNameNS("*", "t")].map(t => t.textContent).join(""));
  const sh = (sheetPath && get(sheetPath)) || get("xl/worksheets/sheet1.xml") || files.find(f => /^xl\/worksheets\/[^/]+\.xml$/.test(f.name));
  if (!sh) throw new Error("لا توجد ورقة في الملف");
  const rows = [];
  for (const row of parse(sh).getElementsByTagNameNS("*", "row")) {
    const arr = [];
    for (const c of row.getElementsByTagNameNS("*", "c")) {
      const t = c.getAttribute("t"), v = c.getElementsByTagNameNS("*", "v")[0];
      let val = "";
      if (t === "s") val = ss[+v?.textContent] ?? "";
      else if (t === "inlineStr") val = [...c.getElementsByTagNameNS("*", "t")].map(x => x.textContent).join("");
      else if (v) { val = v.textContent; if (/^[\d.]+E\+?\d+$/i.test(val)) val = Number(val).toFixed(0); }
      arr[colIndex(c.getAttribute("r"))] = val;
    }
    rows.push(Array.from(arr, x => x ?? ""));
  }
  return rows;
}

function parseDelimited(text) {
  const first = text.split(/\r?\n/)[0] || "";
  const delim = first.includes("\t") ? "\t" : (first.split(";").length > first.split(",").length ? ";" : ",");
  const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; continue; }
    if (ch === '"' && cur === "") q = true;
    else if (ch === delim) { row.push(cur); cur = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; }
    else cur += ch;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(c => clean(c)));
}

async function writeXlsxBook(sheets) {
  const xe = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
  const colName = i => { let s = ""; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  // opt.fillCols: the first N columns are the ones people fill in (highlighted header); the rest are filled by the system (grey)
  // opt.protect: the sheet is protected and only the fill-in columns are unlocked (white); the rest stay locked
  // opt.lists: {columnIndex: [values]} → an in-cell dropdown on that column
  // opt.hidden: column indices hidden (with protection on they cannot be unhidden)
  // opt.textCols: first N columns formatted as text ("@"), so typed national IDs / mobiles keep all digits and the leading 0
  const sheetXml = ({ headers, rows, opt = {} }) => {
    const all = [headers, ...rows];
    const F = opt.fillCols, TX = opt.textCols || 0, prot = !!opt.protect && F != null;
    // opt.required: header columns that must be filled in (xf 8: orange header); they win over the fill-in highlight
    const style = (ri, ci) => ri === 0 ? (opt.required && opt.required.includes(ci) ? 8 : F == null ? 1 : ci < F ? 3 : 4) : F != null && ci >= F ? 5 : prot ? (ci < TX ? 6 : 7) : 0;
    const sheetRows = all.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, ci) => { const st = style(ri, ci); return `<c r="${colName(ci)}${ri + 1}" t="inlineStr"${st ? ` s="${st}"` : ""}><is><t xml:space="preserve">${xe(v)}</t></is></c>`; }).join("") + "</row>").join("");
    const lists = Object.entries(opt.lists || {}), dv = lists.length ? `<dataValidations count="${lists.length}">${lists.map(([ci, vals]) => `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="${xe("قيمة غير صحيحة")}" error="${xe("اختر من القائمة: " + vals.join(" / "))}" sqref="${colName(+ci)}2:${colName(+ci)}5000"><formula1>"${xe(vals.join(","))}"</formula1></dataValidation>`).join("")}</dataValidations>` : "";
    const pane = F != null ? `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>` : "";
    // column styles keep the fill-in columns unlocked for rows typed in later too
    const colSt = i => prot && i < F ? (i < TX ? 6 : 7) : (i < TX ? 2 : 0);
    const cols = TX || opt.widths || prot ? `<cols>${headers.map((_, i) => `<col min="${i + 1}" max="${i + 1}" width="${opt.widths?.[i] || 14}" customWidth="1"${colSt(i) ? ` style="${colSt(i)}"` : ""}${opt.hidden?.includes(i) ? ' hidden="1"' : ""}/>`).join("")}</cols>` : "";
    const protection = prot ? `<sheetProtection sheet="1" objects="1" scenarios="1"/>` : "";
    return `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView rightToLeft="1" workbookViewId="0">${pane}</sheetView></sheetViews>${cols}<sheetData>${sheetRows}</sheetData>${protection}${dv}</worksheet>`;
  };
  // tab names: at most 31 characters, no []:*?/\ and unique
  const names = [];
  for (const s of sheets) {
    const base = String(s.name || "ورقة").replace(/[\[\]:*?\/\\]/g, " ").trim().slice(0, 31) || "ورقة";
    let n = base, k = 2;
    while (names.includes(n)) { const suf = ` (${k++})`; n = base.slice(0, 31 - suf.length) + suf; }
    names.push(n);
  }
  const sheetFiles = sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]);
  const WS = "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
  const enc = new TextEncoder();
  const files = [
    ["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheetFiles.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${WS}"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${xe(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetFiles.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    // xf 6: text, unlocked (white fill-in cell) · xf 7: unlocked (white fill-in cell)
    ["xl/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FF7F7F7F"/><name val="Calibri"/></font></fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFE699"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE7E6E6"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF4B084"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="9"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="49" applyNumberFormat="1"/><xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/><xf fontId="2" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/><xf fontId="2" fillId="3" applyFont="1" applyFill="1"/><xf numFmtId="49" applyNumberFormat="1" applyProtection="1"><protection locked="0"/></xf><xf applyProtection="1"><protection locked="0"/></xf><xf fontId="1" fillId="4" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...sheetFiles,
  ].map(([name, s]) => ({ name, data: enc.encode(s) }));
  return writeZip(files, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
}

async function writeXlsx(headers, rows, sheetName, opt = {}) { return writeXlsxBook([{ name: sheetName, headers, rows, opt }]); }

window.XLSX = { readZip, readXlsxSheets, parseDelimited, writeXlsx, writeXlsxBook, writeZip };
})();
