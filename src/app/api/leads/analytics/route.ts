import { NextResponse } from 'next/server';
import type { DepartmentType } from '@prisma/client';
import { getAuthContext } from '@/lib/department-auth';
import { prisma } from '@/lib/prisma';

export async function GET() {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let rows;
  try {
    rows = await prisma.leads.findMany({
      where: !ctx.isAdmin ? { assigned_department: ctx.department as DepartmentType } : undefined,
      select: {
        id: true, status: true, value: true, estimated_budget: true, lead_score: true,
        conversion_probability: true, assigned_department: true, assigned_employee_id: true,
        assigned_marketing_id: true, assigned_sales_id: true, marketing_pipeline_stage: true,
        sales_pipeline_stage: true, source: true, created_at: true, updated_at: true,
        next_action_at: true, is_high_conversion_probable: true,
      },
    });
  } catch {
    return NextResponse.json({ error: 'Unable to load pipeline analytics.' }, { status: 500 });
  }
  const total = rows.length;
  const weightedPipeline = rows.reduce((sum, r) => sum + Number(r.value || r.estimated_budget || 0) * (Number(r.conversion_probability || 0) / 100), 0);
  const openPipeline = rows.filter(r => !['Converted', 'Disqualified'].includes(String(r.status))).reduce((sum, r) => sum + Number(r.value || r.estimated_budget || 0), 0);
  const converted = rows.filter(r => r.status === 'Converted').length;
  const overdue = rows.filter(r => r.next_action_at && new Date(r.next_action_at).getTime() < Date.now() && !['Converted', 'Disqualified'].includes(String(r.status))).length;

  const byStatus = Object.entries(rows.reduce<Record<string, number>>((acc, r) => {
    const key = String(r.status || 'Unknown'); acc[key] = (acc[key] || 0) + 1; return acc;
  }, {})).map(([status, count]) => ({ status, count }));

  const bySource = Object.entries(rows.reduce<Record<string, number>>((acc, r) => {
    const key = String(r.source || 'Unknown'); acc[key] = (acc[key] || 0) + 1; return acc;
  }, {})).map(([source, count]) => ({ source, count }));

  return NextResponse.json({
    total,
    converted,
    conversionRate: total ? Number(((converted / total) * 100).toFixed(1)) : 0,
    openPipeline,
    weightedPipeline,
    overdue,
    highConversion: rows.filter(r => r.is_high_conversion_probable).length,
    byStatus,
    bySource,
  });
}
