import { NextResponse } from 'next/server';
import type { DepartmentType, Prisma } from '@prisma/client';
import { getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { prisma } from '@/lib/prisma';
import { prismaJson } from '@/lib/prisma-json';

export async function POST(request: Request) {
  try {
    const ctx = await getAuthContext();
    if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await request.json();
    const { leadId, assignedDepartment, assignedEmployeeId, assignedDeptHeadId } = body as {
      leadId?: string;
      assignedDepartment?: string;
      assignedEmployeeId?: string | null;
      assignedDeptHeadId?: string | null;
    };
    if (!leadId) return NextResponse.json({ error: 'leadId is required' }, { status: 400 });

    const lead = await prisma.leads.findUnique({ where: { id: leadId } });
    if (!lead) return NextResponse.json({ error: 'Lead not found' }, { status: 404 });

    const canSupervise = ctx.isAdmin || isDepartmentHead(ctx);
    const dept = String(assignedDepartment || lead.assigned_department || 'Sales');

    if (ctx.isAdmin) {
      const updateData = {
        assigned_department: dept as DepartmentType,
        assigned_dept_head_id: assignedDeptHeadId || null,
        assigned_employee_id: null,
        status: 'In Review',
        last_activity_at: new Date(),
      };
      const data = await prisma.leads.update({ where: { id: leadId }, data: updateData as Prisma.leadsUpdateInput });
      return NextResponse.json(prismaJson({ success: true, data }));
    }

    if (!canSupervise || ctx.department !== dept) {
      return NextResponse.json({ error: 'You can only manage leads for your department.' }, { status: 403 });
    }

    if (assignedEmployeeId) {
      const employee = await prisma.employees.findUnique({
        where: { id: assignedEmployeeId },
        select: { id: true, department_type: true, status: true },
      });
      if (!employee || employee.status !== 'Active' || employee.department_type !== dept) {
        return NextResponse.json({ error: 'Selected employee is not an active member of this department.' }, { status: 400 });
      }
    }

    const updateData = {
      assigned_department: dept as DepartmentType,
      assigned_dept_head_id: ctx.employeeId,
      assigned_employee_id: assignedEmployeeId || null,
      status: assignedEmployeeId ? 'Assigned' : 'In Review',
      last_activity_at: new Date(),
    };
    const data = await prisma.leads.update({ where: { id: leadId }, data: updateData as Prisma.leadsUpdateInput });
    return NextResponse.json(prismaJson({ success: true, data }));
  } catch (error) {
    console.error('Lead assignment error', error);
    return NextResponse.json({ error: 'Unable to update lead assignment.' }, { status: 500 });
  }
}
