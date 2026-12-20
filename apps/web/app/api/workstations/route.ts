import { NextRequest } from 'next/server';
import { handler, json, validateBody, assertOrigin } from '@lib/api';
import { registerWorkstationSchema } from '@cyberdeck/validation';
import { requireTenant, requirePermission } from '@lib/auth';
import { registerWorkstation, listWorkstations } from '@services/workstation-service';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const listQuery = z.object({
  status: z.string().optional(),
  os: z.string().optional(),
  search: z.string().optional(),
  active_session: z.string().optional(),
});

export const GET = handler(async (req: NextRequest) => {
  const ctx = await requireTenant(req, { permission: 'view_workstations' });
  const q = Object.fromEntries(new URL(req.url).searchParams.entries());
  const rows = await listWorkstations(ctx, {
    status: q.status,
    os: q.os,
    search: q.search,
    active_session: q.active_session === 'true',
  });
  return json({ items: rows });
});

export const POST = handler(async (req: NextRequest) => {
  assertOrigin(req);
  const ctx = await requireTenant(req);
  if (ctx.role !== 'owner') return json({ error: 'owner_only' }, 403);
  const input = validateBody(registerWorkstationSchema, await req.json());
  const row = await registerWorkstation(ctx, input);
  return json(row, 201);
});
