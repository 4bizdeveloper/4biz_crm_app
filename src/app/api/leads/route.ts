import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { prisma } from '@/lib/prisma';
import { prismaJson } from '@/lib/prisma-json';
import {
  validateLeadBasics,
  isLeadStatus,
  canTransitionStatus,
  filterAllowedFields,
  EMPLOYEE_UPDATABLE_FIELDS,
  MANAGER_UPDATABLE_FIELDS,
  normalizeEmail,
  normalizePhone,
  normalizeCompany,
} from '@/lib/lead-validation';
import { assertLeadAccess, canAccessLead } from '@/lib/lead-access';
import { logLeadActivity, logPipelineChange } from '@/lib/lead-audit';

// Default UAE/AED values applied consistently on create.
const UAE_DEFAULTS = {
  country: 'UAE',
  city: 'Dubai',
  time_zone: 'Asia/Dubai',
  currency: 'AED',
  preferred_contact_method: 'Email',
  preferred_language: 'English',
  branch: 'Main Branch',
  team: 'Sales Team',
  lead_temperature: 'Warm' as const,
  lead_score: 50,
};

function isMarketingAdmin(ctx: Awaited<ReturnType<typeof getAuthContext>>) {
  return ctx.department === 'Marketing' && ['Admin', 'DeptHead'].includes(ctx.userRole);
}

export async function GET(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const url = new URL(request.url);
  const includeArchived = url.searchParams.get('includeArchived') === 'true';

  const where: Record<string, unknown> = { merged_into_id: null };
  if (!includeArchived) where.archived_at = null;

  if (!ctx.isAdmin) {
    if (isMarketingAdmin(ctx)) {
      where.OR = [{ assigned_department: 'Marketing' }, { assigned_department: null }];
    } else if (isDepartmentHead(ctx)) {
      where.assigned_department = ctx.department;
    } else {
      where.OR = [
        { assigned_employee_id: ctx.employeeId },
        { assigned_marketing_id: ctx.employeeId },
        { assigned_sales_id: ctx.employeeId },
      ];
    }
  }

  const data = await prisma.leads.findMany({ where: where as Prisma.leadsWhereInput, orderBy: { created_at: 'desc' } });
  return NextResponse.json(prismaJson({ data }));
}

export async function POST(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!ctx.isAdmin && !isDepartmentHead(ctx)) {
    return NextResponse.json(
      { error: 'Only Super Admin or department leads can create leads.' },
      { status: 403 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  // Merge contact_info into email/phone when explicit fields are absent.
  const contactInfo = typeof body.contact_info === 'string' ? body.contact_info : '';
  const contactLines = contactInfo
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const inferredEmail =
    (typeof body.email === 'string' && body.email) ||
    contactLines.find((l) => l.includes('@')) ||
    '';
  const inferredPhone =
    (typeof body.phone === 'string' && body.phone) ||
    (typeof body.mobile_number === 'string' && body.mobile_number) ||
    contactLines.find((l) => /\d{6,}/.test(l)) ||
    '';

  const validation = validateLeadBasics({
    name: typeof body.name === 'string' ? body.name : '',
    email: inferredEmail,
    phone: inferredPhone,
    mobile_number: typeof body.mobile_number === 'string' ? body.mobile_number : '',
    company: typeof body.company === 'string' ? body.company : '',
  });

  if (!validation.ok) {
    return NextResponse.json({ error: validation.errors.join(' ') }, { status: 400 });
  }

  const { email, phone, company } = validation.normalized;

  // Duplicate detection across active leads.
  if (email || phone) {
    const OR: Record<string, unknown>[] = [];
    if (email) OR.push({ normalized_email: email });
    if (phone) OR.push({ normalized_phone: phone });
    if (company && email) OR.push({ AND: [{ normalized_email: email }, { normalized_company: company }] });
    const dupes = await prisma.leads.findMany({
      where: { merged_into_id: null, archived_at: null, OR },
      select: { id: true, name: true, email: true, phone: true, company: true, status: true },
      take: 5,
    });
    if (dupes && dupes.length > 0) {
      return NextResponse.json(
        {
          error: 'Potential duplicate lead detected. Use the duplicate review endpoint to merge.',
          duplicates: dupes,
        },
        { status: 409 }
      );
    }
  }

  // Compose a safe payload with defaults applied consistently.
  const payload: Record<string, unknown> = {
    ...UAE_DEFAULTS,
    ...body,
    email,
    phone,
    company: typeof body.company === 'string' ? body.company : null,
    normalized_email: email,
    normalized_phone: phone,
    normalized_company: company,
    status: isLeadStatus(body.status) ? body.status : 'New',
    last_activity_at: new Date(),
  };

  delete payload.id;
  delete payload.password;
  delete payload.archived_at;
  delete payload.archived_by;
  delete payload.merged_into_id;

  // Assigned department is required for delegation.
  if (!payload.assigned_department) payload.assigned_department = ctx.department ?? 'Sales';

  // Employees cannot self-assign or set privileged ownership.
  if (!ctx.isAdmin && !isDepartmentHead(ctx)) {
    delete payload.assigned_employee_id;
    delete payload.assigned_marketing_id;
    delete payload.assigned_sales_id;
    delete payload.assigned_dept_head_id;
  }

  try {
    for (const field of ['expected_purchase_date', 'follow_up_date', 'call_scheduled_at', 'next_action_at', 'last_contacted_at', 'qualified_at', 'converted_at']) {
      const value = payload[field];
      if (typeof value === 'string' && value) payload[field] = new Date(value);
    }
    const data = await prisma.leads.create({ data: payload as unknown as Prisma.leadsCreateInput });

    await logLeadActivity({
      lead_id: data.id,
      employee_id: ctx.employeeId,
      department: ctx.department,
      activity_type: 'lead_created',
      subject: 'Lead created',
      details: `Created ${data.name} (${data.email || data.phone || 'no contact'}).`,
    });

    return NextResponse.json(prismaJson({ data }), { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to create lead.' }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const id = String(body.id || '');
  if (!id) return NextResponse.json({ error: 'Lead id is required.' }, { status: 400 });

  const lead = await prisma.leads.findUnique({ where: { id } });
  if (!lead) return NextResponse.json({ error: 'Lead not found.' }, { status: 404 });

  // Archive / merge are handled as discrete actions only.
  const action = typeof body.action === 'string' ? body.action : undefined;

  if (action === 'archive') {
    if (!canAccessLead(ctx, lead, 'write')) {
      return NextResponse.json({ error: 'You cannot archive this lead.' }, { status: 403 });
    }
    let data;
    try {
      data = await prisma.leads.update({
        where: { id },
        data: {
          archived_at: new Date(),
          archived_by: ctx.employeeId,
          archived_reason: typeof body.reason === 'string' ? body.reason : null,
          last_activity_at: new Date(),
        },
      });
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to archive lead.' }, { status: 400 });
    }
    await logLeadActivity({
      lead_id: id,
      employee_id: ctx.employeeId,
      department: ctx.department,
      activity_type: 'lead_archived',
      subject: 'Lead archived',
      details: typeof body.reason === 'string' ? body.reason : null,
    });
    return NextResponse.json(prismaJson({ data }));
  }

  if (action === 'unarchive') {
    if (!ctx.isAdmin && !isDepartmentHead(ctx)) {
      return NextResponse.json({ error: 'Only managers can unarchive.' }, { status: 403 });
    }
    let data;
    try {
      data = await prisma.leads.update({
        where: { id },
        data: { archived_at: null, archived_by: null, archived_reason: null },
      });
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to unarchive lead.' }, { status: 400 });
    }
    await logLeadActivity({
      lead_id: id,
      employee_id: ctx.employeeId,
      department: ctx.department,
      activity_type: 'lead_unarchived',
      subject: 'Lead unarchived',
    });
    return NextResponse.json(prismaJson({ data }));
  }

  // Standard update path.
  const accessError = assertLeadAccess(ctx, lead, 'write');
  if (accessError) {
    return NextResponse.json({ error: accessError }, { status: 403 });
  }

  // Determine the field whitelist based on role.
  const isManager = ctx.isAdmin || isDepartmentHead(ctx);
  const allowed = isManager ? MANAGER_UPDATABLE_FIELDS : EMPLOYEE_UPDATABLE_FIELDS;
  const changes = filterAllowedFields(body, allowed);
  delete (changes as Record<string, unknown>).id;
  delete (changes as Record<string, unknown>).action;

  if (Object.keys(changes).length === 0) {
    return NextResponse.json({ error: 'No permitted fields to update.' }, { status: 400 });
  }

  // Status transition validation.
  if (typeof changes.status === 'string') {
    const next = changes.status;
    if (!isLeadStatus(next)) {
      return NextResponse.json({ error: 'Invalid lead status.' }, { status: 400 });
    }
    if (!canTransitionStatus(lead.status, next)) {
      return NextResponse.json(
        { error: `Cannot move status from "${lead.status}" to "${next}".` },
        { status: 400 }
      );
    }
  }

  // Re-normalise if identity fields are changing.
  if (typeof changes.email === 'string') {
    const normalized = normalizeEmail(changes.email);
    if (!normalized) {
      return NextResponse.json({ error: 'Invalid email.' }, { status: 400 });
    }
    (changes as Record<string, unknown>).normalized_email = normalized;
    (changes as Record<string, unknown>).email = normalized;
  }
  if (typeof changes.phone === 'string' || typeof changes.mobile_number === 'string') {
    const phoneVal =
      (changes.phone as string | undefined) ?? (changes.mobile_number as string | undefined) ?? null;
    (changes as Record<string, unknown>).normalized_phone = normalizePhone(phoneVal);
  }
  if (typeof changes.company === 'string') {
    (changes as Record<string, unknown>).normalized_company = normalizeCompany(changes.company);
  }

  (changes as Record<string, unknown>).updated_at = new Date();
  (changes as Record<string, unknown>).last_activity_at = new Date();
  for (const field of ['expected_purchase_date', 'follow_up_date', 'call_scheduled_at', 'next_action_at', 'last_contacted_at', 'qualified_at', 'converted_at']) {
    const value = (changes as Record<string, unknown>)[field];
    if (typeof value === 'string' && value) (changes as Record<string, unknown>)[field] = new Date(value);
  }

  let data;
  try {
    data = await prisma.leads.update({ where: { id }, data: changes as Prisma.leadsUpdateInput });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to update lead.' }, { status: 400 });
  }

  await logPipelineChange({
    lead_id: id,
    changed_by: ctx.employeeId,
    from_status: lead.status,
    to_status: data.status,
    from_department: lead.assigned_department,
    to_department: data.assigned_department,
    from_assigned_employee: lead.assigned_employee_id ?? lead.assigned_marketing_id ?? lead.assigned_sales_id,
    to_assigned_employee: data.assigned_employee_id ?? data.assigned_marketing_id ?? data.assigned_sales_id,
    note: typeof changes.notes === 'string' ? changes.notes : null,
  });

  await logLeadActivity({
    lead_id: id,
    employee_id: ctx.employeeId,
    department: ctx.department,
    activity_type: action === 'archive' ? 'lead_archived' : 'lead_updated',
    subject: 'Lead updated',
    details: `Updated fields: ${Object.keys(changes).join(', ')}`,
  });

  return NextResponse.json(prismaJson({ data }));
}

export async function DELETE() {
  // Hard delete is intentionally disabled. Use archive instead.
  return NextResponse.json(
    { error: 'Hard delete disabled. Use the archive action instead.' },
    { status: 405 }
  );
}
