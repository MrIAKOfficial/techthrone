import { z } from "zod";
import type { Operation } from "@/lib/pipeline/execute";
import { conflict, notFound } from "@/lib/pipeline/errors";
import { BILLING_CYCLES } from "@/lib/schema";
import type { Package } from "@/lib/schema";
import { findRow } from "@/lib/snapshot";
import { boolish, money, optionalText, requiredText } from "./common";

const fields = {
  package_name: requiredText("Package name", 80),
  speed: optionalText(40),
  base_price: money,
  sell_price: money,
  billing_cycle: z.enum(BILLING_CYCLES).optional().default("monthly"),
  /** Only used by "days" packages; kept for them and for older rows. */
  duration_days: z.coerce.number().int().min(1, "At least 1 day").max(366).optional().default(30),
  is_active: boolish.default(true),
  parent_company: optionalText(80),
  notes: optionalText(500),
};

function assertUniqueName(packages: { data: Package }[], name: string, exceptId?: string) {
  const clash = packages.find((p) => p.data.package_name.toLowerCase() === name.toLowerCase() && p.data.package_id !== exceptId);
  if (clash) throw conflict(`A package named "${name}" already exists (${clash.data.package_id}).`);
}

export const createPackage: Operation<z.infer<z.ZodObject<typeof fields>>, { package: Package }> = {
  name: "package.create",
  permission: "packages.write",
  input: z.object(fields),
  plan({ input, snapshot, tx }) {
    assertUniqueName(snapshot.packages, input.package_name);
    const pkg = tx.insert("packages", { package_id: tx.nextId("packages"), ...input });
    tx.audit({ action: "package.create", targetType: "package", targetId: pkg.package_id, after: pkg });
    return { package: pkg };
  },
  recover({ snapshot, requestId }) {
    return { package: snapshot.packages.find((p) => p.data.request_id === requestId)!.data };
  },
};

const updateInput = z.object({ package_id: z.string().trim().min(1), ...fields });

export const updatePackage: Operation<z.infer<typeof updateInput>, { package: Package }> = {
  name: "package.update",
  permission: "packages.write",
  input: updateInput,
  plan({ input, snapshot, tx }) {
    const row = findRow(snapshot.packages, "package_id", input.package_id);
    if (!row) throw notFound(`Package ${input.package_id} not found.`);
    assertUniqueName(snapshot.packages, input.package_name, input.package_id);
    const next = tx.update("packages", row, { ...row.data, ...input });
    tx.audit({ action: "package.update", targetType: "package", targetId: input.package_id, before: row.data, after: next });
    return { package: next };
  },
  recover({ snapshot, input }) {
    return { package: findRow(snapshot.packages, "package_id", input.package_id)!.data };
  },
};
