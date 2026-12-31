// Parses every skills/<workspace>/*.md through the real loader (YAML frontmatter + Zod schema), so a playbook
// that would crash Flight Deck or the Boardroom persona fails `npm test` and `npm run build` instead.
// Runs on Node's built-in TypeScript type stripping; the hooks map the "@/" alias and stub "server-only".
import { registerHooks } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const src = path.resolve(import.meta.dirname, "../src");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(pathToFileURL(`${path.join(src, specifier.slice(2))}.ts`).href, context);
    return nextResolve(specifier, context);
  },
});

const { loadSkills, getSkill } = await import(pathToFileURL(path.join(src, "lib/skills/loader.ts")).href);

try {
  const skills = await loadSkills();
  if (!skills.length) throw new Error("no playbooks found under skills/");
  for (const skill of skills) {
    if (!(await getSkill(skill.skill_id))) throw new Error(`getSkill("${skill.skill_id}") returned nothing`);
  }
  console.log(`check-skills: ${skills.length} playbooks parsed (${skills.map((skill) => skill.file).join(", ")})`);
} catch (err) {
  console.error(`check-skills: FAILED\n${err instanceof Error ? err.message : err}`);
  process.exit(1);
}
