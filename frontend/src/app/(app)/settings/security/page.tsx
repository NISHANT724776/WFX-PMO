import Security from "./client";

export const instant = false; // behind client-side sign-in; nothing static to validate (dev-only notice)

export default function Page() {
  return <Security />;
}
