import { cookies } from 'next/headers';
import { verifySessionToken } from '@/lib/auth-session';
import { prisma } from '@/lib/prisma';

export type Department = 'Marketing' | 'Sales' | 'Operations' | 'HR' | 'Finance';

export interface AuthContext {
  employeeId: string | null;
  isAdmin: boolean;
  userRole: string;
  department: Department | null;
}

export async function getAuthContext(): Promise<AuthContext> {
  const cookieStore = await cookies();
  const session = await verifySessionToken(cookieStore.get('crm_session')?.value);

  if (!session) return { employeeId: null, isAdmin: false, userRole: '', department: null };
  if (session.sub === 'super-admin' && session.role === 'SuperAdmin') {
    return { employeeId: null, isAdmin: true, userRole: 'SuperAdmin', department: null };
  }

  const data = await prisma.employees.findUnique({
    where: { id: session.sub },
    select: { id: true, user_role: true, department_type: true, status: true },
  });

  if (!data || data.status !== 'Active') {
    return { employeeId: null, isAdmin: false, userRole: '', department: null };
  }

  const userRole = String(data.user_role ?? 'Employee');
  return {
    employeeId: data.id,
    isAdmin: userRole === 'SuperAdmin',
    userRole,
    department: (data.department_type as Department | null) ?? null,
  };
}

export function isDepartmentHead(ctx: AuthContext) {
  return ctx.isAdmin || ['SuperAdmin', 'Admin', 'DeptHead', 'Manager'].includes(ctx.userRole);
}

export function canAccessDepartment(ctx: AuthContext, department: Department) {
  return ctx.isAdmin || ctx.department === department;
}

export function canEditAssignedRecord(ctx: AuthContext, assignedId?: string | null) {
  return ctx.isAdmin || isDepartmentHead(ctx) || (!!ctx.employeeId && ctx.employeeId === assignedId);
}
