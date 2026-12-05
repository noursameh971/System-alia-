/**
 * Factory Finance — the factory's own money, separate from the brands'
 * Finance pages. Cash moves: supplier payments and factory expenses out,
 * brand payments in. Accruals: supplier invoices (what the factory owes)
 * and brand charges (what brands owe it). Balances are all-time; the
 * period figures follow the date filter.
 */
import { sql } from "drizzle-orm";
import { db } from "../../../db/client.js";
import { ApiError } from "../../../utils/apiError.js";
import { businessDate } from "../../../utils/businessDate.js";
import { MONEY, fromUnits, num, toUnits } from "./decimal.js";

const isDate = (v?: string) => v === undefined || /^\d{4}-\d{2}-\d{2}$/.test(v);

export async function getFactoryFinance(range: { from?: string; to?: string }) {
  if (!isDate(range.from) || !isDate(range.to)) throw ApiError.badRequest("Dates must be YYYY-MM-DD");
  const within = (column: string) =>
    sql.raw([range.from ? `${column} >= '${range.from}'` : "", range.to ? `${column} <= '${range.to}'` : ""].filter(Boolean).join(" and ") || "true");

  const [p] = (
    await db.execute<Record<string, string>>(sql`
      select
        coalesce((select sum(total) from factory_purchase_invoices where deleted_at is null and ${within("invoice_date")}), 0)::text as supplier_invoiced,
        coalesce((select sum(amount) from factory_supplier_payments where deleted_at is null and ${within("payment_date")}), 0)::text as supplier_paid,
        coalesce((select sum(amount) from factory_expenses where deleted_at is null and ${within("expense_date")}), 0)::text as expenses,
        coalesce((select sum(amount) from brand_factory_transactions where deleted_at is null and kind = 'invoice' and ${within("transaction_date")}), 0)::text as brand_charged,
        coalesce((select sum(amount) from brand_factory_transactions where deleted_at is null and kind = 'payment' and ${within("transaction_date")}), 0)::text as brand_received,
        coalesce((select sum(amount) from brand_factory_transactions where deleted_at is null and kind = 'credit' and ${within("transaction_date")}), 0)::text as brand_credits,
        coalesce((select sum(a.material_cost) from cutting_roll_allocations a join cutting_operations c on c.id = a.cutting_id where c.status = 'reconciled' and ${within("c.cut_date")}), 0)::text as fabric_consumed_cost,
        -- All-time balances
        coalesce((select sum(total) from factory_purchase_invoices where deleted_at is null), 0)::text as all_supplier_invoiced,
        coalesce((select sum(amount) from factory_supplier_payments where deleted_at is null), 0)::text as all_supplier_paid,
        coalesce((select sum(case kind when 'invoice' then amount else -amount end) from brand_factory_transactions where deleted_at is null), 0)::text as receivables,
        coalesce((select sum(round(r.on_hand_length * r.price_per_meter, 2)) from fabric_rolls r join factory_purchase_invoices i on i.id = r.invoice_id where i.deleted_at is null), 0)::text as fabric_stock_value,
        coalesce((select sum(round((r.issued_length) * r.price_per_meter, 2)) from fabric_rolls r), 0)::text as fabric_on_floor_value,
        coalesce((select sum(quantity * unit_cost) from garment_stock), 0)::text as garment_stock_cost,
        coalesce((select sum(quantity * unit_price) from garment_stock), 0)::text as garment_stock_price
    `)
  ).rows;

  const u = (key: string) => toUnits(p![key]!, MONEY);
  const cashIn = u("brand_received");
  const cashOut = u("supplier_paid") + u("expenses");

  const byCategory = await db.execute<{ category: string; total: string }>(sql`
    select category, sum(amount)::text as total from factory_expenses where deleted_at is null and ${within("expense_date")} group by category order by 2 desc
  `);

  // Monthly cash flow: the filtered period, or the last 12 months.
  const end = range.to ?? businessDate();
  const start = range.from ?? `${Number(end.slice(0, 4)) - 1}-${end.slice(5, 7)}-01`;
  const monthly = await db.execute<{ month: string; cash_in: string; supplier_paid: string; expenses: string; charged: string; purchases: string }>(sql`
    with months as (
      select to_char(d, 'YYYY-MM') as month from generate_series(date_trunc('month', ${start}::date), date_trunc('month', ${end}::date), interval '1 month') d
    )
    select m.month,
      coalesce((select sum(amount) from brand_factory_transactions where deleted_at is null and kind = 'payment' and to_char(transaction_date, 'YYYY-MM') = m.month), 0)::text as cash_in,
      coalesce((select sum(amount) from factory_supplier_payments where deleted_at is null and to_char(payment_date, 'YYYY-MM') = m.month), 0)::text as supplier_paid,
      coalesce((select sum(amount) from factory_expenses where deleted_at is null and to_char(expense_date, 'YYYY-MM') = m.month), 0)::text as expenses,
      coalesce((select sum(amount) from brand_factory_transactions where deleted_at is null and kind = 'invoice' and to_char(transaction_date, 'YYYY-MM') = m.month), 0)::text as charged,
      coalesce((select sum(total) from factory_purchase_invoices where deleted_at is null and to_char(invoice_date, 'YYYY-MM') = m.month), 0)::text as purchases
    from months m order by m.month
  `);

  // One ledger of every money event in the period, newest first.
  const ledger = await db.execute<{ date: string; kind: string; party: string; reference: string | null; cash_in: string; cash_out: string; accrual: string; notes: string | null }>(sql`
    select * from (
      select p.payment_date::text as date, 'supplier_payment' as kind, s.name as party, i.invoice_number as reference, '0' as cash_in, p.amount::text as cash_out, '0' as accrual, p.notes
        from factory_supplier_payments p join factory_suppliers s on s.id = p.supplier_id left join factory_purchase_invoices i on i.id = p.invoice_id
        where p.deleted_at is null and ${within("p.payment_date")}
      union all
      select e.expense_date::text, 'expense', coalesce(b.name, 'Factory'), e.category, '0', e.amount::text, '0', e.description
        from factory_expenses e left join brands b on b.id = e.brand_id where e.deleted_at is null and ${within("e.expense_date")}
      union all
      select t.transaction_date::text, 'brand_' || t.kind, b.name, t.reference,
        case when t.kind = 'payment' then t.amount::text else '0' end, '0',
        case when t.kind = 'invoice' then t.amount::text when t.kind = 'credit' then (-t.amount)::text else '0' end, t.notes
        from brand_factory_transactions t join brands b on b.id = t.brand_id where t.deleted_at is null and ${within("t.transaction_date")}
      union all
      select i.invoice_date::text, 'supplier_invoice', s.name, i.invoice_number, '0', '0', (-i.total)::text, i.fabric_type
        from factory_purchase_invoices i join factory_suppliers s on s.id = i.supplier_id where i.deleted_at is null and ${within("i.invoice_date")}
    ) entries order by date desc limit 1000
  `);

  const money = (units: bigint) => num(fromUnits(units, MONEY));
  return {
    period: {
      cashIn: money(cashIn),
      cashOut: money(cashOut),
      netCash: money(cashIn - cashOut),
      supplierInvoiced: num(p!.supplier_invoiced),
      supplierPaid: num(p!.supplier_paid),
      expenses: num(p!.expenses),
      brandCharged: num(p!.brand_charged),
      brandReceived: num(p!.brand_received),
      brandCredits: num(p!.brand_credits),
      fabricConsumedCost: num(p!.fabric_consumed_cost),
      // Charged to brands minus what it cost the factory to make (fabric consumed + expenses) in the same period.
      operatingResult: money(u("brand_charged") - u("brand_credits") - u("fabric_consumed_cost") - u("expenses")),
    },
    balances: {
      payables: money(u("all_supplier_invoiced") - u("all_supplier_paid")),
      receivables: num(p!.receivables),
      fabricStockValue: num(p!.fabric_stock_value),
      fabricOnFloorValue: num(p!.fabric_on_floor_value),
      garmentStockCost: num(p!.garment_stock_cost),
      garmentStockPrice: num(p!.garment_stock_price),
    },
    expensesByCategory: byCategory.rows.map((r) => ({ category: r.category, total: num(r.total) })),
    monthly: monthly.rows.map((r) => ({
      month: r.month,
      cashIn: num(r.cash_in),
      cashOut: money(toUnits(r.supplier_paid, MONEY) + toUnits(r.expenses, MONEY)),
      net: money(toUnits(r.cash_in, MONEY) - toUnits(r.supplier_paid, MONEY) - toUnits(r.expenses, MONEY)),
      charged: num(r.charged),
      purchases: num(r.purchases),
    })),
    ledger: ledger.rows.map((r) => ({
      date: r.date,
      kind: r.kind,
      party: r.party,
      reference: r.reference,
      cashIn: num(r.cash_in),
      cashOut: num(r.cash_out),
      accrual: num(r.accrual),
      notes: r.notes,
    })),
  };
}
