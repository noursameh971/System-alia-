import { sql } from "drizzle-orm";
import { db } from "../../../db/client.js";
import { ApiError } from "../../../utils/apiError.js";
import { pgErrorCode } from "../../../utils/pgErrors.js";

export interface BrandDesign {
  id: string;
  name: string;
  patternNumber: string | null;
  /** Model number shown next to the name: the pattern number, else the model number inside the brand's SKUs (NOORI-NOORITOP-00244-… → 00244). */
  code: string | null;
  /** "product": from the brand's own product catalog (read-only here). "factory": added from the factory. */
  source: "product" | "factory";
}

/** A brand's designs for the cutting model picker: its catalog products plus designs added from the factory, de-duplicated by name. */
export async function listBrandDesigns(brandId: string): Promise<BrandDesign[]> {
  const rows = await db.execute<{ id: string; name: string; pattern_number: string | null; sku_code: string | null; source: "product" | "factory" }>(sql`
    select p.id, p.name, p.pattern_number, 'product' as source,
      (select split_part(v.sku, '-', 3) from product_variants v
        where v.product_id = p.id and split_part(v.sku, '-', 3) <> ''
        group by 1 order by count(*) desc, 1 limit 1) as sku_code
      from products p where p.brand_id = ${brandId} and p.status <> 'discontinued'
    union all
    select id, name, pattern_number, 'factory' as source, null as sku_code
      from factory_brand_designs where brand_id = ${brandId}
  `);
  const seen = new Map<string, BrandDesign>();
  for (const r of rows.rows) {
    const key = r.name.trim().toLowerCase();
    if (!seen.has(key)) seen.set(key, { id: r.id, name: r.name.trim(), patternNumber: r.pattern_number, code: r.pattern_number?.trim() || r.sku_code || null, source: r.source });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, "ar"));
}

export async function createBrandDesign(input: { brandId: string; name: string; patternNumber?: string | null }, userId: string): Promise<BrandDesign> {
  const existing = (await listBrandDesigns(input.brandId)).find((d) => d.name.toLowerCase() === input.name.trim().toLowerCase());
  if (existing) return existing;
  try {
    const result = await db.execute<{ id: string; name: string; pattern_number: string | null }>(sql`
      insert into factory_brand_designs (brand_id, name, pattern_number, created_by)
      values (${input.brandId}, ${input.name.trim()}, ${input.patternNumber?.trim() || null}, ${userId})
      returning id, name, pattern_number
    `);
    const row = result.rows[0]!;
    return { id: row.id, name: row.name, patternNumber: row.pattern_number, code: row.pattern_number, source: "factory" };
  } catch (err) {
    if (pgErrorCode(err) === "23503") throw ApiError.badRequest("Unknown brand");
    throw err;
  }
}
