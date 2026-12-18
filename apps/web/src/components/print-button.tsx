'use client';

export function PrintButton({ children = 'PDF' }: { children?: React.ReactNode }) {
  return (
    <button type="button" className="btn btn-secondary" onClick={() => window.print()}>
      {children}
    </button>
  );
}
