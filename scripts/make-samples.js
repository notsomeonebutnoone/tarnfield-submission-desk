// Builds the sample broker submissions in samples/<id>/ from scripts/sample-data.js:
// a covering email, an application PDF, a statement of values (.xlsx) and loss runs (PDF).
// Run with: npm run samples
import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import ExcelJS from "exceljs";
import { samples } from "./sample-data.js";

const OUT = path.resolve("samples");
const money = (n) => (n == null ? "" : "$" + Number(n).toLocaleString("en-US"));

function pdfToFile(file, build) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margin: 48, info: { Title: path.basename(file) } });
    const stream = fs.createWriteStream(file);
    doc.pipe(stream);
    build(doc);
    doc.end();
    stream.on("finish", resolve);
    stream.on("error", reject);
  });
}

function row(doc, label, value) {
  const y = doc.y;
  doc.font("Helvetica-Bold").fontSize(9).text(label, 48, y, { width: 170 });
  const afterLabel = doc.y;
  doc.font("Helvetica").fontSize(9).text(value == null || value === "" ? "—" : String(value), 225, y, { width: 340 });
  doc.y = Math.max(afterLabel, doc.y);
  doc.moveDown(0.35);
}

function heading(doc, text) {
  doc.moveDown(0.6);
  doc.font("Helvetica-Bold").fontSize(11).fillColor("#1f3a5f").text(text, 48);
  doc.fillColor("black").moveDown(0.3);
}

async function application(s, file) {
  await pdfToFile(file, (doc) => {
    doc.font("Helvetica-Bold").fontSize(15).text("Commercial Insurance Application");
    doc.font("Helvetica").fontSize(9).fillColor("#555").text(`Submitted by ${s.broker.agency} · Producer: ${s.broker.name} (${s.broker.email})`);
    doc.fillColor("black");
    heading(doc, "Applicant");
    row(doc, "Named insured", s.insured.name);
    row(doc, "Mailing address", s.insured.address);
    row(doc, "Description of operations", s.insured.business);
    row(doc, "NAICS", s.insured.naics);
    row(doc, "Years in business", s.insured.yearsInBusiness);
    row(doc, "Annual revenue", money(s.insured.revenue));
    row(doc, "Full-time employees", s.insured.employees);
    heading(doc, "Coverage requested");
    row(doc, "Lines", s.lines.join(", "));
    row(doc, "Proposed effective date", s.effectiveDate);
    row(doc, "Proposed expiration date", s.effectiveDate.replace(/^(\d{4})/, (y) => String(Number(y) + 1)));
    row(doc, "GL each occurrence", money(s.gl.occurrence));
    row(doc, "GL general aggregate", money(s.gl.aggregate));
    row(doc, "Property deductible", money(s.propertyDeductible));
    row(doc, "Valuation", "Replacement cost");
    heading(doc, "Premises");
    row(doc, "Number of locations", s.locations.length);
    row(doc, "Schedule", "See attached statement of values");
    heading(doc, "General information");
    row(doc, "Any operations involving hazardous materials?", /ammonia|fireworks|powder coat|spray/i.test(s.insured.business) ? "Yes, see description of operations" : "No");
    row(doc, "Prior carrier", s.losses?.carrier ?? "To follow with loss runs");
    row(doc, "Any policy cancelled or non-renewed in last 3 years?", /non-renew/i.test(s.note) ? "Yes, property non-renewed by incumbent" : "No");
    doc.moveDown(1);
    doc.font("Helvetica-Oblique").fontSize(8).fillColor("#666").text("Sample document created for a fictional underwriting demo. All names are fictional.", 48);
  });
}

async function lossRuns(s, file) {
  await pdfToFile(file, (doc) => {
    doc.font("Helvetica-Bold").fontSize(15).text(`${s.losses.carrier}`);
    doc.font("Helvetica").fontSize(10).text("Loss Run Report");
    doc.moveDown(0.5);
    row(doc, "Insured", s.insured.name);
    row(doc, "Valuation date", s.losses.valuationDate);
    row(doc, "Policy periods", `${s.losses.years} annual terms ending ${s.effectiveDate}`);
    row(doc, "Lines", "Commercial Property, General Liability");
    heading(doc, "Claims");
    if (!s.losses.claims.length) {
      doc.font("Helvetica").fontSize(10).text("No claims reported for the periods shown.");
    } else {
      const cols = [48, 118, 178, 368, 428, 488];
      doc.font("Helvetica-Bold").fontSize(8);
      const hy = doc.y;
      ["Date of loss", "Line", "Description", "Paid", "Reserve", "Status"].forEach((h, i) => doc.text(h, cols[i], hy, { width: 60, lineBreak: false }));
      doc.y = hy + 16;
      doc.font("Helvetica").fontSize(8);
      for (const c of s.losses.claims) {
        const y = doc.y;
        doc.text(c.date, cols[0], y, { width: 66 });
        doc.text(c.line, cols[1], y, { width: 58 });
        doc.text(c.type, cols[2], y, { width: 185 });
        doc.text(money(c.paid), cols[3], y, { width: 58 });
        doc.text(money(c.reserve), cols[4], y, { width: 58 });
        doc.text(c.status, cols[5], y, { width: 70 });
        doc.y = y + 24;
      }
      const inc = s.losses.claims.reduce((a, c) => a + c.paid + c.reserve, 0);
      doc.moveDown(0.5).font("Helvetica-Bold").fontSize(9).text(`Total incurred: ${money(inc)}`, 48);
    }
    doc.moveDown(1);
    doc.font("Helvetica-Oblique").fontSize(8).fillColor("#666").text("Sample document created for a fictional underwriting demo.", 48);
  });
}

async function sov(s, file) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("SOV");
  ws.addRow([`Statement of Values: ${s.insured.name}`]);
  ws.addRow([`Prepared by ${s.broker.agency}`]);
  ws.addRow([]);
  const head = ["Loc #", "Address", "City", "State", "ZIP", "Occupancy", "Construction", "Year Built", "Stories", "Sq Ft", "Sprinklered", "Prot. Class", "Building Value", "Contents Value", "BI / Rents", "Total Insured Value", "Updates"];
  ws.addRow(head).font = { bold: true };
  s.locations.forEach((l, i) => {
    ws.addRow([i + 1, l.address, l.city, l.state, l.zip, l.occupancy, l.construction ?? "", l.yearBuilt ?? "", l.stories, l.sqft, l.sprinklered ?? "", l.protectionClass, l.building, l.contents, l.bi, l.building + l.contents + l.bi, l.updates ?? ""]);
  });
  const total = s.locations.reduce((a, l) => a + l.building + l.contents + l.bi, 0);
  ws.addRow(["", "TOTAL", "", "", "", "", "", "", "", "", "", "", "", "", "", total]).font = { bold: true };
  ws.columns.forEach((c) => (c.width = 16));
  await wb.xlsx.writeFile(file);
}

function email(s) {
  const received = new Date(Date.now() - s.receivedHoursAgo * 3600 * 1000);
  const attachments = [];
  if (s.include.application) attachments.push("application.pdf");
  if (s.include.sov) attachments.push("statement-of-values.xlsx");
  if (s.include.lossRuns) attachments.push("loss-runs.pdf");
  return {
    from: `${s.broker.name} <${s.broker.email}>`,
    to: "submissions@tarnfield.example",
    subject: `New submission: ${s.insured.name}, eff. ${s.effectiveDate}`,
    receivedHoursAgo: s.receivedHoursAgo,
    sampleDate: received.toISOString(),
    body: s.note,
    attachments,
  };
}

fs.rmSync(OUT, { recursive: true, force: true });
for (const s of samples) {
  const dir = path.join(OUT, s.id);
  fs.mkdirSync(dir, { recursive: true });
  if (s.include.application) await application(s, path.join(dir, "application.pdf"));
  if (s.include.sov) await sov(s, path.join(dir, "statement-of-values.xlsx"));
  if (s.include.lossRuns) await lossRuns(s, path.join(dir, "loss-runs.pdf"));
  fs.writeFileSync(path.join(dir, "email.json"), JSON.stringify(email(s), null, 2));
}

const cases = samples.map((s) => ({ id: s.id, insured: s.insured.name, broker_tier: s.broker.tier, expected: s.expected }));
fs.writeFileSync(path.resolve("evals/cases.json"), JSON.stringify(cases, null, 2) + "\n");
console.log(`Wrote ${samples.length} sample submissions to samples/ and evals/cases.json`);

// Broker follow-ups used in the demo to answer the two "ask broker" submissions.
const FOLLOW = path.join(OUT, "_followups");
fs.mkdirSync(FOLLOW, { recursive: true });
const kestrel = samples.find((s) => s.id === "kestrel-auto-body");
await lossRuns(
  {
    ...kestrel,
    losses: {
      carrier: "Bluebonnet Mutual Insurance",
      valuationDate: "2026-12-18",
      years: 5,
      claims: [{ date: "2024-04-22", line: "Property", type: "Hail damage to roof and customer vehicles on lot", paid: 38500, reserve: 0, status: "Closed" }],
    },
  },
  path.join(FOLLOW, "kestrel-loss-runs.pdf"),
);
fs.writeFileSync(
  path.join(FOLLOW, "ironline-matzinger-details.txt"),
  "From the insured, re 300 Matzinger Rd, Toledo OH 43612 (location 2):\n- Construction: Non-combustible (steel frame, metal panel walls)\n- Year built: 1994\n- Sprinklered: yes, wet system\nAlso for 61 Front St (location 1): plumbing updated 2017, heating (gas unit heaters) replaced 2020.\n",
);
console.log("Wrote broker follow-ups to samples/_followups/");
