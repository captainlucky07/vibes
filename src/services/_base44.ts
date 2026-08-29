/**
 * Base44-specific plumbing shared by the per-domain `base44.ts` implementations.
 * This and `@/api/base44Client` are the only places the SDK surface is touched.
 *
 * The SDK types entity rows loosely (`Pick<any, …>`), so the helpers here re-cast
 * to the domain types declared in each domain's `types.ts`. Those domain types
 * are the contract components see; when a domain moves to Supabase its
 * `supabase.ts` produces the same shape from real rows.
 */
import { base44 } from '@/api/base44Client';
import type { ListParams } from './_shared';

interface RawEntity {
  list: (sort?: string, limit?: number) => Promise<unknown[]>;
  filter: (where: Record<string, unknown>, sort?: string, limit?: number) => Promise<unknown[]>;
  get: (id: string) => Promise<unknown>;
  create: (data: unknown) => Promise<unknown>;
  update: (id: string, data: unknown) => Promise<unknown>;
  deleteMany?: (where: Record<string, unknown>) => Promise<unknown>;
}

type EntityName = keyof typeof base44.entities;

/**
 * A typed façade over one Base44 entity. `list` accepts provider-neutral
 * {@link ListParams} (`where` → `.filter`, else `.list`); `sort` is still a
 * Base44 order token, passed through until this domain's Supabase cutover.
 */
export function table<Row>(name: EntityName) {
  const e = base44.entities[name] as unknown as RawEntity;
  return {
    async list(params: ListParams = {}): Promise<Row[]> {
      const { where, sort, limit } = params;
      const rows = where ? e.filter(where, sort, limit) : e.list(sort, limit);
      return (await rows) as Row[];
    },
    async get(id: string): Promise<Row> {
      return (await e.get(id)) as Row;
    },
    async create(data: Partial<Row>): Promise<Row> {
      return (await e.create(data)) as Row;
    },
    async update(id: string, data: Partial<Row>): Promise<Row> {
      return (await e.update(id, data)) as Row;
    },
    async deleteMany(where: Record<string, unknown>): Promise<unknown> {
      if (!e.deleteMany) throw new Error(`base44.entities.${String(name)} has no deleteMany`);
      return e.deleteMany(where);
    },
  };
}

/**
 * Invoke a Base44 backend function and unwrap it: return `data` on success,
 * `throw new Error(data.error)` when the function returned an error body — the
 * contract the pre-seam call sites hand-rolled (see the old `api/profile.js`).
 */
export async function invokeFn<T = unknown>(
  name: string,
  payload?: Record<string, unknown>,
): Promise<T> {
  const res = (await base44.functions.invoke(name, payload)) as { data?: T & { error?: string } };
  if (res?.data?.error) throw new Error(res.data.error);
  return res?.data as T;
}

export { base44 };
