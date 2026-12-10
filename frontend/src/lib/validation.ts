import { z } from "zod";
import type { FieldDef } from "@/lib/masterConfig";

/** The same email rule the backend applies: present, trimmed, and a valid address. */
export const emailField = (label = "Email") =>
  z.string({ error: `${label} is required` }).trim().min(1, `${label} is required`).email(`Enter a valid ${label.toLowerCase()}`);

/** A zod schema built from a master's field list: required fields must be filled, email fields must be valid. */
export function schemaFor(fields: FieldDef[]) {
  const shape: Record<string, z.ZodType> = {};
  for (const f of fields) {
    if (f.type === "email") shape[f.key] = f.required ? emailField(f.label) : z.union([z.literal(""), z.null(), z.undefined(), emailField(f.label)]);
    else if (f.required && (f.type === "text" || f.type === "select" || f.type === "ref")) shape[f.key] = z.string({ error: `${f.label} is required` }).trim().min(1, `${f.label} is required`);
  }
  return z.object(shape).passthrough();
}

/** First message per field, ready to show under each input. */
export function fieldErrors(result: { success: boolean; error?: z.ZodError }): Record<string, string> {
  const out: Record<string, string> = {};
  if (result.success || !result.error) return out;
  for (const i of result.error.issues) {
    const k = String(i.path[0] ?? "");
    if (k && !out[k]) out[k] = i.message;
  }
  return out;
}

export const ACCOUNT_TYPES = [
  { value: "admin", label: "Admin" },
  { value: "internal", label: "Internal user" },
  { value: "customer", label: "Customer user" },
  { value: "partner", label: "Partner" },
] as const;
// Customer contact stays: customer accounts carry it, and customer teams hold only those people
/** These designations carry full access to WFX Flow, Administration included; every other designation works through its permission set. */
export const FULL_ACCESS_DESIGNATIONS = ["COO", "VP", "AVP", "AM", "Dev VP", "Dev AVP", "Dev AM", "QA VP", "QA AVP", "QA AM", "Management / Executive", "Product specialist"];
export const DESIGNATIONS = [...FULL_ACCESS_DESIGNATIONS, "PM", "Product manager", "Product owner", "SR. Consultant", "Consultant", "Lead Business analyst", "Business analyst", "Associate Business analyst", "Customer contact"];

export const userSchema = z
  .object({
    email: emailField("Email"),
    full_name: z.string().trim().min(1, "Name is required").max(150),
    password: z.string().min(10, "At least 10 characters"),
    account_type: z.enum(["admin", "internal", "customer", "partner"]),
    role_code: z.string().optional(),
    designation: z.string().optional(),
    whatsapp_number: z.string().trim().max(40).optional(),
    customer_id: z.string().optional(),
    is_customer_admin: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.account_type === "customer" && !v.customer_id) ctx.addIssue({ code: "custom", path: ["customer_id"], message: "Choose the customer this user belongs to" });
  });
export type UserForm = z.infer<typeof userSchema>;
