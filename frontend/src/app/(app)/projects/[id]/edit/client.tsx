"use client";

import { useParams } from "next/navigation";
import ProjectForm from "@/components/projects/ProjectForm";

export default function Client() {
  const { id } = useParams<{ id: string }>();
  return <ProjectForm projectId={id} />;
}
