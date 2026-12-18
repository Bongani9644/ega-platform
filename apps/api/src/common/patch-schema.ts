import { z } from 'zod';

/**
 * The schema for a partial update (PATCH): every field optional and without its default, so a field
 * that is not sent is left unchanged. (Zod's own .partial() keeps defaults, which would reset fields.)
 */
export function patchSchema<S extends z.ZodObject>(schema: S): ReturnType<S['partial']> {
  const shape: Record<string, z.ZodType> = {};
  for (const [k, v] of Object.entries(schema.shape)) {
    let t = v as z.ZodType;
    while (t instanceof z.ZodDefault) t = t.unwrap() as z.ZodType;
    shape[k] = t.optional();
  }
  return z.object(shape) as unknown as ReturnType<S['partial']>;
}
