import { PrismaClient } from "@prisma/client";

// ponytail: module-scoped singleton. Next.js dev HMR re-evaluates modules and
// leaks connections, so stash it on globalThis; real pooling belongs to the
// Postgres driver (pgbouncer) at prod scale.
const g = globalThis as unknown as { prisma?: PrismaClient };

export const prisma = g.prisma ?? new PrismaClient();
if (process.env.NODE_ENV !== "production") g.prisma = prisma;
