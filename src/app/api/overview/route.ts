import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { prisma } from '@/lib/prisma';

export async function GET() {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let employeeIds: string[] = [];
  if (!ctx.isAdmin && ctx.department) {
    const data = await prisma.employees.findMany({ where: { department_type: ctx.department }, select: { id: true } });
    employeeIds = data.map(e => e.id);
  }

  const leadWhere: Record<string, unknown> = {};
  const projectWhere: Record<string, unknown> = {};
  const ticketWhere: Record<string, unknown> = {};
  const employeeWhere: Record<string, unknown> = {};

  if (!ctx.isAdmin) {
    if (isDepartmentHead(ctx)) {
      leadWhere.assigned_department = ctx.department;
      if (ctx.department !== 'Operations') projectWhere.assigned_to = ctx.employeeId;
      ticketWhere.assigned_to = employeeIds.length ? { in: employeeIds } : ctx.employeeId;
      employeeWhere.department_type = ctx.department;
    } else {
      leadWhere.OR = [
        { assigned_employee_id: ctx.employeeId },
        { assigned_marketing_id: ctx.employeeId },
        { assigned_sales_id: ctx.employeeId },
      ];
      projectWhere.assigned_to = ctx.employeeId;
      ticketWhere.assigned_to = ctx.employeeId;
      employeeWhere.id = ctx.employeeId;
    }
  }

  const [leads, projects, tickets, employees] = await Promise.all([
    prisma.leads.findMany({ where: leadWhere as Prisma.leadsWhereInput, select: { id: true, name: true, status: true, created_at: true } }),
    prisma.projects.findMany({ where: projectWhere as Prisma.projectsWhereInput, select: { id: true, project_name: true, status: true, created_at: true, assigned_to: true } }),
    prisma.tickets.findMany({ where: ticketWhere as Prisma.ticketsWhereInput, select: { id: true, title: true, priority: true, status: true, created_at: true, assigned_to: true } }),
    prisma.employees.findMany({ where: employeeWhere as Prisma.employeesWhereInput, select: { id: true, first_name: true, last_name: true, department_type: true, status: true, hire_date: true } }),
  ]);

  return NextResponse.json({
    leads,
    projects,
    tickets,
    employees: employees.map(e => ({
      id: e.id,
      full_name: [e.first_name, e.last_name].filter(Boolean).join(' '),
      department: e.department_type,
      status: e.status,
      joined_date: e.hire_date,
    })),
  });
}
