import AccountGuard from "@/components/auth/AccountGuard";
import Home from "../home";

export const instant = false; // behind client-side sign-in; nothing static to validate (dev-only notice)

/** Internal users land here: the dashboard of the projects they can open (the backend already limits it to those). */
export default function Page() {
  return <AccountGuard types={["admin", "internal"]}><Home /></AccountGuard>;
}
