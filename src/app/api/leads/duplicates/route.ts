import { NextResponse } from 'next/server';
import type { DepartmentType } from '@prisma/client';
import { getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { normalizeEmail, normalizePhone, normalizeCompany } from '@/lib/lead-validation';
import { prisma } from '@/lib/prisma';

// GET /api/leads/duplicates?email=&phone=&company=
// Returns candidate duplicates for the given identity triple.
export async function GET(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!ctx.isAdmin && !isDepartmentHead(ctx)) {
    return NextResponse.json({ error: 'Only managers can review duplicates.' }, { status: 403 });
  }

  const url = new URL(request.url);
  const email = normalizeEmail(url.searchParams.get('email'));
  const phone = normalizePhone(url.searchParams.get('phone'));
  const company = normalizeCompany(url.searchParams.get('company'));

  if (!email && !phone && !company) {
    return NextResponse.json({ error: 'Provide email, phone, or company.' }, { status: 400 });
  }

  const OR: Record<string, string>[] = [];
  if (email) OR.push({ normalized_email: email });
  if (phone) OR.push({ normalized_phone: phone });
  if (company) OR.push({ normalized_company: company });

  const data = await prisma.leads.findMany({
    where: {
      merged_into_id: null,
      OR,
      ...(!ctx.isAdmin ? { assigned_department: ctx.department as DepartmentType } : {}),
    },
    select: {
      id: true, name: true, email: true, phone: true, company: true, status: true,
      assigned_department: true, created_at: true, archived_at: true,
    },
    orderBy: { created_at: 'desc' },
    take: 25,
  });

  return NextResponse.json({
    query: { email, phone, company },
    data: data ?? [],
  });
}
