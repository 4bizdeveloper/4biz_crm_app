// src/lib/lead-audit.ts
import { prisma } from '@/lib/prisma';
import type { Department } from '@/lib/department-auth';

export type LeadAuditEvent = {
  lead_id: string;
  employee_id?: string | null;
  department?: Department | null;
  activity_type: string;
  subject?: string | null;
  details?: string | null;
};

export async function logLeadActivity(event: LeadAuditEvent): Promise<void> {
  try {
    await prisma.lead_activities.create({ data: {
      lead_id: event.lead_id,
      employee_id: event.employee_id ?? null,
      department: event.department ?? null,
      activity_type: event.activity_type,
      subject: event.subject ?? null,
      details: event.details ?? null,
    } });
  } catch (err) {
    console.error('Failed to log lead activity', err);
  }
}

export async function logPipelineChange(params: {
  lead_id: string;
  changed_by?: string | null;
  from_status?: string | null;
  to_status?: string | null;
  from_department?: string | null;
  to_department?: string | null;
  from_assigned_employee?: string | null;
  to_assigned_employee?: string | null;
  note?: string | null;
}): Promise<void> {
  try {
    await prisma.lead_pipeline_history.create({ data: {
      lead_id: params.lead_id,
      changed_by: params.changed_by ?? null,
      from_status: params.from_status ?? null,
      to_status: params.to_status ?? null,
      from_department: params.from_department ?? null,
      to_department: params.to_department ?? null,
      from_assigned_employee: params.from_assigned_employee ?? null,
      to_assigned_employee: params.to_assigned_employee ?? null,
      note: params.note ?? null,
    } });
  } catch (err) {
    console.error('Failed to log pipeline change', err);
  }
}

export async function getLeadActivity(leadId: string) {
  const rows = await prisma.lead_activities.findMany({
    where: { lead_id: leadId },
    select: {
      id: true,
      activity_type: true,
      subject: true,
      details: true,
      department: true,
      activity_at: true,
      employees: { select: { id: true, first_name: true, last_name: true, email: true } },
    },
    orderBy: { activity_at: 'desc' },
    take: 200,
  });
  return rows.map(({ employees, ...row }) => ({ ...row, employee: employees }));
}
