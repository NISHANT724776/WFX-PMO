import AccountGuard from "@/components/auth/AccountGuard";
import Home from "../../home";

export const instant = false; // behind client-side sign-in; nothing static to validate (dev-only notice)

/** Admins land here: the dashboard across every customer and project. */
export default function Page() {
  return <AccountGuard types={["admin"]}><Home /></AccountGuard>;
}
