import { closingLabel, formatDate, KIND_LABEL } from '@/lib/format';
import type { Match, Opportunity } from '@/lib/types';

const MARK = { met: '✓', not_met: '✗', unknown: '?' } as const;
const MARK_LABEL = { met: 'Meets', not_met: 'Does not meet', unknown: 'Not enough information for' } as const;

/** How an SMME matches an opportunity's criteria. Guidance only: it never stops anyone applying. */
export function MatchList({ match, compact = false }: { match: Match; compact?: boolean }) {
  if (!match.total) return <p className="muted small">This opportunity has no fixed criteria.</p>;
  return (
    <div className="stack" style={{ gap: 6 }}>
      <p className="small strong">
        Meets {match.met} of {match.total} criteria
        {!compact ? <span className="muted" style={{ fontWeight: 400 }}> · a guide only: you can still apply</span> : null}
      </p>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexWrap: 'wrap', gap: compact ? 6 : 8 }}>
        {match.checks.map((c) => (
          <li key={c.key} className={c.result === 'met' ? 'badge badge-green' : c.result === 'not_met' ? 'badge badge-red' : 'badge'}>
            <span aria-hidden="true">{MARK[c.result]}</span>
            <span className="sr-only">{MARK_LABEL[c.result]}</span> {c.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SourceBadge({ o }: { o: Pick<Opportunity, 'provider'> }) {
  return o.provider.verified ? <span className="badge badge-green">Verified provider</span> : <span className="badge">Provider not verified</span>;
}

export function KeyFacts({ o }: { o: Opportunity }) {
  const rows: [string, string][] = [
    ['Type', KIND_LABEL[o.kind]],
    ['Closes', `${formatDate(o.closesAt)}, 17:00 SAST`],
  ];
  if (o.duration) rows.push(['Duration', o.duration]);
  if (o.places) rows.push(['Places', String(o.places)]);
  if (o.costToApplicant) rows.push(['Cost to you', o.costToApplicant]);
  if (o.fundingNote) rows.push(['Funding', o.fundingNote]);
  return (
    <dl className="stack small" style={{ margin: 0, gap: 10 }}>
      <div className="between" style={{ alignItems: 'baseline' }}>
        <dt className="strong" style={{ fontSize: 17 }}>{closingLabel(o.closesAt)}</dt>
      </div>
      {rows.map(([k, v]) => (
        <div key={k} className="between" style={{ alignItems: 'baseline', borderTop: '1px solid var(--grey-200)', paddingTop: 8 }}>
          <dt className="muted">{k}</dt>
          <dd style={{ margin: 0, textAlign: 'right' }}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export const LISTING_DISCLAIMER = 'Being listed is not an endorsement by EGA. Applying does not guarantee funding, a contract or a place on a programme.';

/** Criteria in words, for the detail page. */
export function CriteriaList({ o, regions, industries }: { o: Opportunity; regions: Map<string, string>; industries: Map<string, string> }) {
  const c = o.criteria;
  const rows: [string, string][] = [];
  if (c.industryCodes.length) rows.push(['Industry', c.industryCodes.map((x) => industries.get(x) ?? x).join(', ')]);
  if (c.regionCodes.length) rows.push(['Location', c.regionCodes.map((x) => regions.get(x) ?? x).join(', ')]);
  if (c.minYearsTrading != null) rows.push(['Trading history', `At least ${c.minYearsTrading} years`]);
  if (c.minEmployees != null || c.maxEmployees != null) {
    rows.push(['Size', c.minEmployees != null && c.maxEmployees != null ? `${c.minEmployees} to ${c.maxEmployees} employees` : c.minEmployees != null ? `At least ${c.minEmployees} employees` : `Up to ${c.maxEmployees} employees`]);
  }
  if (!rows.length && !c.other) return <p className="muted">Open to all registered SMMEs.</p>;
  return (
    <div className="stack" style={{ gap: 10 }}>
      {rows.length ? (
        <dl className="stack small" style={{ margin: 0, gap: 8 }}>
          {rows.map(([k, v]) => (
            <div key={k} style={{ display: 'grid', gridTemplateColumns: '160px 1fr', gap: 12 }}>
              <dt className="muted">{k}</dt>
              <dd style={{ margin: 0 }}>{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {c.other ? <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{c.other}</p> : null}
    </div>
  );
}
