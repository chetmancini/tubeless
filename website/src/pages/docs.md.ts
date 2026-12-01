import type { APIRoute } from "astro";
import { markdownDocIndex } from "../lib/docs";
import { absUrl } from "../lib/paths";

export const GET: APIRoute = () => new Response(`# Tubeless documentation

These pages cover the Tubeless library, CLI, and Studio. Coding agents should
read the agent guide and the simplest example that fits the task.

${markdownDocIndex()}

- [Agent documentation index](${absUrl("llms.txt")})
- [Developer resources](${absUrl("developers.md")})
- [Complete documentation](${absUrl("llms-full.txt")})
- [Machine-readable API report](${absUrl("api-report.json")})
`, { headers: { "content-type": "text/markdown; charset=utf-8" } });
