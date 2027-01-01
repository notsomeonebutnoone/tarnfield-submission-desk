// Shared HTML helpers. Server-rendered on purpose: the assistants and underwriters use this
// all day next to the policy system, so it has to load fast and work without a build step.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import crypto from "node:crypto";

const require = createRequire(import.meta.url);
const ICON_DIR = path.join(path.dirname(require.resolve("lucide-static/package.json")), "icons");
const iconCache = new Map();

// Static files get a content hash in their URL, so a redeploy never serves a stale stylesheet.
const assetVersions = new Map();
export function asset(name) {
  if (!assetVersions.has(name)) {
    const buf = fs.readFileSync(path.resolve("public", name));
    assetVersions.set(name, crypto.createHash("sha256").update(buf).digest("hex").slice(0, 10));
  }
  return `/static/${name}?v=${assetVersions.get(name)}`;
}

// Icons come from the Lucide icon set (lucide-static), not hand-drawn.
export function icon(name, cls = "") {
  if (!iconCache.has(name)) {
    const svg = fs.readFileSync(path.join(ICON_DIR, `${name}.svg`), "utf8").replace(/<!--[\s\S]*?-->/g, "").trim();
    iconCache.set(name, svg.replace(/class="[^"]*"/, "").replace("<svg", '<svg aria-hidden="true" class="icon ICONCLS"'));
  }
  return iconCache.get(name).replace("ICONCLS", cls);
}

export const esc = (v) =>
  v == null ? "" : String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const money = (n) => (n == null ? "—" : "$" + Math.round(n).toLocaleString("en-US"));
export const moneyShort = (n) => {
  if (n == null) return "—";
  if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2).replace(/\.0+$/, "")}M`;
  if (n >= 1e3) return `$${Math.round(n / 1e3)}K`;
  return `$${n}`;
};
export const date = (iso) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" }) : "—");
export const dateTime = (iso) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) + " ET" : "—");
export function ago(iso) {
  const h = (Date.now() - Date.parse(iso)) / 3600000;
  if (h < 1) return `${Math.max(1, Math.round(h * 60))}m`;
  if (h < 48) return `${Math.round(h)}h`;
  return `${Math.round(h / 24)}d`;
}

export const REC = {
  quote: { label: "Quote", tone: "good", icon: "circle-check" },
  decline: { label: "Decline", tone: "bad", icon: "circle-x" },
  refer: { label: "Refer", tone: "warn", icon: "arrow-up-right" },
  request_info: { label: "Ask broker", tone: "info", icon: "mail-question-mark" },
};

export const STATUS = {
  processing: { label: "Agents working", tone: "muted" },
  waiting_for_agents: { label: "Waiting for agents", tone: "muted" },
  intake_review: { label: "Check intake", tone: "info" },
  awaiting_broker: { label: "Waiting on broker", tone: "muted" },
  ready: { label: "Ready to decide", tone: "good" },
  referred: { label: "Referred", tone: "warn" },
  decided: { label: "Decided", tone: "neutral" },
  error: { label: "Needs attention", tone: "bad" },
};

export const chip = (text, tone = "neutral", ic) => `<span class="chip chip-${tone}">${ic ? icon(ic) : ""}${esc(text)}</span>`;
export const recChip = (rec) => (rec ? chip(REC[rec].label, REC[rec].tone, REC[rec].icon) : "");
export const statusChip = (s) => chip(STATUS[s]?.label ?? s, STATUS[s]?.tone ?? "neutral");

export function layout({ title, user, users, active, body, refresh, banner, counts = {} }) {
  const work = [
    ["queue", "/queue", "inbox", "Queue"],
    ["new", "/new", "upload", "New submission"],
  ];
  const oversight = [
    ["compliance", "/compliance", "shield-check", "Compliance"],
    ["policy", "/policy-system", "database", "Policy system"],
    ["about", "/about", "book-open", "How it works"],
  ];
  const link = ([k, href, ic, label]) =>
    `<a href="${href}" class="${active === k ? "on" : ""}"${active === k ? ' aria-current="page"' : ""}>${icon(ic)}${label}${counts[k] ? `<span class="count" title="${counts[k]} waiting on you">${counts[k]}</span>` : ""}</a>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>${esc(title)} · Tarnfield Submission Desk</title>
${refresh ? `<meta http-equiv="refresh" content="${refresh}">` : ""}
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500&display=swap">
<link rel="stylesheet" href="${asset("styles.css")}">
</head><body>
<div class="shell">
<aside class="side">
  <a class="brand" href="/queue"><span class="mark">TC</span><span><strong>Submission Desk</strong><small>Tarnfield Commercial</small></span></a>
  <nav class="nav-group" aria-label="Work"><div class="nav-label">Work</div>${work.map(link).join("")}</nav>
  <nav class="nav-group" aria-label="Oversight"><div class="nav-label">Oversight</div>${oversight.map(link).join("")}</nav>
  <form class="who" method="post" action="/login">
    <label for="who">${icon("user-round")}Signed in as</label>
    <select id="who" name="user" onchange="this.form.submit()">
      ${users.map((u) => `<option value="${u.id}" ${u.id === user.id ? "selected" : ""}>${esc(u.name)} · ${esc(u.title)}</option>`).join("")}
    </select>
  </form>
</aside>
<div class="content">
${banner ? `<div class="banner">${icon("triangle-alert")}${banner}</div>` : ""}
<main>${body}</main>
<footer class="foot"><span>Demo build for a fictional client. Sample data only.</span><span>Agents run on Claude. Every decision is made by a person.</span></footer>
</div>
</div>
<script src="${asset("app.js")}"></script>
</body></html>`;
}
