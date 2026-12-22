import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/auth/requireOwner";
import { errorResponse } from "@/lib/api/errors";
import { loadSkills, toSkillSummary } from "@/lib/skills/loader";

export async function GET() {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;

  try {
    const skills = await loadSkills();
    return NextResponse.json({ skills: skills.map(toSkillSummary) });
  } catch (err) {
    return errorResponse(err);
  }
}
