import { defineMdastPlugin, type MdastPluginEntry, type PluginFactoryContext } from "satteri";
import { absUrl, docPath, GITHUB_BLOB, type DocFormat } from "./paths";

function rewriteDocTarget(target: string, format: DocFormat): string {
  const angle = target.match(/^<(.*)>$/);
  const value = angle?.[1] ?? target;
  const hash = value.indexOf("#");
  const path = hash === -1 ? value : value.slice(0, hash);
  const suffix = hash === -1 ? "" : value.slice(hash);
  if (!path || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(path)) return target;
  const relative = path.replace(/^\.\//, "");
  const siteHref = format === "markdown" ? absUrl : (route: string) => `/${route}`;
  let destination: string;
  if (relative === "llms.txt" || relative === "api-report.json") {
    destination = siteHref(relative);
  } else if (relative === "pipeline-document.schema.json") {
    destination = siteHref("schemas/pipeline-document-v1.schema.json");
  } else if (path.startsWith("../") || relative === "README.md") {
    destination = `${GITHUB_BLOB}/${path.startsWith("../") ? path.slice(3) : relative}`;
  } else if (format === "markdown" && path.startsWith("/")) {
    const url = new URL(path, absUrl());
    if (url.pathname.startsWith(new URL(absUrl("docs/")).pathname) && !url.pathname.endsWith(".md")) {
      url.pathname += ".md";
    }
    destination = url.href;
  } else if (relative.endsWith(".md")) {
    destination = siteHref(docPath(relative.slice(0, -3), format));
  } else {
    return target;
  }
  const rewritten = destination + suffix;
  return angle ? `<${rewritten}>` : rewritten;
}

export function rewriteDocLinks(markdown: string): string {
  const inline = markdown.replace(/\]\(([^)]+)\)/g, (full, target: string) => {
    const rewritten = rewriteDocTarget(target, "markdown");
    return rewritten === target ? full : `](${rewritten})`;
  });
  return inline.replace(/^(\s*\[[^\]\n]+\]:\s*)(<[^>\n]+>|[^\s\n]+)(.*)$/gm, (_full, prefix, target, suffix) => {
    return `${prefix}${rewriteDocTarget(target, "markdown")}${suffix}`;
  });
}

// Docs pages reference each other and repo files with relative Markdown links.
// Sätteri visits each link node once; a document that carries neither inline
// nor reference targets skips the plugin and keeps the parser's plugin-free
// fast path.
const docLinksPlugin = defineMdastPlugin({
  name: "doc-links",
  link(node, ctx) {
    ctx.setProperty(node, "url", rewriteDocTarget(node.url, "html"));
  },
  image(node, ctx) {
    ctx.setProperty(node, "url", rewriteDocTarget(node.url, "html"));
  },
  definition(node, ctx) {
    ctx.setProperty(node, "url", rewriteDocTarget(node.url, "html"));
  },
});

export const docLinks: MdastPluginEntry = ({ source }: PluginFactoryContext) =>
  source.includes("](") || source.includes("]:") ? docLinksPlugin : null;

// Each docs page begins with an h1 that the Doc layout renders as the page
// title, so the article body drops it.
export const removeDocTitle = defineMdastPlugin({
  name: "remove-doc-title",
  before(root, ctx) {
    const first = root.children[0];
    if (first && first.type === "heading" && first.depth === 1) {
      ctx.removeChildAt(root, 0);
    }
  },
});
