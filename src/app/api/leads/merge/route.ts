import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { logLeadActivity, logPipelineChange } from '@/lib/lead-audit';
import { prisma } from '@/lib/prisma';
import { prismaJson } from '@/lib/prisma-json';

// Fields that are carried over from the duplicate when the primary is empty.
const MERGE_FILL_FIELDS = [
  'first_name',
  'last_name',
  'display_name',
  'phone',
  'mobile_number',
  'secondary_email',
  'whatsapp_number',
  'job_title',
  'company',
  'company_website',
  'industry',
  'country',
  'city',
  'address',
  'requirements',
  'requirement_description',
  'interested_service',
  'estimated_budget',
  'campaign_name',
  'source',
  'notes',
  'marketing_notes',
  'sales_notes',
];

// POST /api/leads/merge  { primaryId, duplicateId, notes? }
// Moves all child records from duplicate -> primary, fills gaps, marks duplicate as merged.
export async function POST(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!ctx.isAdmin && !isDepartmentHead(ctx)) {
    return NextResponse.json({ error: 'Only managers can merge leads.' }, { status: 403 });
  }

  let body: { primaryId?: string; duplicateId?: string; notes?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const { primaryId, duplicateId, notes } = body;
  if (!primaryId || !duplicateId || primaryId === duplicateId) {
    return NextResponse.json({ error: 'primaryId and duplicateId are required and must differ.' }, { status: 400 });
  }

  const [primary, dup] = await Promise.all([
    prisma.leads.findUnique({ where: { id: primaryId } }),
    prisma.leads.findUnique({ where: { id: duplicateId } }),
  ]);

  if (!primary || !dup) {
    return NextResponse.json({ error: 'One or both leads not found.' }, { status: 404 });
  }
  if (dup.merged_into_id) {
    return NextResponse.json({ error: 'Duplicate already merged.' }, { status: 400 });
  }
  if (!ctx.isAdmin) {
    if (primary.assigned_department !== ctx.department || dup.assigned_department !== ctx.department) {
      return NextResponse.json({ error: 'Both leads must belong to your department.' }, { status: 403 });
    }
  }

  // Fill gaps on primary from duplicate.
  const updates: Record<string, unknown> = {};
  for (const field of MERGE_FILL_FIELDS) {
    const p = (primary as Record<string, unknown>)[field];
    const d = (dup as Record<string, unknown>)[field];
    if ((p === null || p === undefined || p === '') && d !== null && d !== undefined && d !== '') {
      updates[field] = d;
    }
  }
  // Preserve the higher lead score.
  if ((dup.lead_score ?? 0) > (primary.lead_score ?? 0)) updates.lead_score = dup.lead_score;

  updates.last_activity_at = new Date();
  updates.updated_at = new Date();

  // Keep the re-point, gap fill, archive and merge history in one transaction
  // so a failed child update cannot leave a half-merged lead behind.
  let refreshed;
  try {
    refreshed = await prisma.$transaction(async (tx) => {
      await tx.lead_activities.updateMany({ where: { lead_id: duplicateId }, data: { lead_id: primaryId } });
      await tx.lead_pipeline_history.updateMany({ where: { lead_id: duplicateId }, data: { lead_id: primaryId } });
      await tx.crm_tasks.updateMany({ where: { lead_id: duplicateId }, data: { lead_id: primaryId } });
      await tx.department_tasks.updateMany({ where: { lead_id: duplicateId }, data: { lead_id: primaryId } });
      await tx.projects.updateMany({ where: { lead_id: duplicateId }, data: { lead_id: primaryId } });
      await tx.invoices.updateMany({ where: { lead_id: duplicateId }, data: { lead_id: primaryId } });

      const mergedPrimary = await tx.leads.update({ where: { id: primaryId }, data: updates as Prisma.leadsUpdateInput });
      await tx.leads.update({
        where: { id: duplicateId },
        data: { merged_into_id: primaryId, archived_at: new Date(), archived_reason: 'merged' },
      });
      await tx.lead_merges.create({
        data: {
          primary_lead_id: primaryId,
          duplicate_lead_id: duplicateId,
          merged_by: ctx.employeeId,
          snapshot: JSON.parse(JSON.stringify(prismaJson(dup))),
          merge_notes: notes ?? null,
        } as unknown as Prisma.lead_mergesCreateInput,
      });
      return mergedPrimary;
    });
  } catch (error) {
    console.error('Lead merge transaction failed', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to merge leads.' }, { status: 500 });
  }

  await logLeadActivity({
    lead_id: primaryId,
    employee_id: ctx.employeeId,
    department: ctx.department,
    activity_type: 'lead_merged',
    subject: 'Duplicate merged in',
    details: `Merged duplicate "${dup.name}" (${dup.email || dup.phone || dup.id}).`,
  });
  await logPipelineChange({
    lead_id: primaryId,
    changed_by: ctx.employeeId,
    from_status: primary.status,
    to_status: primary.status,
    note: `Merged duplicate ${duplicateId}`,
  });

  return NextResponse.json(prismaJson({ data: refreshed, merged_from: duplicateId }));
}
