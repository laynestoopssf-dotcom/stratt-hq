import "server-only";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parse } from "yaml";
import type { Database } from "@/types/database";
import type { WorkspaceSlug } from "@/lib/workspaces";

type Admin = SupabaseClient<Database>;

export type RepoWiki = { workspace_id: WorkspaceSlug; slug: string; title: string; content_md: string };

const WIKI_DIR = path.join(process.cwd(), "wiki");
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
/** Keeps the injected brand context well inside the drafter and Critic prompt budgets. */
const MAX_CONTEXT_CHARS = 16_000;

/** Repo defaults from wiki/<workspace_id>/*.md (the seed for brand_wikis and the "Reset to Repo Default" source). */
export async function loadRepoWikis(workspaceId: WorkspaceSlug): Promise<RepoWiki[]> {
  let files: string[];
  try {
    files = (await readdir(path.join(WIKI_DIR, workspaceId))).filter((file) => file.endsWith(".md")).sort();
  } catch {
    return [];
  }
  return Promise.all(
    files.map(async (file) => {
      const raw = await readFile(path.join(WIKI_DIR, workspaceId, file), "utf8");
      const match = FRONTMATTER.exec(raw);
      const meta = (match ? parse(match[1]) : {}) as { title?: string };
      const slug = file.replace(/\.md$/, "");
      return {
        workspace_id: workspaceId,
        slug,
        title: meta.title?.trim() || slug,
        content_md: `${(match ? match[2] : raw).trim()}\n`,
      };
    }),
  );
}

/**
 * The vault's active brand wikis as one prompt block. Falls back to the repo files when the table is empty or
 * unreachable, so a missing wiki never blocks a mission.
 */
export async function loadBrandWikiContext(admin: Admin, workspaceId: WorkspaceSlug): Promise<string> {
  const { data, error } = await admin
    .from("brand_wikis")
    .select("slug, title, content_md")
    .eq("workspace_id", workspaceId)
    .eq("is_active", true)
    .order("slug");
  const docs = !error && data?.length ? data : await loadRepoWikis(workspaceId);
  if (!docs.length) return "";

  const text = docs.map((doc) => `### ${doc.title}\n${doc.content_md.trim()}`).join("\n\n");
  return text.length > MAX_CONTEXT_CHARS ? `${text.slice(0, MAX_CONTEXT_CHARS)}\n[...wiki truncated]` : text;
}
