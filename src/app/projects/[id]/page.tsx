import { notFound } from "next/navigation";
import Studio from "@/components/Studio";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  if (!supabase || !/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { data: project } = await supabase.from("projects").select("*").eq("id", id).maybeSingle();
  if (!project) notFound();
  return <Studio project={project} />;
}
