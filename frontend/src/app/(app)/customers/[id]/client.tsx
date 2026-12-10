"use client";

import { useParams } from "next/navigation";
import CustomerWorkspace from "@/components/support/CustomerWorkspace";

export default function Client() {
  const { id } = useParams<{ id: string }>();
  return <CustomerWorkspace key={id} id={id} />;
}
