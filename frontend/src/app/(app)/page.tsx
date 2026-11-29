import HomeRedirect from "./home-redirect";

// Every page here sits behind client-side sign-in, so there is no static shell to validate (dev-only insight).
export const instant = false;

export default function Page() {
  return <HomeRedirect />;
}
