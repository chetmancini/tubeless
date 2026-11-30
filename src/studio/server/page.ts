import { STUDIO_MOUNT_META, STUDIO_ROOT_ID } from "../shared/page-shell.js";
import { PIPELINE_RUN_STUDIO_STYLE } from "./page-style.js";

export interface StudioPage {
  readonly csp: string;
  html(mount: string): string;
}

async function sha256Base64(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function studioDocument(script: string): string {
  return (
    String.raw`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light" />
  <title>Tubeless — Studio</title>
  <style>` +
    PIPELINE_RUN_STUDIO_STYLE +
    String.raw`</style>
</head>
<body>
  <div id="${STUDIO_ROOT_ID}"></div>
  <script type="module">` +
    script +
    String.raw`</script>
</body>
</html>`
  );
}

/** Build the page from the compiled client. Only a validated, nonsecret mount enters the HTML. */
export async function createStudioPage(script: string): Promise<StudioPage> {
  const [styleHash, scriptHash] = await Promise.all([
    sha256Base64(PIPELINE_RUN_STUDIO_STYLE),
    sha256Base64(script),
  ]);
  const csp = `default-src 'none'; style-src 'sha256-${styleHash}'; script-src 'sha256-${scriptHash}'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
  const document = studioDocument(script);
  return {
    csp,
    html(mount) {
      const escaped = mount
        .replaceAll("&", "&amp;")
        .replaceAll('"', "&quot;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");
      return document.replace(
        '<meta charset="utf-8" />',
        `<meta charset="utf-8" /><meta name="${STUDIO_MOUNT_META}" content="${escaped}" />`
      );
    },
  };
}
