import ForgotPassword from "./client";

// A client screen with its own sign-in handling; nothing static to validate (silences the dev-only instant-navigation notice).
export const instant = false;

export default function Page() {
  return <ForgotPassword />;
}
