import { Prisma } from '@prisma/client';

/** Keep API numeric fields compatible with the former Supabase JSON responses. */
export function prismaJson<T>(value: T): T {
  if (value instanceof Prisma.Decimal) {
    return value.toNumber() as T;
  }

  if (value instanceof Date || value === null || typeof value !== 'object') {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => prismaJson(item)) as T;
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, prismaJson(child)]),
  ) as T;
}
