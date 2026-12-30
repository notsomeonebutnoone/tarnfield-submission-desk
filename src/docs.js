// Turns broker attachments into something the intake agent can read.
// PDFs go to Claude as documents. Spreadsheets are converted to CSV text here, because the
// model reads a table more reliably as text than as a zipped workbook.
import crypto from "node:crypto";
import { unzipSync, strFromU8 } from "fflate";

export function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

const decode = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

function colIndex(ref) {
  const letters = ref.match(/^[A-Z]+/)[0];
  return [...letters].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
}

// Minimal .xlsx reader: shared strings, inline strings and numbers from every sheet.
// Enough for a broker's statement of values; formulas are read from their cached values.
export function xlsxToCsv(buf) {
  const files = unzipSync(new Uint8Array(buf), { filter: (f) => /^xl\/(sharedStrings|workbook|worksheets\/sheet\d+)\.xml$/.test(f.name) });
  const shared = [];
  const ss = files["xl/sharedStrings.xml"] ? strFromU8(files["xl/sharedStrings.xml"]) : "";
  for (const si of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(decode([...si[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join("")));
  const names = [...(files["xl/workbook.xml"] ? strFromU8(files["xl/workbook.xml"]) : "").matchAll(/<sheet [^>]*name="([^"]+)"/g)].map((m) => decode(m[1]));
  const out = [];
  Object.keys(files)
    .filter((k) => k.startsWith("xl/worksheets/"))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]))
    .forEach((k, i) => {
      const xml = strFromU8(files[k]);
      const rows = [];
      for (const r of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
        const cells = [];
        for (const c of r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
          const [, ref, attrs, inner = ""] = c;
          const type = (attrs.match(/t="([^"]+)"/) || [])[1];
          let v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1] ?? "";
          if (type === "s") v = shared[Number(v)] ?? "";
          else if (type === "inlineStr") v = decode([...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(""));
          else v = decode(v);
          cells[colIndex(ref)] = v;
        }
        rows.push(Array.from(cells, (v) => (v == null ? "" : /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(","));
      }
      out.push(`Sheet: ${names[i] ?? `Sheet${i + 1}`}\n${rows.join("\n")}`);
    });
  return out.join("\n\n");
}

export function classify(name, mimetype = "") {
  const lower = name.toLowerCase();
  if (lower.endsWith(".pdf") || mimetype === "application/pdf") return "pdf";
  if (lower.endsWith(".xlsx")) return "xlsx";
  if (lower.endsWith(".csv") || lower.endsWith(".txt") || mimetype.startsWith("text/")) return "text";
  return "unsupported";
}

// Returns the document as the intake agent sees it.
export function toAgentDocument({ name, buffer, mimetype }) {
  const kind = classify(name, mimetype);
  if (kind === "pdf") return { name, kind, base64: buffer.toString("base64") };
  if (kind === "xlsx") return { name, kind: "text", text: xlsxToCsv(buffer) };
  if (kind === "text") return { name, kind: "text", text: buffer.toString("utf8") };
  return { name, kind: "text", text: "(This attachment type could not be read automatically. Flag it for the assistant.)" };
}
