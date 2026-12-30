// Deterministic appetite, completeness and authority checks.
// These are plain rules taken from the appetite guide, not model output, so the same
// submission always gets the same findings and an auditor can trace each one to a rule id.
import fs from "node:fs";

export const guide = JSON.parse(fs.readFileSync(new URL("../../data/appetite-guide.json", import.meta.url)));

const DAY = 24 * 3600 * 1000;

export function locationTiv(l) {
  return (l.building_value ?? 0) + (l.contents_value ?? 0) + (l.bi_value ?? 0);
}

function roleRank(role) {
  return guide.authority.findIndex((a) => a.role === role);
}

export function authorityFor(tiv) {
  return (guide.authority.find((a) => tiv <= a.max_tiv) ?? guide.authority.at(-1)).role;
}

export function roleLabel(role) {
  return guide.authority.find((a) => a.role === role)?.label ?? role;
}

// `sub` is the intake agent's extraction (see agents/intake.js), `received` an ISO date.
export function evaluate(sub, { received, hasLossRunDoc }) {
  const findings = [];
  const add = (f) => findings.push(f);
  const locs = sub.locations ?? [];
  const tiv = locs.reduce((a, l) => a + locationTiv(l), 0);

  // --- Completeness ---------------------------------------------------------
  const missing = [];
  if (!sub.insured?.name || !sub.insured?.description_of_operations) missing.push({ id: "REQ-APP", detail: "Applicant name or description of operations not found" });
  if (!locs.length) missing.push({ id: "REQ-SOV", detail: "No locations found" });
  locs.forEach((l) => {
    const gaps = [];
    if (!l.construction) gaps.push("construction");
    if (!l.year_built) gaps.push("year built");
    if (l.sprinklered == null || l.sprinklered === "unknown") gaps.push("sprinkler status");
    if (!locationTiv(l)) gaps.push("values");
    if (gaps.length) missing.push({ id: "REQ-SOV", detail: `Location ${l.location_number} (${l.address ?? "address unknown"}): ${gaps.join(", ")} missing` });
  });
  const lossRunsPresent = hasLossRunDoc && sub.loss_history?.loss_runs_provided;
  if (!lossRunsPresent) {
    missing.push({ id: "REQ-LOSS", detail: "Loss runs not included with the submission" });
  } else {
    const years = sub.loss_history.years_covered ?? 0;
    if (years < 5) missing.push({ id: "REQ-LOSS", detail: `Loss runs cover ${years} years; five are required` });
    const val = sub.loss_history.valuation_date ? Date.parse(sub.loss_history.valuation_date) : NaN;
    if (Number.isNaN(val)) missing.push({ id: "REQ-LOSS", detail: "Loss run valuation date not shown" });
    else if (Date.parse(received) - val > 90 * DAY) missing.push({ id: "REQ-LOSS", detail: `Loss runs valued ${sub.loss_history.valuation_date}, more than 90 days before receipt` });
  }
  if (!sub.coverage?.effective_date) missing.push({ id: "REQ-EFF", detail: "Proposed effective date not found" });
  if (!sub.coverage?.gl_each_occurrence || !sub.coverage?.property_deductible) missing.push({ id: "REQ-LIMITS", detail: "GL limits or property deductible not found" });
  for (const m of missing) m.label = guide.required_information.find((r) => r.id === m.id)?.label;

  // --- Class of business ----------------------------------------------------
  const cls = guide.classes.find((c) => c.id === sub.classification?.class_id);
  if (!cls) {
    add({ rule_id: "CLS-NONE", status: "refer", text: "Class of business is not listed in the appetite guide. Guide exceptions are always referred.", evidence: sub.classification?.reason ?? sub.insured?.description_of_operations });
  } else {
    add({
      rule_id: cls.id,
      status: cls.status === "accepted" ? "pass" : cls.status,
      text: `${cls.label}: ${cls.status === "accepted" ? "in appetite" : cls.status === "refer" ? "referral class" : "out of appetite"}.${cls.conditions ? " " + cls.conditions : ""}`,
      evidence: sub.classification?.reason,
    });
  }

  // --- Territory ------------------------------------------------------------
  const states = [...new Set(locs.map((l) => l.state).filter(Boolean))];
  for (const st of states) {
    const t = guide.territory;
    const note = t.notes[st] ? ` ${t.notes[st]}` : "";
    if (t.declined.includes(st)) add({ rule_id: `TER-${st}`, status: "declined", text: `${st} is outside the property territory.${note}`, evidence: locs.filter((l) => l.state === st).map((l) => l.address).join("; ") });
    else if (t.refer.includes(st)) add({ rule_id: `TER-${st}`, status: "refer", text: `${st} requires referral.${note}`, evidence: null });
    else if (!t.accepted.includes(st)) add({ rule_id: `TER-${st}`, status: "refer", text: `${st} is not listed in the territory section. Referred as a guide exception.`, evidence: null });
    else if (st === "TX") {
      const coastal = locs.filter((l) => l.state === "TX" && t.tx_tier1_zip_prefixes.some((p) => String(l.zip ?? "").startsWith(p)));
      add(coastal.length
        ? { rule_id: "TER-TX1", status: "declined", text: "Texas Tier 1 coastal location.", evidence: coastal.map((l) => l.address).join("; ") }
        : { rule_id: "TER-TX", status: "pass", text: "Texas, inland locations only.", evidence: null });
    } else add({ rule_id: `TER-${st}`, status: "pass", text: `${st} is in territory.`, evidence: null });
  }

  // --- Buildings ------------------------------------------------------------
  for (const l of locs) {
    const where = `Location ${l.location_number} (${l.address ?? "?"})`;
    const ltiv = locationTiv(l);
    if (l.year_built && l.year_built < 1940) {
      const u = (l.updates ?? "").toLowerCase();
      const recent = (k) => {
        const m = u.match(new RegExp(`${k}[^0-9]*(\\d{4})`));
        return m && new Date(received).getFullYear() - Number(m[1]) <= 20;
      };
      const all = ["roof", "electric", "plumb", "heat"].every(recent);
      add({ rule_id: "BLD-AGE", status: all ? "pass" : "refer", text: `${where} built ${l.year_built}. ${all ? "All four systems updated in the last 20 years." : "Not all of roof, electrical, plumbing and heating shown as updated in the last 20 years."}`, evidence: l.updates || "No updates listed" });
    }
    if (/frame/i.test(l.construction ?? "") && !/non-?combustible|masonry/i.test(l.construction ?? "") && ltiv > 5_000_000) add({ rule_id: "BLD-FRAME", status: "refer", text: `${where} is frame construction with TIV over $5M.`, evidence: l.construction });
    if (l.sprinklered === "no" && ltiv > 10_000_000) add({ rule_id: "BLD-SPRINK", status: "refer", text: `${where} is unsprinklered with TIV over $10M.`, evidence: null });
    if (l.protection_class >= 9) add({ rule_id: "BLD-PC", status: "declined", text: `${where} is protection class ${l.protection_class}.`, evidence: null });
  }

  // --- Losses ---------------------------------------------------------------
  const claims = sub.loss_history?.claims ?? [];
  const incurred = (c) => (c.paid ?? 0) + (c.reserve ?? 0);
  // Group claims from one event (same date) so a single occurrence split across lines counts once.
  const byEvent = new Map();
  claims.forEach((c, i) => {
    const key = c.date_of_loss ?? `undated-${i}`;
    byEvent.set(key, (byEvent.get(key) ?? 0) + incurred(c));
  });
  const largest = Math.max(0, ...byEvent.values());
  const propertyClaims = claims.filter((c) => /prop/i.test(c.line ?? "")).length;
  const openSuits = claims.filter((c) => /gen|liab|gl/i.test(c.line ?? "") && /suit|litig/i.test(c.status ?? ""));
  if (lossRunsPresent) {
    const large = guide.loss_rules.find((r) => r.id === "LOSS-LARGE");
    add(largest > large.threshold
      ? { rule_id: "LOSS-LARGE", status: "refer", text: `Largest loss event incurred $${largest.toLocaleString("en-US")}, over $250,000.`, evidence: claims.filter((c, i) => byEvent.get(c.date_of_loss ?? `undated-${i}`) === largest).map((c) => c.description).join("; ") }
      : { rule_id: "LOSS-LARGE", status: "pass", text: `Largest loss event $${largest.toLocaleString("en-US")}.`, evidence: null });
    if (propertyClaims > 3) add({ rule_id: "LOSS-FREQ", status: "refer", text: `${propertyClaims} property claims in the loss runs.`, evidence: null });
    if (openSuits.length) add({ rule_id: "LOSS-SUIT", status: "refer", text: "Open GL claim in litigation.", evidence: openSuits.map((c) => c.description).join("; ") });
    const cat = claims.filter((c) => /hurricane|named storm|tropical/i.test(c.description ?? ""));
    if (cat.length) add({ rule_id: "LOSS-CAT", status: "note", text: "Named-storm loss in the last five years.", evidence: cat.map((c) => c.description).join("; ") });
  }

  // --- Account size and authority --------------------------------------------
  if (tiv > guide.max_account_tiv) add({ rule_id: "TIV-MAX", status: "declined", text: `Account TIV $${tiv.toLocaleString("en-US")} is over the $100M maximum.`, evidence: null });

  const declined = findings.filter((f) => f.status === "declined");
  const referred = findings.filter((f) => f.status === "refer");
  const appetite = declined.length ? "out" : referred.length ? "refer" : "in";

  let role = authorityFor(tiv);
  let authorityReason = `TIV $${tiv.toLocaleString("en-US")} sits within ${roleLabel(role).toLowerCase()} authority.`;
  if (appetite === "refer" && roleRank(role) < roleRank("senior")) {
    role = "senior";
    authorityReason = "Guide exceptions are always referred, so a senior underwriter decides.";
  }
  if (appetite === "out") authorityReason = "Out of appetite. Any underwriter can decline.";
  const declineRole = appetite === "out" ? "underwriter" : role;

  let guideOutcome = "quote";
  if (appetite === "out") guideOutcome = "decline";
  else if (missing.length) guideOutcome = "request_info";
  else if (appetite === "refer" || role !== "underwriter") guideOutcome = "refer";

  return {
    guide_version: guide.version,
    tiv,
    states,
    findings,
    appetite,
    missing,
    complete: missing.length === 0,
    authority: { role: declineRole, label: roleLabel(declineRole), reason: authorityReason, tiv_role: authorityFor(tiv) },
    guide_outcome: guideOutcome,
    metrics: { locations: locs.length, claims: claims.length, property_claims: propertyClaims, total_incurred: claims.reduce((a, c) => a + incurred(c), 0), largest_loss_event: largest, open_claims: claims.filter((c) => /open|suit/i.test(c.status ?? "")).length },
  };
}

// Queue order. Today Tarnfield works oldest first; underwriters asked to also see the
// policy start date and the broker. Higher score = work sooner.
export function priority({ received, effectiveDate, brokerTier, evaluation }) {
  const reasons = [];
  let score = 40;
  const daysToEff = effectiveDate ? Math.round((Date.parse(effectiveDate) - Date.now()) / DAY) : null;
  if (daysToEff != null) {
    if (daysToEff <= 21) { score += 25; reasons.push(`Starts in ${daysToEff} days`); }
    else if (daysToEff <= 45) { score += 12; reasons.push(`Starts in ${daysToEff} days`); }
    else reasons.push(`Starts in ${daysToEff} days`);
  }
  const hoursWaiting = Math.round((Date.now() - Date.parse(received)) / 3600000);
  score += Math.min(15, Math.floor(hoursWaiting / 8));
  if (hoursWaiting >= 24) reasons.push(`Waiting ${Math.round(hoursWaiting / 24)}d`);
  if (brokerTier === "preferred") { score += 10; reasons.push("Preferred broker"); }
  if (evaluation) {
    if (evaluation.appetite === "in" && evaluation.complete) { score += 15; reasons.push("In appetite and complete"); }
    if (evaluation.appetite === "out") { score -= 10; reasons.push("Out of appetite: quick decline"); }
  }
  return { score: Math.max(0, Math.min(100, score)), reasons };
}
