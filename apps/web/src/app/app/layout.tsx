// Every signed-in page depends on the user's session, so none is pre-rendered.
export const dynamic = 'force-dynamic';

export default function SignedInLayout({ children }: { children: React.ReactNode }) {
  return children;
}
