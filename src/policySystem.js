// Stand-in for Tarnfield's policy administration system. The client told us it has an API
// that can create and read records, but not its field list, so this mirrors the fields an
// assistant keys in today (see README, assumptions). Exposed over HTTP at /stub/policy-system.
import { putPolicyRecord, getPolicyRecord, listPolicyRecords } from "./store.js";
import { locationTiv } from "./rules/appetite.js";

export function toPolicyPayload(sub) {
  const x = sub.extraction;
  return {
    source_submission_ref: sub.ref,
    insured: {
      name: x.insured.name,
      mailing_address: x.insured.mailing_address,
      naics: x.insured.naics,
      operations: x.insured.description_of_operations,
      years_in_business: x.insured.years_in_business,
      annual_revenue: x.insured.annual_revenue,
      employees: x.insured.employees,
    },
    producer: { contact: x.broker.name, agency: x.broker.agency, email: x.broker.email },
    term: { effective: x.coverage.effective_date, expiration: x.coverage.expiration_date },
    lines: x.coverage.lines,
    general_liability: { each_occurrence: x.coverage.gl_each_occurrence, aggregate: x.coverage.gl_aggregate },
    property: {
      deductible: x.coverage.property_deductible,
      valuation: x.coverage.valuation,
      locations: x.locations.map((l) => ({
        number: l.location_number,
        address: [l.address, l.city, l.state, l.zip].filter(Boolean).join(", "),
        occupancy: l.occupancy,
        construction: l.construction,
        year_built: l.year_built,
        stories: l.stories,
        square_feet: l.square_feet,
        sprinklered: l.sprinklered,
        protection_class: l.protection_class,
        building: l.building_value,
        contents: l.contents_value,
        business_income: l.bi_value,
        tiv: locationTiv(l),
      })),
    },
    prior_losses: x.loss_history.claims,
    class_code: x.classification.class_id,
  };
}

export function createRecord(sub, user) {
  const existing = sub.policy_record_id && getPolicyRecord(sub.policy_record_id);
  const id = existing?.id ?? `PS-${sub.ref.split("-").at(-1)}`;
  const rec = {
    id,
    status: "submission",
    created_at: existing?.created_at ?? new Date().toISOString(),
    updated_at: new Date().toISOString(),
    created_by: existing?.created_by ?? `${user.name} via Submission Desk`,
    payload: toPolicyPayload(sub),
    decision: existing?.decision ?? null,
  };
  return putPolicyRecord(rec);
}

export function recordDecision(recordId, decision) {
  const rec = getPolicyRecord(recordId);
  if (!rec) return null;
  rec.decision = decision;
  rec.status = decision.outcome === "quote" ? "quote_in_progress" : decision.outcome === "decline" ? "declined" : "referred";
  rec.updated_at = new Date().toISOString();
  return putPolicyRecord(rec);
}

export { getPolicyRecord, listPolicyRecords };
