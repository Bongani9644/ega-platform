import type { Queryable } from '../database/database';

export interface Criteria {
  region_codes: string[];
  industry_codes: string[];
  min_years_trading: number | null;
  min_employees: number | null;
  max_employees: number | null;
}

export interface ApplicantFacts {
  regionCode: string | null;
  industryCode: string | null;
  industryParent: string | null;
  yearEstablished: number | null;
  employees: number | null;
}

export type CheckResult = 'met' | 'not_met' | 'unknown';
export interface EligibilityCheck {
  key: 'region' | 'industry' | 'trading' | 'size';
  label: string;
  result: CheckResult;
}

/** The applicant facts that eligibility checks use, read from the organisation and its Passport. */
export async function applicantFacts(tx: Queryable, orgId: string): Promise<ApplicantFacts> {
  const { rows } = await tx.query<{ region_code: string | null; industry_code: string | null; parent_code: string | null; year: unknown; employees: unknown }>(
    `select o.region_code, o.industry_code, i.parent_code,
            (select value from passport.field_value where org_id = o.id and field_key = 'company.year_established') as year,
            (select value from passport.field_value where org_id = o.id and field_key = 'company.employees_full_time') as employees
       from org.organisation o left join config.industry i on i.code = o.industry_code where o.id = $1`,
    [orgId],
  );
  const r = rows[0];
  const num = (v: unknown) => (typeof v === 'number' ? v : null);
  return { regionCode: r?.region_code ?? null, industryCode: r?.industry_code ?? null, industryParent: r?.parent_code ?? null, yearEstablished: num(r?.year), employees: num(r?.employees) };
}

/**
 * Compares an opportunity's criteria with an applicant. This is guidance for both sides:
 * it never stops an SMME from applying and never decides an application on its own.
 */
export function checkEligibility(c: Criteria, f: ApplicantFacts, now = new Date()): { checks: EligibilityCheck[]; met: number; total: number } {
  const checks: EligibilityCheck[] = [];
  if (c.region_codes.length) {
    checks.push({ key: 'region', label: 'Location', result: !f.regionCode ? 'unknown' : c.region_codes.includes(f.regionCode) ? 'met' : 'not_met' });
  }
  if (c.industry_codes.length) {
    const ok = !!f.industryCode && (c.industry_codes.includes(f.industryCode) || (!!f.industryParent && c.industry_codes.includes(f.industryParent)));
    checks.push({ key: 'industry', label: 'Industry', result: !f.industryCode ? 'unknown' : ok ? 'met' : 'not_met' });
  }
  if (c.min_years_trading != null) {
    checks.push({
      key: 'trading',
      label: `At least ${c.min_years_trading} years trading`,
      result: f.yearEstablished == null ? 'unknown' : now.getFullYear() - f.yearEstablished >= c.min_years_trading ? 'met' : 'not_met',
    });
  }
  if (c.min_employees != null || c.max_employees != null) {
    const label = c.min_employees != null && c.max_employees != null ? `${c.min_employees} to ${c.max_employees} employees` : c.min_employees != null ? `At least ${c.min_employees} employees` : `Up to ${c.max_employees} employees`;
    const e = f.employees;
    checks.push({
      key: 'size',
      label,
      result: e == null ? 'unknown' : (c.min_employees == null || e >= c.min_employees) && (c.max_employees == null || e <= c.max_employees) ? 'met' : 'not_met',
    });
  }
  return { checks, met: checks.filter((x) => x.result === 'met').length, total: checks.length };
}
