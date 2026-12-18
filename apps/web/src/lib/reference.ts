import 'server-only';
import { config } from './config';

/** Public reference data (countries, regions, industries). Cached for an hour. */
async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${config.apiUrl}${path}`, { next: { revalidate: 3600 } });
  if (!res.ok) throw new Error(`reference data ${path}: ${res.status}`);
  return res.json() as Promise<T>;
}

export const countries = () => get<{ code: string; name: string; isActive: boolean; regionsLabel: string; registrationNumberExample: string | null }[]>('/v1/config/countries');
export const regions = (country: string) => get<{ code: string; name: string }[]>(`/v1/config/countries/${country}/regions`);
export const industries = () => get<{ code: string; name: string; parentCode: string | null }[]>('/v1/config/industries');

export async function industryOptions() {
  const list = await industries();
  const top = list.filter((i) => !i.parentCode);
  return top.flatMap((t) => [{ code: t.code, name: t.name }, ...list.filter((i) => i.parentCode === t.code).map((c) => ({ code: c.code, name: `${t.name}: ${c.name}` }))]);
}

export const documentCategories = () =>
  get<{ key: string; name: string; defaultTier: string; required: boolean; hasExpiry: boolean; countryCode: string | null }[]>('/v1/config/document-categories');
