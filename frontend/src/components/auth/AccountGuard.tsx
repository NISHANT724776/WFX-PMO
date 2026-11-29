"use client";

import { PermissionDenied } from "@/components/ui/states";
import { type Me, useAuth } from "@/lib/auth";

/** Shows its children only to the listed account types; anyone else sees the Permission-denied screen.
 *  This hides screens. The backend refuses the data regardless (account type and permission checks on every call). */
export default function AccountGuard({ types, children }: { types: Me["account_type"][]; children: React.ReactNode }) {
  const { me } = useAuth();
  if (!me) return null;
  if (!types.includes(me.account_type)) {
    return <PermissionDenied title="This area is not for your account type" description={`It is available to ${types.join(" and ")} accounts. If you need it, ask an Admin.`} />;
  }
  return <>{children}</>;
}
