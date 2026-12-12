import { NextResponse } from 'next/server';
import { getAuthContext } from '@/lib/department-auth';
import { prisma } from '@/lib/prisma';

export async function GET() {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const data = await prisma.departments.findMany({
    where: { is_active: true },
    select: {
      id: true,
      code: true,
      name: true,
      description: true,
      is_active: true,
      department_modules: {
        select: { id: true, module_key: true, module_name: true, description: true, is_enabled: true },
      },
    },
    orderBy: { name: 'asc' },
  });
  return NextResponse.json({ data });
}
