import { isDepartmentHead, type AuthContext } from '@/lib/department-auth';

export function canAccessCustomerProject(ctx: AuthContext, assignedEmployeeId: string | null) {
  return ctx.isAdmin
    || ctx.department === 'HR'
    || (ctx.department === 'Operations' && isDepartmentHead(ctx))
    || (!!ctx.employeeId && !!assignedEmployeeId && ctx.employeeId === assignedEmployeeId);
}
