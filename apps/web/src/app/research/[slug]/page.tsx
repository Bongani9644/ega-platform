import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { ContentArticle } from '@/components/content-page';
import { PublicFooter, PublicHeader } from '@/components/ui';
import { publicGet } from '@/lib/public-api';
import { readSession } from '@/lib/session';
import type { ContentPage, ContentReference } from '@/lib/types';

export const dynamic = 'force-dynamic';

async function load(slug: string) {
  if (!/^[a-z0-9-]{1,120}$/.test(slug)) return null;
  const c = await publicGet<ContentPage>(`/v1/public/content/${slug}`);
  return c && c.area === 'research' ? c : null;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const c = await load((await params).slug);
  if (!c) return { title: 'Not found' };
  const description = c.seoDescription || c.summary.slice(0, 160);
  return { title: c.title, description, openGraph: { title: c.title, description, type: 'article', publishedTime: c.publishedAt } };
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [c, ref, session] = await Promise.all([load(slug), publicGet<ContentReference>('/v1/content-reference'), readSession(await cookies())]);
  if (!c) notFound();
  const topicName = (k: string) => ref?.topics.find((t) => t.key === k)?.name ?? k;
  return (
    <>
      <PublicHeader signedIn={!!session} />
      <main id="content" className="container" style={{ padding: '40px 32px 64px', maxWidth: 960 }}>
        <ContentArticle c={c} topicName={topicName} />
      </main>
      <PublicFooter />
    </>
  );
}
