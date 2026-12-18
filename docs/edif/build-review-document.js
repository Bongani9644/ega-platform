const fs = require('fs');
const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, ShadingType, AlignmentType,
  PageBreak, Footer, PageNumber, LevelFormat, BorderStyle } = require('docx');

const data = JSON.parse(fs.readFileSync('/home/claude/ega-platform/packages/db/seed/edif-1.0-draft-indicators.json', 'utf8'));
const NAVY = '142B45', GREEN = '176B52', GREY = 'F1F3F5', LIGHT = 'E2F2EC';
const DIMS = [
  ['strategy', 'Business Strategy', 'Business model, planning, objectives and growth strategy.'],
  ['finance', 'Financial Management', 'Cash flow, financial controls, budgeting and sustainability.'],
  ['market', 'Market Access', 'Customers, sales channels, procurement and market expansion.'],
  ['operations', 'Operational Capability', 'Processes, capacity, systems and service delivery.'],
  ['technology', 'Technology Maturity', 'Digital tools, infrastructure, cybersecurity and automation.'],
  ['people', 'Human Capital', 'Skills, leadership, staffing and organisational capacity.'],
  ['governance', 'Governance and Compliance', 'Registration, regulatory compliance, governance and risk management.'],
  ['resilience', 'Resilience and Growth', 'Adaptability, competitiveness, innovation and long-term sustainability.'],
];
const LEVELS = ['Foundational', 'Developing', 'Established', 'Advanced', 'Growth Ready'];
const INTERVENTIONS = {
  strategy_development: 'Business strategy development', financial_management: 'Financial management support', bookkeeping_systems: 'Accounting and bookkeeping systems',
  working_capital: 'Working capital support', sales_marketing: 'Sales and marketing development', supplier_readiness: 'Procurement and supplier readiness',
  technology_adoption: 'Technology adoption', software_cloud: 'Software and cloud solutions', cybersecurity: 'Cybersecurity', certification: 'Certification and compliance',
  operational_improvement: 'Operational improvement', hr_development: 'Human resource development', mentorship: 'Mentorship and executive coaching',
  export_readiness: 'Export readiness', market_partnerships: 'Market access and commercial partnerships',
};

const W = 9638; // A4 text width at 2 cm margins (DXA)
const border = { style: BorderStyle.SINGLE, size: 4, color: 'D5DCE3' };
const borders = { top: border, bottom: border, left: border, right: border };
const p = (text, opts = {}) => new Paragraph({ spacing: { after: 120 }, ...opts, children: [new TextRun({ text, ...(opts.run || {}) })] });
const runs = (parts, opts = {}) => new Paragraph({ spacing: { after: 120 }, ...opts, children: parts.map((x) => (typeof x === 'string' ? new TextRun(x) : new TextRun(x))) });
const bullet = (text) => new Paragraph({ numbering: { reference: 'bullets', level: 0 }, spacing: { after: 60 }, children: [new TextRun(text)] });
const cell = (children, width, fill, opts = {}) => new TableCell({
  borders, width: { size: width, type: WidthType.DXA }, margins: { top: 80, bottom: 80, left: 120, right: 120 },
  shading: fill ? { fill, type: ShadingType.CLEAR, color: 'auto' } : undefined, children: Array.isArray(children) ? children : [children], ...opts,
});
const cp = (text, run = {}, keepNext = false) => new Paragraph({ spacing: { after: 0 }, keepNext, keepLines: keepNext, children: [new TextRun({ text, size: 20, ...run })] });
const kp = (text, run = {}) => cp(text, run, true);

function kvTable(rows, first = 2600) {
  return new Table({
    width: { size: W, type: WidthType.DXA }, columnWidths: [first, W - first],
    rows: rows.map(([k, v]) => new TableRow({ children: [cell(cp(k, { bold: true }), first, GREY), cell(cp(v), W - first)] })),
  });
}

function indicatorTable(q) {
  const c1 = 1900, c2 = W - c1;
  const rows = [];
  if (q.help) rows.push(new TableRow({ cantSplit: true, children: [cell(kp('Guidance', { bold: true }), c1, GREY), cell(kp(q.help), c2)] }));
  q.options.forEach((o, i) => rows.push(new TableRow({ cantSplit: true, children: [
    cell(kp(`${i + 1}  ${LEVELS[i]}`, { bold: true }), c1, i >= 3 ? LIGHT : GREY), cell(kp(o), c2),
  ] })));
  rows.push(new TableRow({ cantSplit: true, children: [cell(kp('Evidence', { bold: true }), c1, GREY), cell(kp(`${q.evidence}${q.evidenceFrom ? `. Needed for answers at level ${q.evidenceFrom} and above.` : ''}`), c2)] }));
  rows.push(new TableRow({ cantSplit: true, children: [cell(kp('If below 3', { bold: true }), c1, GREY), cell(kp(`Suggested intervention: ${INTERVENTIONS[q.intervention] ?? q.intervention}`), c2)] }));
  rows.push(new TableRow({ cantSplit: true, children: [cell(cp('Reviewer notes', { bold: true }), c1, GREY), cell(cp(' '), c2)] }));
  return new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: [c1, c2], rows });
}

const PAGES = fs.existsSync('pages.json') ? JSON.parse(fs.readFileSync('pages.json', 'utf8')) : {};
const H1 = ['1. Purpose and status', '2. How the indicators work', '3. Design principles', '4. Questions for reviewers',
  ...DIMS.map(([, n], i) => `${5 + i}. ${n}`), '13. Next steps'];
function tocEntries() {
  return H1.map((h) => new Paragraph({ spacing: { after: 100 }, tabStops: [{ type: 'right', position: W, leader: 'dot' }],
    children: [new TextRun({ text: h }), new TextRun({ text: `\t${PAGES[h] ?? ''}` })] }));
}
const content = [];
// ---------------------------------------------------------------- page 1: title and document control
content.push(
  new Paragraph({ spacing: { before: 600, after: 120 }, children: [new TextRun({ text: 'EGA Enterprise Development Impact Framework', size: 28, color: GREEN, bold: true })] }),
  new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun('EGA-EDIF Version 1.0: Draft Indicators and Scoring Guidance')] }),
  p('For expert review. Not validated; not for use with businesses until reviewed, piloted and signed off.', { run: { italics: true, color: '4A5868' }, spacing: { after: 480 } }),
  new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: 'Document control', bold: true, size: 26, color: NAVY })] }),
  kvTable([
    ['Document', 'EGA-EDIF Version 1.0: Draft Indicators and Scoring Guidance'],
    ['Document version', '0.1 (draft)'],
    ['Date', '18 December 2026'],
    ['Prepared for', 'Enterprise Growth Alliance'],
    ['Based on', 'EGA-EDIF Methodology Concept, Version 1.0'],
    ['Status', 'Draft for the framework design and expert review stages of the EDIF roadmap (sections 11.1 and 11.2)'],
    ['Intended readers', 'EGA methodology team and expert reviewers: enterprise development practitioners, researchers, SMME representatives, finance professionals and corporate ESD specialists'],
    ['Classification', 'Internal: for review'],
  ]),
  new Paragraph({ spacing: { before: 240, after: 120 }, children: [new TextRun({ text: 'Version history', bold: true, size: 22, color: NAVY })] }),
  new Table({
    width: { size: W, type: WidthType.DXA }, columnWidths: [1400, 1900, 6338],
    rows: [
      new TableRow({ tableHeader: true, children: [cell(cp('Version', { bold: true }), 1400, GREY), cell(cp('Date', { bold: true }), 1900, GREY), cell(cp('Change', { bold: true }), 6338, GREY)] }),
      new TableRow({ children: [cell(cp('0.1'), 1400), cell(cp('18 December 2026'), 1900), cell(cp('First draft: 40 indicators across the eight dimensions, with guidance for each maturity level, evidence and suggested interventions.'), 6338)] }),
    ],
  }),
  new Paragraph({ children: [new PageBreak()] }),
  // ---------------------------------------------------------------- page 2: contents
  new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: 'Contents', bold: true, size: 32, color: NAVY })] }),
  ...tocEntries(),
  new Paragraph({ children: [new PageBreak()] }),
);

// ---------------------------------------------------------------- main content
content.push(
  new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun('1. Purpose and status')] }),
  p('The EGA-EDIF methodology concept defines eight assessment dimensions, five maturity levels and an equally weighted scoring model. It states that each dimension needs defined indicators, assessment questions, scoring guidance and evidence requirements, and that these must be completed and validated before formal deployment.'),
  p('This document proposes that missing layer: five indicators for each dimension, 40 in total. Each indicator has a question in plain language, a description of what each of the five answers means, the evidence that supports higher answers, and the intervention from EGA\'s library that it points to when a business scores below 3.'),
  p('It is a starting point for the framework design and expert review stages of the EDIF roadmap. Reviewers are asked to change, remove or add indicators freely. The draft is loaded into EGA Connect as an unpublished draft of version 1.0, where the methodology team can edit it directly. Businesses cannot see or use it until the version is signed off by a second EGA reviewer and published.'),

  new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun('2. How the indicators work')] }),
  new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun('2.1 Answers and maturity levels')] }),
  p('Each question has five answers. The answer chosen is the indicator\'s level, from 1 to 5, matching the framework\'s maturity levels:'),
  kvTable(LEVELS.map((l, i) => [`${i + 1}  ${l}`, [
    'Significant gaps and limited formal processes; basic structures and practices need to be established.',
    'Some processes and capabilities exist, but implementation is inconsistent.',
    'Functional systems and processes; the business operates with reasonable consistency.',
    'Strong management practices, operational capability and readiness for expansion.',
    'Mature capabilities, sustainable operating practices and readiness for significant growth.',
  ][i]]), 2200),
  new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 240, after: 120 }, children: [new TextRun('2.2 Scoring')] }),
  bullet('A dimension\'s score is the average of its indicator levels (for example 3, 2, 3, 2, 3 gives 2.60).'),
  bullet('The overall score is the equally weighted average of the eight dimension scores, as the methodology sets for this stage.'),
  bullet('The maturity band is the level of the whole part of the score: 2.75 is Developing.'),
  bullet('A dimension below 3.0 is treated as a development gap and appears in the development plan, starting with the lowest.'),
  bullet('Independent assessors may adjust a calculated dimension score only with a written reason, which the business sees.'),
  new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 240, after: 120 }, children: [new TextRun('2.3 Evidence and confidence')] }),
  p('Following section 9 of the methodology, each answer is classed as self-reported, documented, independently verified or estimated. Each indicator names the evidence that supports it and the level from which evidence is needed. A dimension\'s confidence rating is:'),
  bullet('High: at least two thirds of its answers independently verified.'),
  bullet('Medium: at least half of its answers documented or verified.'),
  bullet('Low: otherwise, or whenever an answer at or above the evidence level has no evidence.'),
  p('Businesses cannot rate their own evidence as verified; only assessors can.'),

  new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun('3. Design principles')] }),
  ...data.principles.map(bullet),

  new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun('4. Questions for reviewers')] }),
  p('For each indicator, please consider:'),
  bullet('Relevance: does it measure something that matters for this dimension and for the business\'s development?'),
  bullet('Clarity: would a business owner understand the question and answers without help?'),
  bullet('Distinct levels: can two assessors reliably tell neighbouring answers apart?'),
  bullet('Evidence: is the evidence realistic for a small business to provide, and is the threshold level right?'),
  bullet('Fairness: does it work across sectors, sizes, formal and informal starting points, and countries?'),
  bullet('Intervention: is the suggested intervention the most useful response to a low answer?'),
  p('Across each dimension, please also consider whether five indicators are enough, whether any important aspect is missing, and whether any indicator duplicates another.'),
);

DIMS.forEach(([key, name, focus], i) => {
  content.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(`${5 + i}. ${name}`)] }));
  content.push(p(`Assessment focus: ${focus}`, { run: { italics: true }, keepNext: true }));
  data.dimensions[key].forEach((q) => {
    content.push(new Paragraph({ heading: HeadingLevel.HEADING_2, keepNext: true, children: [new TextRun(`${q.code}  ${q.question}`)] }));
    content.push(indicatorTable(q));
    content.push(new Paragraph({ spacing: { after: 160 }, children: [] }));
  });
});

content.push(
  new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun('13. Next steps')] }),
  bullet('Expert review: reviewers record comments in this document or directly in the EGA Connect framework editor, where the draft is loaded.'),
  bullet('Revision: the methodology team updates the draft; the editor keeps the questions, answer descriptions, evidence and interventions together.'),
  bullet('Pilot: assess a diverse group of SMMEs across sectors, sizes and maturity levels, ideally with two assessors scoring the same businesses to test consistency.'),
  bullet('Validation: review scoring reliability, usability and whether development plans are useful; adjust weighting only if evidence supports it.'),
  bullet('Sign-off and publication: one EGA reviewer submits the version; a different reviewer signs it off. Published versions are locked, and every assessment keeps the version it was scored under.'),
  bullet('Continuous improvement: later versions are copied from the published one, changed, reviewed and published in the same way, with the changes recorded.'),
);

const doc = new Document({
  creator: 'Enterprise Growth Alliance',
  title: 'EGA-EDIF Version 1.0: Draft Indicators and Scoring Guidance',
  styles: {
    default: { document: { run: { font: 'Arial', size: 22, color: '142B45' } } },
    paragraphStyles: [
      { id: 'Title', name: 'Title', basedOn: 'Normal', run: { font: 'Arial', size: 48, bold: true, color: NAVY }, paragraph: { spacing: { before: 0, after: 200 }, keepNext: true } },
      { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: 'Arial', size: 32, bold: true, color: NAVY }, paragraph: { spacing: { before: 360, after: 160 }, keepNext: true, outlineLevel: 0 } },
      { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: 'Arial', size: 23, bold: true, color: GREEN }, paragraph: { spacing: { before: 200, after: 100 }, keepNext: true, outlineLevel: 1 } },
    ],
  },
  numbering: { config: [{ reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 270 } } } }] }] },
  sections: [{
    properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [
      new TextRun({ text: 'EGA-EDIF 1.0 draft indicators · for expert review · page ', size: 16, color: '4A5868' }),
      new TextRun({ children: [PageNumber.CURRENT], size: 16, color: '4A5868' }),
    ] })] }) },
    children: content,
  }],
});
Packer.toBuffer(doc).then((b) => fs.writeFileSync('EGA-EDIF 1.0 Draft Indicators for Expert Review.docx', b));
