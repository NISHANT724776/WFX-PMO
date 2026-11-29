import AccountGuard from "@/components/auth/AccountGuard";
import Portal from "./client";

export const instant = false; // behind client-side sign-in; nothing static to validate (dev-only notice)

export default function Page() {
  return <AccountGuard types={["customer", "admin"]}><Portal /></AccountGuard>;
}
