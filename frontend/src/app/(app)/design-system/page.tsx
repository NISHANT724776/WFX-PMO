import { notFound } from "next/navigation";
import DesignSystem from "./client";

/** Developer-only: a visual test page for every component, state and motion token. It 404s in production unless NEXT_PUBLIC_SHOW_DESIGN_SYSTEM=1. */
export const instant = false; // dev-only page behind client-side sign-in, nothing static to validate

export default function Page() {
  if (process.env.NODE_ENV === "production" && process.env.NEXT_PUBLIC_SHOW_DESIGN_SYSTEM !== "1") notFound();
  return <DesignSystem />;
}
