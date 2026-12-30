// Shared HTML helpers. Server-rendered on purpose: the assistants and underwriters use this
// all day next to the policy system, so it has to load fast and work without a build step.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const ICON_DIR = path.join(path.dirname(require.resolve("lucide-static/package.json")), "icons");
const iconCache = new Map();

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

export function layout({ title, user, users, active, body, refresh, banner }) {
  const nav = [
    ["queue", "/queue", "inbox", "Queue"],
    ["new", "/new", "upload", "New submission"],
    ["compliance", "/compliance", "shield-check", "Compliance"],
    ["policy", "/policy-system", "database", "Policy system"],
    ["about", "/about", "book-open", "How it works"],
  ];
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Tarnfield Submission Desk</title>
${refresh ? `<meta http-equiv="refresh" content="${refresh}">` : ""}
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
<link rel="stylesheet" href="/static/styles.css">
</head><body>
<header class="top">
  <a class="brand" href="/queue"><span class="mark">TC</span><span><strong>Submission Desk</strong><small>Tarnfield Commercial Insurance</small></span></a>
  <nav>${nav.map(([k, href, ic, label]) => `<a href="${href}" class="${active === k ? "on" : ""}">${icon(ic)}${label}</a>`).join("")}</nav>
  <form class="who" method="post" action="/login">
    ${icon("user-round")}
    <select name="user" onchange="this.form.submit()" aria-label="Signed in as">
      ${users.map((u) => `<option value="${u.id}" ${u.id === user.id ? "selected" : ""}>${esc(u.name)} · ${esc(u.title)}</option>`).join("")}
    </select>
  </form>
</header>
${banner ? `<div class="banner">${banner}</div>` : ""}
<main>${body}</main>
<footer class="foot">Demo build for a fictional client. Sample data only. Agents run on Claude; every decision is made by a person.</footer>
<script src="/static/app.js"></script>
</body></html>`;
}
