import { NextResponse } from 'next/server';
import type { InvoiceStatus } from '@prisma/client';
import { canAccessDepartment, getAuthContext, isDepartmentHead } from '@/lib/department-auth';
import { prisma } from '@/lib/prisma';
import { prismaJson } from '@/lib/prisma-json';

export const dynamic = 'force-dynamic';

const jsonError = (message: string, status = 400) => NextResponse.json({ error: message }, { status });

async function authorize() {
  const ctx = await getAuthContext();
  if (!ctx.employeeId && !ctx.isAdmin) return { error: jsonError('Unauthorized', 401) } as const;
  if (!ctx.isAdmin && (!canAccessDepartment(ctx, 'Finance') || !isDepartmentHead(ctx))) {
    return { error: jsonError('Forbidden: Finance department access required', 403) } as const;
  }
  return { ctx } as const;
}

const validAmount = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0;
const validNonNegative = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const validDate = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

export async function GET() {
  const auth = await authorize();
  if ('error' in auth) return auth.error;

  try {
    const [invoiceRows, expenseRows, paymentRows, accounts, journalRows, vendors] = await Promise.all([
      prisma.invoices.findMany({
        include: { leads: { select: { id: true, name: true, company: true } } },
        orderBy: { due_date: 'asc' },
      }),
      prisma.accounting_expenses.findMany({
        include: {
          accounting_vendors: { select: { id: true, name: true } },
          accounting_accounts: { select: { id: true, code: true, name: true } },
        },
        orderBy: { expense_date: 'desc' },
        take: 500,
      }),
      prisma.accounting_payments.findMany({
        include: {
          invoices: { select: { id: true, client_name: true, amount: true, tax_amount: true, status: true } },
        },
        orderBy: { payment_date: 'desc' },
        take: 500,
      }),
      prisma.accounting_accounts.findMany({ where: { is_active: true }, orderBy: { code: 'asc' } }),
      prisma.accounting_journal_entries.findMany({
        include: {
          accounting_journal_lines: {
            include: { accounting_accounts: { select: { code: true, name: true, account_type: true } } },
          },
        },
        orderBy: { entry_date: 'desc' },
        take: 200,
      }),
      prisma.accounting_vendors.findMany({ orderBy: { name: 'asc' } }),
    ]);

    const invoices = invoiceRows.map(({ leads, ...invoice }) => ({ ...invoice, lead: leads }));
    const expenses = expenseRows.map(({ accounting_vendors, accounting_accounts, ...expense }) => ({
      ...expense,
      vendor: accounting_vendors,
      category: accounting_accounts,
    }));
    const payments = paymentRows.map(({ invoices: invoice, ...payment }) => ({ ...payment, invoice }));
    const journals = journalRows.map(({ accounting_journal_lines, ...journal }) => ({
      ...journal,
      lines: accounting_journal_lines.map(({ accounting_accounts, ...line }) => ({ ...line, account: accounting_accounts })),
    }));

    const paidByInvoice = new Map<string, number>();
    for (const payment of payments) {
      paidByInvoice.set(payment.invoice_id, (paidByInvoice.get(payment.invoice_id) ?? 0) + Number(payment.amount));
    }
    const normalizedInvoices = invoices.map((invoice) => ({
      ...invoice,
      paid_amount: paidByInvoice.get(invoice.id) ?? (invoice.status === 'Paid' ? Number(invoice.amount) + Number(invoice.tax_amount) : 0),
    }));
    const totalInvoiced = normalizedInvoices
      .filter((invoice) => invoice.status !== 'Cancelled')
      .reduce((sum, invoice) => sum + Number(invoice.amount) + Number(invoice.tax_amount), 0);
    const totalCollected = normalizedInvoices.reduce(
      (sum, invoice) => sum + Math.min(Number(invoice.paid_amount), Number(invoice.amount) + Number(invoice.tax_amount)),
      0,
    );
    const totalExpenses = expenses
      .filter((expense) => expense.status !== 'Rejected')
      .reduce((sum, expense) => sum + Number(expense.amount) + Number(expense.tax_amount), 0);

    return NextResponse.json(prismaJson({
      invoices: normalizedInvoices,
      expenses,
      payments,
      accounts,
      journals,
      vendors,
      metrics: {
        totalInvoiced,
        totalCollected,
        receivables: Math.max(0, totalInvoiced - totalCollected),
        totalExpenses,
        netCash: totalCollected - totalExpenses,
      },
    }));
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : 'Unable to load accounting data.', 500);
  }
}

export async function POST(request: Request) {
  const auth = await authorize();
  if ('error' in auth) return auth.error;
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return jsonError('Invalid JSON body');
  }

  if (body.action === 'expense') {
    if (typeof body.description !== 'string' || !body.description.trim() || !validAmount(body.amount) || !validDate(body.expenseDate) || (body.taxAmount !== undefined && !validNonNegative(body.taxAmount))) {
      return jsonError('Description, positive amount, non-negative tax and valid expense date are required');
    }
    try {
      const data = await prisma.accounting_expenses.create({ data: {
        expense_number: `EXP-${Date.now()}`,
        description: body.description.trim(),
        amount: body.amount as number,
        tax_amount: validNonNegative(body.taxAmount) ? body.taxAmount as number : 0,
        expense_date: new Date(body.expenseDate as string),
        due_date: validDate(body.dueDate) ? new Date(body.dueDate as string) : null,
        vendor_id: typeof body.vendorId === 'string' ? body.vendorId : null,
        category_account_id: typeof body.accountId === 'string' ? body.accountId : null,
        currency: typeof body.currency === 'string' ? body.currency : 'AED',
        status: 'Pending',
        notes: typeof body.notes === 'string' ? body.notes : null,
        created_by: auth.ctx.employeeId,
      } });
      return NextResponse.json(prismaJson({ data }), { status: 201 });
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : 'Unable to create expense.', 500);
    }
  }

  if (body.action === 'payment') {
    if (typeof body.invoiceId !== 'string' || !validAmount(body.amount) || !validDate(body.paymentDate)) {
      return jsonError('Invoice, positive payment amount and valid payment date are required');
    }
    try {
      const data = await prisma.$transaction(async (tx) => {
        const invoice = await tx.invoices.findUnique({
          where: { id: body.invoiceId as string },
          select: { id: true, amount: true, tax_amount: true, status: true },
        });
        if (!invoice) throw new Error('Invoice not found');
        if (invoice.status === 'Paid' || invoice.status === 'Cancelled') throw new Error('This invoice cannot accept additional payments');

        const prior = await tx.accounting_payments.aggregate({
          where: { invoice_id: invoice.id },
          _sum: { amount: true },
        });
        const paid = Number(prior._sum.amount ?? 0);
        const total = Number(invoice.amount) + Number(invoice.tax_amount);
        if (Number(body.amount) > total - paid + 0.005) throw new Error('Payment exceeds the outstanding invoice balance');

        const payment = await tx.accounting_payments.create({ data: {
          invoice_id: invoice.id,
          amount: body.amount as number,
          payment_date: new Date(body.paymentDate as string),
          method: typeof body.method === 'string' ? body.method : 'Bank Transfer',
          reference: typeof body.reference === 'string' ? body.reference : null,
          created_by: auth.ctx.employeeId,
        } });
        const nextPaid = paid + Number(body.amount);
        await tx.invoices.update({ where: { id: invoice.id }, data: { status: nextPaid >= total ? 'Paid' : 'Sent' } });
        return payment;
      });
      return NextResponse.json(prismaJson({ data }), { status: 201 });
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : 'Unable to record payment.', 400);
    }
  }

  if (body.action === 'invoice') {
    if (typeof body.clientName !== 'string' || !body.clientName.trim() || !validAmount(body.amount) || !validDate(body.dueDate) || (body.taxAmount !== undefined && !validNonNegative(body.taxAmount))) {
      return jsonError('Client, positive amount, non-negative tax and due date are required');
    }
    try {
      const data = await prisma.invoices.create({ data: {
        client_name: body.clientName.trim(),
        amount: body.amount as number,
        tax_amount: validNonNegative(body.taxAmount) ? body.taxAmount as number : 0,
        due_date: new Date(body.dueDate as string),
        status: 'Draft',
        lead_id: typeof body.leadId === 'string' ? body.leadId : null,
        created_by: auth.ctx.employeeId,
      } });
      return NextResponse.json(prismaJson({ data }), { status: 201 });
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : 'Unable to create invoice.', 500);
    }
  }

  if (body.action === 'expense-status') {
    if (typeof body.id !== 'string' || !['Approved', 'Rejected', 'Paid'].includes(String(body.status))) {
      return jsonError('Expense and valid status are required');
    }
    try {
      const data = await prisma.accounting_expenses.update({
        where: { id: body.id },
        data: { status: body.status as string, updated_at: new Date() },
      });
      return NextResponse.json(prismaJson({ data }));
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : 'Unable to update expense.', 500);
    }
  }

  if (body.action === 'journal') {
    if (typeof body.description !== 'string' || !body.description.trim() || !validDate(body.entryDate) || !Array.isArray(body.lines) || body.lines.length < 2) {
      return jsonError('Description, date and at least two journal lines are required');
    }
    const description = body.description.trim();
    const lines = body.lines as Array<{ accountId?: string; debit?: number; credit?: number; description?: string }>;
    if (lines.some((line) => typeof line.accountId !== 'string' || !Number.isFinite(line.debit) || !Number.isFinite(line.credit) || Number(line.debit) < 0 || Number(line.credit) < 0 || ((Number(line.debit) > 0) === (Number(line.credit) > 0)))) {
      return jsonError('Each journal line must contain an account and either a positive debit or a positive credit');
    }
    const debit = lines.reduce((sum, line) => sum + Number(line.debit), 0);
    const credit = lines.reduce((sum, line) => sum + Number(line.credit), 0);
    if (debit <= 0 || Math.abs(debit - credit) > 0.005) {
      return jsonError('Journal entry must balance: total debits must equal total credits');
    }

    try {
      const posted = await prisma.$transaction(async (tx) => {
        const entry = await tx.accounting_journal_entries.create({ data: {
          entry_number: `JE-${Date.now()}`,
          entry_date: new Date(body.entryDate as string),
          description,
          reference: typeof body.reference === 'string' ? body.reference : null,
          currency: typeof body.currency === 'string' ? body.currency : 'AED',
          created_by: auth.ctx.employeeId,
          accounting_journal_lines: {
            create: lines.map((line) => ({
              account_id: line.accountId!,
              description: line.description ?? null,
              debit: Number(line.debit),
              credit: Number(line.credit),
            })),
          },
        } });

        const storedLines = await tx.accounting_journal_lines.findMany({
          where: { journal_entry_id: entry.id },
          select: { debit: true, credit: true },
        });
        const storedDebitCents = storedLines.reduce((sum, line) => sum + Math.round(Number(line.debit) * 100), 0);
        const storedCreditCents = storedLines.reduce((sum, line) => sum + Math.round(Number(line.credit) * 100), 0);
        if (storedLines.length < 2 || storedDebitCents <= 0 || storedDebitCents !== storedCreditCents) {
          throw new Error('Journal entry debits and credits must be equal and greater than zero');
        }

        return tx.accounting_journal_entries.update({
          where: { id: entry.id },
          data: { status: 'Posted', posted_at: new Date() },
        });
      });
      return NextResponse.json(prismaJson({ data: posted }), { status: 201 });
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : 'Unable to post journal entry.', 400);
    }
  }

  return jsonError('Unknown accounting action');
}

export async function PATCH(request: Request) {
  const auth = await authorize();
  if ('error' in auth) return auth.error;
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return jsonError('Invalid JSON body');
  }
  if (typeof body.invoiceId !== 'string' || !['Draft', 'Sent', 'Overdue', 'Cancelled'].includes(String(body.status))) {
    return jsonError('Invoice and supported status are required');
  }
  try {
    const data = await prisma.invoices.update({ where: { id: body.invoiceId }, data: { status: body.status as InvoiceStatus } });
    return NextResponse.json(prismaJson({ data }));
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : 'Unable to update invoice.', 500);
  }
}
