import { asset, esc, money, moneyShort, date, dateTime, ago, icon, chip, recChip, statusChip, REC, STATUS } from "./ui.js";
import { locationTiv, roleLabel, guide } from "../rules/appetite.js";
import { recommendationFor } from "../pipeline.js";

const ROLE_QUEUE = {
  assistant: { title: "Your work: check intake", statuses: ["intake_review", "error"] },
  underwriter: { title: "Your work: ready to decide", statuses: ["ready"], role: "underwriter" },
  senior: { title: "Your work: referred to you", statuses: ["referred"], role: "senior" },
  cuo: { title: "Your work: referred to you", statuses: ["referred"], role: "cuo" },
  compliance: { title: "Recently decided", statuses: ["decided"] },
};

export function waitingOnUser(s, user) {
  if (user.role === "assistant") return ["intake_review", "error"].includes(s.status) || (s.status === "decided" && s.broker_draft?.kind === "decline" && !s.broker_draft.sent);
  if (user.role === "compliance") return s.status === "decided";
  return ["ready", "referred"].includes(s.status) && s.assigned_role === user.role;
}

function queueRow(s) {
  const x = s.extraction;
  const name = x?.insured?.name ?? s.email.subject;
  const rec = s.analysis?.recommendation;
  const dec = s.decisions.at(-1);
  return `<tr onclick="location='/s/${s.id}'" tabindex="0">
    <td><span class="score" title="${esc(s.priority?.reasons?.join(" · "))}">${s.priority?.score ?? "—"}</span></td>
    <td><a href="/s/${s.id}" class="strong">${esc(name)}</a><div class="sub">${esc(s.ref)} · ${esc(x?.broker?.agency ?? s.email.from)}</div></td>
    <td>${statusChip(s.status)}${s.status === "referred" ? `<div class="sub">to ${esc(roleLabel(s.assigned_role))}</div>` : ""}</td>
    <td>${dec && s.status === "decided" ? chip(`${REC[dec.outcome].label}d by ${dec.by.split(" ")[0]}`, REC[dec.outcome].tone) : recChip(rec)}</td>
    <td class="num">${moneyShort(s.evaluation?.tiv)}</td>
    <td>${x?.coverage?.effective_date ? date(x.coverage.effective_date + "T12:00:00Z") : "—"}</td>
    <td class="num">${ago(s.received_at)}</td>
    <td class="muted small">${esc((s.priority?.reasons ?? []).slice(0, 2).join(" · "))}</td>
  </tr>`;
}

function table(rows, empty) {
  if (!rows.length) return `<div class="empty">${empty}</div>`;
  return `<table class="queue"><thead><tr><th title="Priority score">Priority</th><th>Insured</th><th>Status</th><th>Recommendation</th><th class="num">TIV</th><th>Starts</th><th class="num">Waiting</th><th>Why it's here</th></tr></thead><tbody>${rows.map(queueRow).join("")}</tbody></table>`;
}

export function queuePage({ subs, user, metrics }) {
  const byPriority = [...subs].sort((a, b) => (b.priority?.score ?? 0) - (a.priority?.score ?? 0));
  const mine = byPriority.filter((s) => waitingOnUser(s, user));
  const rest = byPriority.filter((s) => !mine.includes(s));
  const q = ROLE_QUEUE[user.role];
  return `
  <section class="metrics">
    <div><span>${metrics.last30Days}</span><label>Submissions, last 30 days</label></div>
    <div><span>${metrics.prepared}</span><label>${metrics.demo ? "Prepared in demo mode" : "Prepared by agents"}</label></div>
    <div><span>${metrics.medianFirstResponse}</span><label>Median first response</label><small>Today: 3 working days</small></div>
    <div><span>${metrics.completeOnArrival}</span><label>Complete on arrival</label></div>
    <div><span>${metrics.overrideRate}</span><label>Decisions differing from agents</label></div>
  </section>
  <section class="card">
    <div class="card-head"><h2>${esc(q.title)}</h2><span class="muted">${mine.length} waiting · sorted by start date, broker and time waiting</span></div>
    ${table(mine, "Nothing waiting on you right now.")}
  </section>
  <section class="card">
    <div class="card-head"><h2>All submissions</h2><span class="muted">${rest.length}</span></div>
    ${table(rest, "No other submissions.")}
  </section>`;
}

// ---------------------------------------------------------------------------------------

function evidenceFor(x, field) {
  const ev = (x.evidence ?? []).filter((e) => e.field === field || e.field.startsWith(field + "."));
  if (!ev.length) return "";
  return `<span class="ev" tabindex="0">${icon("file-text")}<span class="ev-pop">${ev.map((e) => `<b>${esc(e.document)}</b>“${esc(e.excerpt)}”`).join("<br>")}</span></span>`;
}

function editable(sub, user, field, value, display) {
  const edited = sub.edits.filter((e) => e.field === field).at(-1);
  const canEdit = user.role === "assistant" && ["intake_review", "awaiting_broker", "ready"].includes(sub.status);
  const shown = display ?? (value == null || value === "" ? `<span class="missing">Not found</span>` : esc(value));
  return `<span class="val ${edited ? "edited" : ""}" ${edited ? `title="Corrected by ${esc(edited.by)}: ${esc(edited.reason)}"` : ""}>${shown}${evidenceFor(sub.extraction, field)}${canEdit ? `<details class="fix"><summary title="Correct this field">${icon("pencil")}</summary><form method="post" action="/s/${sub.id}/edit"><input type="hidden" name="field" value="${esc(field)}"><input name="value" value="${esc(value ?? "")}" aria-label="New value"><input name="reason" required placeholder="Why (e.g. per SOV row 2)" aria-label="Reason"><button>Save</button></form></details>` : ""}</span>`;
}

function kv(rows) {
  return `<dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
}

const FIND_TONE = { pass: ["good", "check"], refer: ["warn", "arrow-up-right"], declined: ["bad", "circle-x"], note: ["info", "info"] };

function brief(sub) {
  const a = sub.analysis;
  if (!a) return "";
  return `<section class="card brief">
    <div class="card-head"><h2>${icon("sparkles")}Agent brief</h2><span>${recChip(a.recommendation)} ${chip(`${a.confidence} confidence`, "neutral")}</span></div>
    <p class="headline">${esc(a.headline)}</p>
    <p>${esc(a.summary)}</p>
    ${a.disagrees_with_guide ? `<div class="callout warn">${icon("triangle-alert")}<div><b>The analyst differs from the guide outcome (${esc(REC[sub.evaluation.guide_outcome].label)}).</b> ${esc(a.disagreement_reason)}</div></div>` : ""}
    <h3>Why</h3>
    <ul class="reasons">${a.reasons.map((r) => `<li>${esc(r.text)} <code>${esc(r.basis)}</code></li>`).join("")}</ul>
    <div class="two">
      <div><h3>Key exposures</h3><ul>${a.key_exposures.map((k) => `<li>${esc(k)}</li>`).join("")}</ul></div>
      <div><h3>Losses</h3><p>${esc(a.loss_view)}</p></div>
    </div>
    ${a.questions_for_underwriter.length ? `<h3>Left for you to judge</h3><ul>${a.questions_for_underwriter.map((k) => `<li>${esc(k)}</li>`).join("")}</ul>` : ""}
    ${a.suggested_terms.length ? `<h3>Terms to consider if quoting</h3><ul>${a.suggested_terms.map((k) => `<li>${esc(k)}</li>`).join("")}</ul>` : ""}
  </section>`;
}

function appetite(sub) {
  const ev = sub.evaluation;
  if (!ev) return "";
  const order = { declined: 0, refer: 1, note: 2, pass: 3 };
  const findings = [...ev.findings].sort((a, b) => order[a.status] - order[b.status]);
  return `<section class="card">
    <div class="card-head"><h2>${icon("list-checks")}Appetite check</h2><span class="muted">Guide ${esc(ev.guide_version)} · rules, not model output</span></div>
    ${ev.missing.length ? `<div class="callout info">${icon("mail-question-mark")}<div><b>Missing before anyone can decide</b><ul>${ev.missing.map((m) => `<li>${esc(m.detail)} <code>${m.id}</code></li>`).join("")}</ul></div></div>` : ""}
    <ul class="findings">${findings.map((f) => `<li class="f-${f.status}">${chip(f.status === "pass" ? "OK" : f.status === "declined" ? "Out" : f.status === "refer" ? "Refer" : "Note", FIND_TONE[f.status][0], FIND_TONE[f.status][1])}<div>${esc(f.text)}${f.evidence ? `<div class="sub">${esc(f.evidence)}</div>` : ""}</div><code>${esc(f.rule_id)}</code></li>`).join("")}</ul>
    <p class="authority">${icon("scale")}<span><b>Authority:</b> ${esc(ev.authority.label)}. ${esc(ev.authority.reason)}</span></p>
  </section>`;
}

function extracted(sub, user) {
  const x = sub.extraction;
  if (!x) return "";
  const e = (f, v, d) => editable(sub, user, f, v, d);
  const locs = x.locations
    .map((l, i) => `<tr>
      <td>${l.location_number}</td>
      <td>${e(`locations[${i}].address`, l.address)}<div class="sub">${esc([l.city, l.state, l.zip].filter(Boolean).join(", "))}</div></td>
      <td>${e(`locations[${i}].occupancy`, l.occupancy)}</td>
      <td>${e(`locations[${i}].construction`, l.construction)}</td>
      <td>${e(`locations[${i}].year_built`, l.year_built)}</td>
      <td>${e(`locations[${i}].sprinklered`, l.sprinklered, l.sprinklered === "unknown" ? '<span class="missing">Unknown</span>' : esc(l.sprinklered))}</td>
      <td class="num">${e(`locations[${i}].building_value`, l.building_value, money(l.building_value))}</td>
      <td class="num">${e(`locations[${i}].contents_value`, l.contents_value, money(l.contents_value))}</td>
      <td class="num">${e(`locations[${i}].bi_value`, l.bi_value, money(l.bi_value))}</td>
      <td class="num strong">${money(locationTiv(l))}</td>
    </tr>`)
    .join("");
  const claims = x.loss_history.claims;
  return `<section class="card">
    <div class="card-head"><h2>${icon("building-2")}Extracted details</h2><span class="muted">${icon("file-text")} shows the source line${user.role === "assistant" ? ` · ${icon("pencil")} corrects a field` : ""}${sub.edits.length ? ` · ${sub.edits.length} correction${sub.edits.length > 1 ? "s" : ""}` : ""}</span></div>
    <div class="two">
      ${kv([
        ["Insured", e("insured.name", x.insured.name)],
        ["Operations", e("insured.description_of_operations", x.insured.description_of_operations)],
        ["Mailing address", e("insured.mailing_address", x.insured.mailing_address)],
        ["Class", `${esc(guide.classes.find((c) => c.id === x.classification.class_id)?.label ?? "Not in guide")} <code>${esc(x.classification.class_id)}</code>`],
        ["Revenue · employees", `${e("insured.annual_revenue", x.insured.annual_revenue, money(x.insured.annual_revenue))} · ${e("insured.employees", x.insured.employees)}`],
        ["Years in business", e("insured.years_in_business", x.insured.years_in_business)],
      ])}
      ${kv([
        ["Effective", e("coverage.effective_date", x.coverage.effective_date)],
        ["Lines", esc(x.coverage.lines.join(", "))],
        ["GL limits", `${e("coverage.gl_each_occurrence", x.coverage.gl_each_occurrence, money(x.coverage.gl_each_occurrence))} / ${e("coverage.gl_aggregate", x.coverage.gl_aggregate, money(x.coverage.gl_aggregate))}`],
        ["Property deductible", e("coverage.property_deductible", x.coverage.property_deductible, money(x.coverage.property_deductible))],
        ["Broker", `${esc(x.broker.name)}, ${esc(x.broker.agency)}<div class="sub">${esc(x.broker.email)} · ${esc(sub.broker_tier)} broker</div>`],
        ["Prior carrier", esc(x.loss_history.carrier ?? "—")],
      ])}
    </div>
    <h3>Locations <span class="muted">· TIV ${money(sub.evaluation?.tiv)}</span></h3>
    <div class="scroll"><table class="dense"><thead><tr><th>#</th><th>Address</th><th>Occupancy</th><th>Construction</th><th>Built</th><th>Sprinklers</th><th class="num">Building</th><th class="num">Contents</th><th class="num">BI</th><th class="num">TIV</th></tr></thead><tbody>${locs}</tbody></table></div>
    <h3>Loss history ${x.loss_history.loss_runs_provided ? `<span class="muted">· ${esc(x.loss_history.years_covered)} years, valued ${esc(x.loss_history.valuation_date)}</span>` : `<span class="missing">· no loss runs attached</span>`}</h3>
    ${claims.length ? `<div class="scroll"><table class="dense"><thead><tr><th>Date</th><th>Line</th><th>What happened</th><th class="num">Paid</th><th class="num">Reserve</th><th>Status</th></tr></thead><tbody>${claims.map((c) => `<tr><td>${esc(c.date_of_loss)}</td><td>${esc(c.line)}</td><td>${esc(c.description)}</td><td class="num">${money(c.paid)}</td><td class="num">${money(c.reserve)}</td><td>${esc(c.status)}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">${x.loss_history.loss_runs_provided ? "No claims in the loss runs." : "—"}</p>`}
    ${x.broker_statements.length ? `<h3>What the broker says</h3><ul class="statements">${x.broker_statements.map((b) => `<li>${b.supported_by_documents ? chip("Backed by documents", "good") : chip("Unverified", "warn")} ${esc(b.statement)}</li>`).join("")}</ul>` : ""}
    ${x.extraction_notes.length ? `<div class="callout neutral">${icon("info")}<div><b>Intake notes</b><ul>${x.extraction_notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div></div>` : ""}
  </section>`;
}

function documentsCard(sub) {
  return `<section class="card">
    <div class="card-head"><h2>${icon("mail")}Broker email and documents</h2></div>
    <div class="email"><div class="sub">From ${esc(sub.email.from)} · ${dateTime(sub.received_at)}</div><b>${esc(sub.email.subject)}</b><pre>${esc(sub.email.body)}</pre></div>
    <ul class="docs">${sub.documents.map((d) => `<li><a href="/s/${sub.id}/doc/${encodeURIComponent(d.name)}" target="_blank" rel="noopener">${icon(d.type === "xlsx" ? "file-spreadsheet" : "file-text")}${esc(d.name)}</a><span class="sub">${Math.round(d.size / 1024)} KB · sha256 ${esc(d.sha256.slice(0, 12))}…</span></li>`).join("")}</ul>
  </section>`;
}

function actionPanel(sub, user, can) {
  const parts = [];
  if (sub.status === "processing") {
    parts.push(`<div class="working">${icon("loader-circle", "spin")}<div><b>Agents are reading the submission</b><div class="sub">${sub.documents.length} documents. This page refreshes by itself.</div></div></div>`);
  }
  if (sub.status === "waiting_for_agents" || sub.status === "error") {
    parts.push(`<div class="callout bad">${icon("circle-alert")}<div><b>${sub.status === "error" ? "The agents hit a problem" : "Agents not running"}</b><div>${esc(sub.error)}</div></div></div><form method="post" action="/s/${sub.id}/retry"><button class="btn">${icon("refresh-cw")}Run the agents again</button></form>`);
  }
  if (sub.status === "intake_review" && user.role === "assistant") {
    parts.push(`<h3>Check intake</h3><p class="sub">The intake agent filled in ${sub.extraction.locations.length} location${sub.extraction.locations.length > 1 ? "s" : ""} and ${sub.extraction.loss_history.claims.length} claims. Hover ${icon("file-text")} to see where each value came from; fix anything wrong with ${icon("pencil")}.</p>`);
    if (sub.broker_draft?.kind === "missing_information" && !sub.broker_draft.sent) parts.push(draftForm(sub, "Ask the broker for what's missing", true));
    parts.push(`<form method="post" action="/s/${sub.id}/confirm"><button class="btn ${sub.evaluation?.missing.length ? "" : "primary"}">${icon("database")}${sub.evaluation?.missing.length ? "Save to policy system anyway" : "Confirm and save to policy system"}</button><p class="sub">Creates the record through the policy system API and sends the file to an underwriter.</p></form>`);
  }
  if (sub.status === "awaiting_broker") {
    parts.push(`<h3>Waiting on the broker</h3><p class="sub">Asked ${dateTime(sub.broker_draft?.sent?.sent_at)} by ${esc(sub.broker_draft?.sent?.sent_by)}. When the broker replies, add their documents and the agents will reassess.</p>
    <form method="post" action="/s/${sub.id}/documents" enctype="multipart/form-data" class="stack"><input type="file" name="files" multiple required><textarea name="note" rows="3" placeholder="Paste the broker's reply (optional)"></textarea><button class="btn primary">${icon("upload")}Add and reassess</button></form>
    ${followupHint(sub)}`);
  }
  if (can.decide) parts.push(decisionForm(sub, user, can));
  else if (["ready", "referred"].includes(sub.status) && ["underwriter", "senior", "cuo"].includes(user.role)) parts.push(`<p class="sub">${icon("lock-keyhole")} ${esc(can.why)}.</p>`);
  else if (["ready", "referred"].includes(sub.status)) parts.push(`<p class="sub">${icon("clock")} With ${esc(roleLabel(sub.assigned_role).toLowerCase())}s for a decision.</p>`);
  if (sub.status === "decided") {
    const d = sub.decisions.at(-1);
    parts.push(`<h3>Decision</h3><div class="decision">${recChip(d.outcome)} <b>${esc(d.by)}</b>, ${esc(roleLabel(d.role).toLowerCase())}<div class="sub">${dateTime(d.at)}</div><p>${esc(d.rationale)}</p>${d.terms ? `<p class="sub"><b>Terms:</b> ${esc(d.terms)}</p>` : ""}${d.override_reason ? `<p class="sub"><b>Differs from the agent recommendation (${esc(REC[d.recommendation]?.label)}):</b> ${esc(d.override_reason)}</p>` : ""}</div>`);
    if (d.outcome === "decline" && user.role === "assistant" && sub.broker_draft?.kind === "decline" && !sub.broker_draft.sent) parts.push(draftForm(sub, "Send the decline to the broker", false));
    if (d.outcome === "decline" && !sub.broker_draft) parts.push(`<p class="sub">${icon("loader-circle", "spin")} Drafting the decline email…</p>`);
    if (d.outcome === "quote") parts.push(`<p class="sub">${icon("database")} Marked quote in progress on policy record ${esc(sub.policy_record_id)}. Rating happens in the policy system.</p>`);
  }
  if (sub.broker_draft?.sent) parts.push(`<p class="sub">${icon("send")} ${sub.broker_draft.kind === "decline" ? "Decline" : "Request"} sent to ${esc(sub.broker_draft.sent.to)} by ${esc(sub.broker_draft.sent.sent_by)}, ${dateTime(sub.broker_draft.sent.sent_at)}.</p>`);
  return parts.join("");
}

function draftForm(sub, title) {
  const d = sub.broker_draft;
  return `<form method="post" action="/s/${sub.id}/send" class="stack draft"><h3>${icon("mail")}${esc(title)}</h3><div class="sub">To ${esc(d.to)} · drafted by the broker email agent, edit freely</div><input name="subject" value="${esc(d.subject)}" aria-label="Subject"><textarea name="body" rows="11" aria-label="Email body">${esc(d.body)}</textarea><button class="btn primary">${icon("send")}Send to broker</button><p class="sub">Demo: goes to the outbox on the Compliance page, not to a real inbox.</p></form>`;
}

function followupHint(sub) {
  if (sub.source === "sample:kestrel-auto-body") return `<p class="sub">Demo: the broker's reply is <a href="/samples/_followups/kestrel-loss-runs.pdf" download>kestrel-loss-runs.pdf</a>. Sprinklers at Pflugerville: yes.</p>`;
  if (sub.source === "sample:ironline-metal-fabrication") return `<p class="sub">Demo: the broker's reply is <a href="/samples/_followups/ironline-matzinger-details.txt" download>ironline-matzinger-details.txt</a>.</p>`;
  return "";
}

function decisionForm(sub, user, can) {
  const rec = recommendationFor(sub, user);
  const referred = sub.analysis?.recommendation === "refer" && rec !== "refer";
  const radio = (v, label, enabled, why) => `<label class="opt ${enabled ? "" : "off"}" ${why ? `title="${esc(why)}"` : ""}><input type="radio" name="outcome" value="${v}" ${enabled ? "" : "disabled"} ${rec === v && enabled ? "checked" : ""} required><span>${icon(REC[v].icon)}${label}</span>${why && !enabled ? `<small>${esc(why)}</small>` : ""}</label>`;
  return `<form method="post" action="/s/${sub.id}/decide" class="stack decide" data-rec="${esc(rec)}">
    <h3>${icon("scale")}Your decision</h3>
    <p class="sub">${referred ? `Referred to you. The analyst leans ${rec ? recChip(rec) : "neither way"}.` : `Agent recommends ${recChip(rec)}.`} You decide.</p>
    <div class="opts">
      ${radio("quote", "Quote", can.quote, can.quoteWhy)}
      ${radio("decline", "Decline", true)}
      ${radio("refer", "Refer up", can.refer, can.refer ? null : "No higher authority")}
    </div>
    ${can.refer ? `<label class="field refer-to">Refer to <select name="refer_to">${can.referTo.map((r) => `<option value="${r}" ${r === sub.evaluation.authority.role ? "selected" : ""}>${esc(roleLabel(r))}</option>`).join("")}</select></label>` : ""}
    <label class="field">Reason for the record <textarea name="rationale" rows="4" required minlength="15" placeholder="What you relied on and why. Auditors read this."></textarea></label>
    <label class="field terms">Terms or conditions (optional) <textarea name="terms" rows="2" placeholder="${esc(sub.analysis?.suggested_terms?.slice(0, 2).join("; "))}"></textarea></label>
    <label class="field override" hidden>Why your decision differs from the agent <textarea name="override_reason" rows="2"></textarea></label>
    ${!sub.evaluation.complete ? `<div class="callout info">${icon("info")}<div>Required information is still missing. Quoting is off until it arrives.</div></div>` : ""}
    <button class="btn primary">${icon("check")}Record decision</button>
  </form>`;
}

function timeline(events, sub) {
  const label = {
    "submission.received": "Submission received in the shared inbox",
    "agent.intake.completed": "Intake agent read the documents",
    "rules.evaluated": "Appetite rules checked",
    "agent.analyst.completed": "Analyst agent wrote the brief",
    "agent.broker_email.drafted": "Broker email agent drafted a reply",
    "extraction.corrected": "Field corrected",
    "intake.confirmed": "Intake confirmed",
    "policy_system.record_saved": "Saved to policy system",
    "broker_email.sent": "Email sent to broker",
    "documents.added": "Broker documents added",
    "decision.quote": "Decision: quote",
    "decision.decline": "Decision: decline",
    "decision.refer": "Decision: refer",
    "agent.failed": "Agent error",
    "agents.rerun_requested": "Agents re-run requested",
  };
  return `<section class="card">
    <div class="card-head"><h2>${icon("history")}Record</h2><a href="/audit/${sub.id}">Full audit record</a></div>
    <ol class="timeline">${events
      .slice()
      .reverse()
      .map((e) => `<li class="t-${e.actor.type}"><span class="dot">${icon(e.actor.type === "agent" ? "bot" : e.actor.type === "user" ? "user" : "inbox")}</span><div><b>${esc(label[e.action] ?? e.action)}</b>${e.action === "extraction.corrected" ? `<div class="sub">${esc(e.detail.field)}: ${esc(e.detail.from)} → ${esc(e.detail.to)} (${esc(e.detail.reason)})</div>` : ""}<div class="sub">${esc(e.actor.name)} · ${dateTime(e.at)}</div></div></li>`)
      .join("")}</ol>
  </section>`;
}

export function submissionPage({ sub, user, can, events }) {
  const x = sub.extraction;
  const ev = sub.evaluation;
  return `
  <a href="/queue" class="back">${icon("arrow-left")}Queue</a>
  <section class="subhead">
    <div>
      <h1>${esc(x?.insured?.name ?? sub.email.subject)}</h1>
      <div class="meta">${esc([sub.ref, x?.insured?.description_of_operations].filter(Boolean).join(" · "))}</div>
      <div class="chips">${statusChip(sub.status)} ${recChip(sub.analysis?.recommendation)} ${ev ? chip(ev.authority.label, "neutral", "scale") : ""} ${ev ? chip(ev.appetite === "in" ? "In appetite" : ev.appetite === "out" ? "Out of appetite" : "Guide exception", ev.appetite === "in" ? "good" : ev.appetite === "out" ? "bad" : "warn") : ""}</div>
    </div>
    <dl class="facts">
      <div><dt>TIV</dt><dd>${moneyShort(ev?.tiv)}</dd></div>
      <div><dt>Starts</dt><dd>${x?.coverage?.effective_date ? date(x.coverage.effective_date + "T12:00:00Z") : "—"}</dd></div>
      <div><dt>Waiting</dt><dd>${ago(sub.received_at)}</dd></div>
      <div title="${esc(sub.priority?.reasons?.join(" · "))}"><dt>Priority</dt><dd>${sub.priority?.score ?? "—"}</dd></div>
    </dl>
  </section>
  <div class="workspace">
    <div class="main-col">
      ${brief(sub)}
      ${appetite(sub)}
      ${extracted(sub, user)}
      ${documentsCard(sub)}
    </div>
    <aside class="side-col">
      <section class="card sticky">${actionPanel(sub, user, can) || `<p class="sub">Nothing for you to do here.</p>`}</section>
      ${timeline(events, sub)}
    </aside>
  </div>`;
}

// ---------------------------------------------------------------------------------------

export function auditPage({ sub, events, chain }) {
  const d = sub.decisions;
  const runs = sub.agent_runs;
  return `
  <a href="/s/${sub.id}" class="back">${icon("arrow-left")}Back to submission</a>
  <section class="card print">
    <div class="card-head"><h1>Decision record: ${esc(sub.extraction?.insured?.name ?? sub.ref)}</h1><span><a class="btn" href="/api/submissions/${sub.id}/audit.json" download>${icon("download")}JSON</a> <button class="btn" onclick="print()">Print</button></span></div>
    <p class="sub">${esc(sub.ref)} · policy record ${esc(sub.policy_record_id ?? "not yet created")} · received ${dateTime(sub.received_at)} · audit chain ${chain.ok ? chip("verified", "good", "shield-check") : chip(`broken at event ${chain.broken_at}`, "bad")}</p>
    <h2>Who decided and why</h2>
    ${d.length ? d.map((x) => `<div class="decision">${recChip(x.outcome)}${x.refer_to ? ` to ${esc(roleLabel(x.refer_to))}` : ""} · <b>${esc(x.by)}</b> (${esc(roleLabel(x.role))}) · ${dateTime(x.at)}<p>${esc(x.rationale)}</p>${x.terms ? `<p><b>Terms:</b> ${esc(x.terms)}</p>` : ""}<p class="sub">Agent recommendation to this decider: ${esc(REC[x.recommendation]?.label ?? "none")} (${esc(x.recommendation_confidence)} confidence${x.agent_recommendation && x.agent_recommendation !== x.recommendation ? `; file recommendation ${esc(REC[x.agent_recommendation].label)}` : ""}). ${x.agrees_with_recommendation ? "Decision matches." : `Decision differs: ${esc(x.override_reason)}`}</p><p class="sub">Relied on guide ${esc(x.information_used.guide_version)}, extraction ${esc(x.information_used.extraction_digest)} with ${x.information_used.corrections} correction(s), findings ${esc(x.information_used.findings.join(", ") || "none")}, agents ${esc(Object.entries(x.information_used.agent_versions).map(([k, v]) => `${k} ${v}`).join(", "))}.</p></div>`).join("") : `<p class="muted">No decision yet.</p>`}
    <h2>Information used</h2>
    <table class="dense"><thead><tr><th>Document</th><th>SHA-256</th><th>Added</th></tr></thead><tbody>${sub.documents.map((x) => `<tr><td>${esc(x.name)}</td><td><code>${esc(x.sha256)}</code></td><td>${dateTime(x.added_at)}</td></tr>`).join("")}</tbody></table>
    ${sub.edits.length ? `<h3>Corrections by people</h3><table class="dense"><thead><tr><th>Field</th><th>From</th><th>To</th><th>By</th><th>Why</th></tr></thead><tbody>${sub.edits.map((e) => `<tr><td><code>${esc(e.field)}</code></td><td>${esc(e.from)}</td><td>${esc(e.to)}</td><td>${esc(e.by)}</td><td>${esc(e.reason)}</td></tr>`).join("")}</tbody></table>` : ""}
    <h2>Recommendation</h2>
    ${sub.analysis ? `<p>${recChip(sub.analysis.recommendation)} ${esc(sub.analysis.summary)}</p><ul>${sub.analysis.reasons.map((r) => `<li>${esc(r.text)} <code>${esc(r.basis)}</code></li>`).join("")}</ul>` : "<p>—</p>"}
    <h2>Agent runs</h2>
    <table class="dense"><thead><tr><th>Agent</th><th>Prompt</th><th>Model</th><th>Started</th><th class="num">Tokens in / out</th><th class="num">Seconds</th><th>Result</th></tr></thead><tbody>${runs.map((r) => `<tr><td>${esc(r.agent)}</td><td>${esc(r.prompt_version)}</td><td>${esc(r.served_model ?? r.requested_model)}</td><td>${dateTime(r.started_at)}</td><td class="num">${r.input_tokens ?? "—"} / ${r.output_tokens ?? "—"}</td><td class="num">${r.latency_ms ? (r.latency_ms / 1000).toFixed(1) : "—"}</td><td>${esc(r.error ?? r.stop_reason)}</td></tr>`).join("")}</tbody></table>
    <h2>Event log</h2>
    <table class="dense"><thead><tr><th>#</th><th>When</th><th>Who</th><th>What</th><th>Hash</th></tr></thead><tbody>${events.map((e) => `<tr><td>${e.seq}</td><td>${dateTime(e.at)}</td><td>${esc(e.actor.name)}</td><td>${esc(e.action)}</td><td><code title="previous ${esc(e.prev_hash)}">${esc(e.hash.slice(0, 16))}</code></td></tr>`).join("")}</tbody></table>
  </section>`;
}

export function compliancePage({ demo = false, chain, versions, changelog, evalRuns, evalState, outbox, stats, subs }) {
  const latest = evalRuns[0];
  return `
  <h1>Compliance</h1>
  <p class="lede">What the agents did, how they are tested, who changed what, and the full record for any submission.</p>
  <section class="metrics">
    <div><span>${chain.ok ? "Intact" : "Broken"}</span><label>Audit chain</label><small>${chain.events} events, each hashed with the one before</small></div>
    <div><span>${stats.decisions}</span><label>Decisions by people</label><small>Agents made none</small></div>
    <div><span>${stats.overrides}</span><label>Differed from the agent</label><small>Each has a written reason</small></div>
    <div><span>${latest ? `${latest.passed}/${latest.total}` : "—"}</span><label>Agent tests passing</label><small>${latest ? `Run ${dateTime(latest.at)}` : "Not run yet"}</small></div>
  </section>
  <section class="card">
    <div class="card-head"><h2>${icon("list-checks")}Agent tests</h2>
      <form method="post" action="/compliance/evals"><button class="btn" ${evalState.running || demo ? "disabled" : ""} ${demo ? 'title="Needs an Anthropic API key"' : ""}>${evalState.running ? `${icon("loader-circle", "spin")}Running ${evalState.done}/${evalState.total}` : `${icon("refresh-cw")}Run the tests`}</button></form></div>
    <p class="sub">Eight labelled submissions run through the real agents. Each must get the right recommendation, authority, missing items and total insured value. A prompt or guide change ships only when these pass and it is approved below.</p>
    ${demo ? `<div class="callout neutral">${icon("info")}<div>This site runs in demo mode, so the tests are switched off: run against the built-in stand-in they would pass by construction and prove nothing. Set an Anthropic API key and they run against the real agents; locally, <code>npm run eval</code> does the same.</div></div>` : ""}
    ${latest ? `<table class="dense"><thead><tr><th>Case</th><th>Expected</th><th>Agents said</th><th>Authority</th><th>TIV</th><th>Missing</th><th></th></tr></thead><tbody>${latest.results.map((r) => `<tr><td>${esc(r.insured)}</td><td>${recChip(r.expected.recommendation)}</td><td>${r.got ? recChip(r.got.recommendation) : esc(r.error)}</td><td>${r.checks.authority ? "✓" : "✗"}</td><td>${r.checks.tiv ? "✓" : "✗"}</td><td>${r.checks.missing ? "✓" : "✗"}</td><td>${r.pass ? chip("Pass", "good") : chip("Fail", "bad")}</td></tr>`).join("")}</tbody></table><p class="sub">Versions tested: ${esc(Object.entries(latest.versions).map(([k, v]) => `${k} ${v}`).join(" · "))}</p>` : ""}
  </section>
  <section class="card">
    <div class="card-head"><h2>${icon("history")}Changes to agents and rules</h2><span class="muted">Live: ${esc(Object.entries(versions).map(([k, v]) => `${k} ${v}`).join(" · "))}</span></div>
    <table class="dense"><thead><tr><th>Date</th><th>Component</th><th>Version</th><th>Change</th><th>Tested</th><th>Approved by</th></tr></thead><tbody>${changelog.map((c) => `<tr><td>${esc(c.date)}</td><td>${esc(c.component)}</td><td>${esc(c.version)}</td><td>${esc(c.change)}</td><td>${esc(c.tested)}</td><td>${esc(c.approved_by)}</td></tr>`).join("")}</tbody></table>
  </section>
  <section class="card">
    <div class="card-head"><h2>${icon("file-text")}Records by submission</h2></div>
    <table class="dense"><thead><tr><th>Submission</th><th>Status</th><th>Decision</th><th></th></tr></thead><tbody>${subs.map((s) => `<tr><td>${esc(s.extraction?.insured?.name ?? s.ref)} <span class="sub">${esc(s.ref)}</span></td><td>${statusChip(s.status)}</td><td>${s.decisions.at(-1) ? `${recChip(s.decisions.at(-1).outcome)} ${esc(s.decisions.at(-1).by)}` : "—"}</td><td><a href="/audit/${s.id}">Audit record</a></td></tr>`).join("")}</tbody></table>
  </section>
  <section class="card">
    <div class="card-head"><h2>${icon("send")}Outbox to brokers</h2><span class="muted">Demo stand-in for the shared mailbox</span></div>
    ${outbox.length ? `<table class="dense"><thead><tr><th>Sent</th><th>To</th><th>Subject</th><th>By</th></tr></thead><tbody>${outbox.map((m) => `<tr><td>${dateTime(m.sent_at)}</td><td>${esc(m.to)}</td><td>${esc(m.subject)}</td><td>${esc(m.sent_by)}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">Nothing sent yet.</p>`}
  </section>`;
}

export function policyPage({ records }) {
  return `
  <h1>Policy system <span class="muted">(stand-in)</span></h1>
  <p class="lede">Tarnfield's policy system has an API that creates and reads records. This stand-in exposes the same two calls at <code>/stub/policy-system/api/records</code>, so the desk writes to it exactly as it would to the real one.</p>
  <section class="card">${records.length ? `<table class="dense"><thead><tr><th>Record</th><th>Insured</th><th>Status</th><th>Created by</th><th>Updated</th><th></th></tr></thead><tbody>${records.map((r) => `<tr><td><code>${esc(r.id)}</code></td><td>${esc(r.payload.insured.name)}</td><td>${esc(r.status)}</td><td>${esc(r.created_by)}</td><td>${dateTime(r.updated_at)}</td><td><a href="/stub/policy-system/api/records/${esc(r.id)}" target="_blank">JSON</a></td></tr>`).join("")}</tbody></table>` : `<p class="muted">No records yet. They appear when an assistant confirms intake.</p>`}</section>`;
}

export function newPage() {
  return `
  <h1>New submission</h1>
  <p class="lede">Drop in a broker email and its attachments, as they'd arrive in the shared inbox. PDFs, spreadsheets (.xlsx, .csv) and text files are read by the intake agent.</p>
  <form class="card stack narrow" method="post" action="/new" enctype="multipart/form-data">
    <label class="field">From <input name="from" required placeholder="Jane Broker <jane@agency.example>"></label>
    <label class="field">Subject <input name="subject" required placeholder="New submission: ACME Corp, eff. 3/1"></label>
    <label class="field">Email body <textarea name="body" rows="7" required></textarea></label>
    <label class="field">Broker relationship <select name="tier"><option value="standard">Standard</option><option value="preferred">Preferred</option><option value="new">New to Tarnfield</option></select></label>
    <label class="field">Attachments <input type="file" name="files" multiple required></label>
    <button class="btn primary">${icon("upload")}Send to the agents</button>
  </form>`;
}

export function aboutPage({ versions, repoUrl }) {
  return `
  <h1>How the Submission Desk works</h1>
  <p class="lede">Agents do the reading, keying and checking that takes an assistant about 45 minutes per submission. People confirm the data and make every quote, decline or refer decision. Everything is recorded.</p>
  <section class="card flow">
    <ol>
      <li>${icon("inbox")}<div><b>Broker email arrives</b><span>The shared inbox hands each submission to the desk with its attachments.</span></div></li>
      <li>${icon("bot")}<div><b>Intake agent</b><span>Reads the email, application, statement of values and loss runs. Fills in every field the assistants key today, cites the line each value came from, and flags broker claims that no document backs up.</span></div></li>
      <li>${icon("list-checks")}<div><b>Appetite rules</b><span>Plain code, not a model: class, territory, building age and construction, sprinklers, losses, completeness and authority, each tied to a rule id in the appetite guide.</span></div></li>
      <li>${icon("bot")}<div><b>Analyst agent</b><span>Writes the one-page brief and a recommendation with reasons that point at findings. It flags when it disagrees with the guide instead of hiding it.</span></div></li>
      <li>${icon("bot")}<div><b>Broker email agent</b><span>Drafts the request for missing items, or the decline note, for an assistant to send.</span></div></li>
      <li>${icon("user")}<div><b>Assistant confirms</b><span>Checks the extraction against the sources, corrects anything wrong (logged), and saves the record through the policy system API.</span></div></li>
      <li>${icon("scale")}<div><b>Underwriter decides</b><span>Quote, decline or refer, with a written reason. Authority limits are enforced. A decision that differs from the agent needs its own reason.</span></div></li>
      <li>${icon("shield-check")}<div><b>Record</b><span>Every step is a hash-chained audit event with the documents, versions and people involved. Compliance can pull any file and replay why it was decided.</span></div></li>
    </ol>
  </section>
  <section class="card"><h2>Running now</h2><p>${esc(Object.entries(versions).map(([k, v]) => `${k}: ${v}`).join(" · "))}</p><p><a href="/present">Presentation slides</a>${repoUrl ? ` · <a href="${esc(repoUrl)}">Code, assumptions and setup</a>` : ""}</p></section>`;
}

// A short deck for the client presentation, served by the app so the video can cut straight
// from slides to the live product. Arrow keys or space to move.
export function deckPage({ metrics }) {
  const slides = [
    `<p class="kicker">Tarnfield Commercial Insurance · underwriting operations</p><h1>Same-day answers for brokers, with a person on every decision</h1><p>The Submission Desk: agents that prepare each broker submission for an underwriter.</p>`,
    `<h2>Today</h2><div class="big3"><div><b>1,200</b><span>submissions a month into one shared inbox</span></div><div><b>~45 min</b><span>of assistant reading and keying per file, half a day for big schedules</span></div><div><b>3 days</b><span>to a first response, while the broker shops the same risk to other carriers</span></div></div><p class="note">About 4 in 10 arrive incomplete, usually missing loss runs or building details. Files are worked oldest first.</p>`,
    `<h2>What changes</h2><ol class="steps"><li><b>Intake agent</b> reads the email, application, SOV and loss runs and fills every field, citing the source line.</li><li><b>Appetite rules</b> check class, territory, buildings, losses, completeness and authority. Plain code, tied to the guide.</li><li><b>Analyst agent</b> writes a one-page brief and a recommendation with reasons.</li><li><b>Broker email agent</b> drafts the request for what's missing, or the decline.</li><li><b>People decide.</b> Assistants confirm the data in minutes. Underwriters quote, decline or refer.</li></ol>`,
    `<h2>Who does what</h2><table class="who"><tr><th></th><th>Agents</th><th>People</th></tr><tr><td>Reading and keying</td><td>Extract every field with evidence</td><td>Assistant checks and corrects</td></tr><tr><td>Appetite and authority</td><td>Rules flag every exception</td><td>Authority limits enforced in the product</td></tr><tr><td>Recommendation</td><td>Brief, reasons, terms to consider</td><td>Underwriter decides, with a written reason</td></tr><tr><td>Broker reply</td><td>Draft</td><td>Assistant edits and sends</td></tr></table>`,
    `<h2>For compliance</h2><ul class="list"><li>Every step is an audit event, hash-chained so nothing can be changed afterwards without showing.</li><li>For any file: the documents used (with fingerprints), every correction, the recommendation, who decided, why, and under which agent and guide versions.</li><li>Agents are tested against labelled submissions before any change ships, and each change records who approved it.</li><li>A decision that differs from the agent needs its own reason, so overrides are visible and reviewable.</li></ul>`,
    `<h2>What it's worth</h2><div class="big3"><div><b>~740 h</b><span>assistant time back a month (45 min to ~8 min per file)</span></div><div><b>Same day</b><span>first response for complete files; minutes for out-of-appetite declines</span></div><div><b>~$0.15</b><span>agent cost per submission</span></div></div><p class="note">Assumptions: 1,200 files a month; 9 assistants; win rate on quotes rises from 1 in 4 as responses get faster. Each is listed in the README for Tarnfield to replace with their own numbers.</p>`,
    `<h2>Pilot plan</h2><ol class="steps"><li><b>Week 1:</b> load the real appetite guide and the policy system's field list; run the test set on 200 past submissions.</li><li><b>Weeks 2 to 4:</b> two assistants and three underwriters use it beside the current process. Measure time per file and accuracy.</li><li><b>Week 5:</b> compliance review of the audit records, then roll out to all nine assistants and fourteen underwriters.</li></ol><p class="note">${metrics.demo ? `This link runs in demo mode: ${metrics.prepared} sample submissions prepared by the stand-in, no API key needed.` : `Live now: ${metrics.prepared} submissions prepared by the agents in this demo.`}</p>`,
  ];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Submission Desk · Tarnfield</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&display=swap"><link rel="stylesheet" href="${asset("deck.css")}"></head>
<body>${slides.map((s, i) => `<section class="slide" id="s${i + 1}"><div>${s}</div><footer>Tarnfield Submission Desk · ${i + 1}/${slides.length}</footer></section>`).join("")}
<script>const s=[...document.querySelectorAll('.slide')];let i=0;const go=n=>{i=Math.max(0,Math.min(s.length-1,n));s[i].scrollIntoView({behavior:'smooth'})};addEventListener('keydown',e=>{if(['ArrowRight','ArrowDown',' ','PageDown'].includes(e.key)){e.preventDefault();go(i+1)}if(['ArrowLeft','ArrowUp','PageUp'].includes(e.key)){e.preventDefault();go(i-1)}});</script></body></html>`;
}
