import type { ReactNode } from 'react';

/**
 * Renders the simple formatting editors use (## headings, - lists, 1. lists, **bold**, *italic*,
 * [links](https://…), blank lines between paragraphs) as React elements. No HTML is ever passed
 * through, so content cannot inject markup or scripts.
 */
export function RichText({ text }: { text: string }) {
  const blocks = text.replace(/\r\n/g, '\n').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return (
    <div className="prose">
      {blocks.map((b, i) => {
        const lines = b.split('\n');
        const h = /^(#{2,3})\s+(.*)$/.exec(lines[0]);
        if (h && lines.length === 1) return h[1].length === 2 ? <h2 key={i}>{inline(h[2])}</h2> : <h3 key={i}>{inline(h[2])}</h3>;
        if (lines.every((l) => /^[-*]\s+/.test(l))) return <ul key={i}>{lines.map((l, j) => <li key={j}>{inline(l.replace(/^[-*]\s+/, ''))}</li>)}</ul>;
        if (lines.every((l) => /^\d+[.)]\s+/.test(l))) return <ol key={i}>{lines.map((l, j) => <li key={j}>{inline(l.replace(/^\d+[.)]\s+/, ''))}</li>)}</ol>;
        if (lines.every((l) => /^>\s?/.test(l))) return <blockquote key={i}>{inline(lines.map((l) => l.replace(/^>\s?/, '')).join(' '))}</blockquote>;
        return <p key={i}>{lines.map((l, j) => <span key={j}>{j ? <br /> : null}{inline(l)}</span>)}</p>;
      })}
    </div>
  );
}

function inline(s: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\[([^\]]{1,200})\]\((https:\/\/[^\s)]{1,500})\)|\*\*([^*]{1,500})\*\*|\*([^*]{1,500})\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    if (m[1]) out.push(<a key={k++} href={m[2]} rel="noopener noreferrer nofollow" target="_blank">{m[1]}</a>);
    else if (m[3]) out.push(<strong key={k++}>{m[3]}</strong>);
    else if (m[4]) out.push(<em key={k++}>{m[4]}</em>);
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}
