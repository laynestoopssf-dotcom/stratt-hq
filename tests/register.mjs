// Loader hooks for `node --test` on the app's TypeScript: maps the "@/" alias, resolves extensionless relative
// imports to .ts, stubs "server-only", and lets "next/server" resolve without an exports map.
import { registerHooks } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const src = path.resolve(import.meta.dirname, "../src");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(pathToFileURL(`${path.join(src, specifier.slice(2))}.ts`).href, context);
    if (specifier.startsWith(".") && !path.extname(specifier) && context.parentURL?.endsWith(".ts")) {
      return nextResolve(`${specifier}.ts`, context);
    }
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    return nextResolve(specifier, context);
  },
});
