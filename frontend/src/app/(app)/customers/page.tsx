import Client from "./client";

// Client screen behind sign-in; no static shell to validate.
export const instant = false;

export default function Page() {
  return <Client />;
}
