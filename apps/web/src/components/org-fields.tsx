/** Organisation detail fields, shared by registration and the organisation profile. */
export function OrgFields({
  regions,
  industries,
  regionsLabel,
  registrationExample,
  values = {},
  lockRegistration = false,
}: {
  regions: { code: string; name: string }[];
  industries: { code: string; name: string }[];
  regionsLabel: string;
  registrationExample: string | null;
  values?: Partial<Record<'legalName' | 'tradingName' | 'legalStructure' | 'registrationNumber' | 'regionCode' | 'industryCode' | 'website', string | null>>;
  lockRegistration?: boolean;
}) {
  return (
    <div className="form-grid">
      <div className="field">
        <label htmlFor="legalName">Registered name</label>
        <input id="legalName" name="legalName" className="input" required minLength={2} maxLength={200} defaultValue={values.legalName ?? ''} autoComplete="organization" />
      </div>
      <div className="field">
        <label htmlFor="tradingName">Trading name <span className="muted">(optional)</span></label>
        <input id="tradingName" name="tradingName" className="input" maxLength={200} defaultValue={values.tradingName ?? ''} />
      </div>
      <div className="field">
        <label htmlFor="registrationNumber">Registration number</label>
        <input
          id="registrationNumber"
          name="registrationNumber"
          className="input"
          maxLength={60}
          defaultValue={values.registrationNumber ?? ''}
          readOnly={lockRegistration}
          aria-describedby="regHint"
        />
        <span id="regHint" className="hint">
          {lockRegistration ? 'Verified by EGA. Contact EGA to change it.' : registrationExample ? `For example ${registrationExample}` : 'As registered with your company registry.'}
        </span>
      </div>
      <div className="field">
        <label htmlFor="legalStructure">Legal structure <span className="muted">(optional)</span></label>
        <select id="legalStructure" name="legalStructure" className="select" defaultValue={values.legalStructure ?? ''}>
          <option value="">Choose</option>
          {['Private company', 'Public company', 'Non-profit company', 'Close corporation', 'Sole proprietor', 'Partnership', 'Co-operative', 'Trust', 'Other'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="regionCode">{regionsLabel}</label>
        <select id="regionCode" name="regionCode" className="select" defaultValue={values.regionCode ?? ''} required>
          <option value="">Choose</option>
          {regions.map((r) => (
            <option key={r.code} value={r.code}>{r.name}</option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="industryCode">Industry</label>
        <select id="industryCode" name="industryCode" className="select" defaultValue={values.industryCode ?? ''} required>
          <option value="">Choose</option>
          {industries.map((i) => (
            <option key={i.code} value={i.code}>{i.name}</option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="website">Website <span className="muted">(optional)</span></label>
        <input id="website" name="website" type="url" className="input" placeholder="https://" defaultValue={values.website ?? ''} />
      </div>
    </div>
  );
}
