/** Types and small helpers for master management (customers, products, locations). */
export type Status = "ACTIVE" | "INACTIVE";
/** The kinds of customer. The server holds the same list and rejects anything else. */
export const CUSTOMER_TYPES = ["Textile / Fabric", "Apparel", "Vertical", "Sourcing", "Apparel Manufacturing", "Brands", "Home Furnishings"] as const;
export type Country = { id: string; code: string; name: string; flag: string };

export type Customer = {
  id: string; code: string; name: string; country_id?: string | null; country_ids?: string[]; countries?: { id: string; name: string; code: string; flag: string }[]; country?: string | null; country_code?: string | null; flag?: string;
  contact_name?: string | null; contact_email?: string; customer_type?: string | null; engagement?: import("@/lib/support").Engagement | null; support_type?: import("@/lib/support").SupportType | null; report_priority?: import("@/lib/support").ReportPriority | null; notification_emails?: string[]; email_missing?: boolean; phone?: string | null; whatsapp_number?: string | null; status?: Status; is_active?: boolean; version: number;
  product_count: number; location_count: number; user_count: number; project_count: number; field_modes?: Record<string, "hidden" | "read" | "edit">;
};
export type Product = { id: string; code: string; name: string; description: string | null; category: string | null; vendor?: string | null; details?: string | null; status: Status; version: number; color_count: number; size_count: number; customer_count: number };
export type Color = { id?: string; color_code: string; color_name: string; hex: string };
export type Size = { id?: string; size_code: string; size_label: string };
export type ProductDetail = Product & { colors: Required<Color>[]; sizes: Required<Size>[]; limits: { colors: number; sizes: number } };
export type Location = { id: string; calendar_id?: string | null; calendar_name?: string | null; code: string; name: string; address: string | null; city: string | null; timezone: string | null; country_id: string | null; country: string | null; country_code: string | null; flag: string; status: Status; version: number; customer_count: number };
export type Cell = { color_id: string; size_id: string; active: boolean; sku: string | null };
export type Grid = { colors: Required<Color>[]; sizes: Required<Size>[]; cells: Cell[]; active_count: number; total: number; sku_count: number; version: number };
export type Blocking = { id: string; code: string; name: string; status: string };

/** Size presets for the Sizes tab. */
export const SIZE_PRESETS: { label: string; sizes: Size[] }[] = [
  { label: "S to XXL", sizes: ["S", "M", "L", "XL", "XXL"].map((s) => ({ size_code: s, size_label: s })) },
  { label: "XXS to 5XL", sizes: ["XXS", "XS", "S", "M", "L", "XL", "XXL", "3XL", "4XL", "5XL"].map((s) => ({ size_code: s, size_label: s })) },
  { label: "Waist 28 to 44", sizes: Array.from({ length: 9 }, (_, i) => 28 + i * 2).map((n) => ({ size_code: String(n), size_label: `Waist ${n}` })) },
  { label: "Kids 2 to 12 yrs", sizes: [2, 4, 6, 8, 10, 12].map((n) => ({ size_code: `${n}Y`, size_label: `Kids ${n} yrs` })) },
  { label: "One size", sizes: [{ size_code: "OS", size_label: "One size" }] },
];

export const cellKey = (c: string, s: string) => `${c}|${s}`;
/** Readable text colour (black or white) on a swatch. */
export function onColor(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? "#111111" : "#ffffff";
}
