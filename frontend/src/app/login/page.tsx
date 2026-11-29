import Login from "./client";

// The sign-in form is a client component; there is no static shell to validate (silences the dev-only instant-navigation error).
export const instant = false;

export default function Page() {
  return <Login />;
}
