"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { homeFor, useAuth } from "@/lib/auth";

/** "/" sends each account type to its own home: Admin, Internal user, or the customer portal. */
export default function HomeRedirect() {
  const { me } = useAuth();
  const router = useRouter();
  useEffect(() => { if (me) router.replace(homeFor(me.account_type)); }, [me, router]);
  return <div role="status" aria-label="Loading"><Skeleton className="h-8 w-64" /></div>;
}
