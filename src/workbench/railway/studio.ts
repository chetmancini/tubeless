import { createHash, timingSafeEqual } from "node:crypto";
import { stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { parseStudioPublicUrl, type StudioHosting } from "../../studio/server/hosting.js";

const passwordName = "TUBELESS_STUDIO_PASSWORD";

export async function readRailwayStudioSettings(publicUrl: string | undefined): Promise<{
  hosting: StudioHosting;
  port: number;
  filename: string;
}> {
  const password = process.env.TUBELESS_STUDIO_PASSWORD;
  // Pipeline modules and subprocesses inherit this environment.
  delete process.env.TUBELESS_STUDIO_PASSWORD;
  if (!password || !/^[0-9a-f]{64}$/.test(password)) {
    throw new Error(`Set ${passwordName} to 32 random bytes encoded as lowercase hex.`);
  }
  const domain = process.env.RAILWAY_PUBLIC_DOMAIN;
  const configured = publicUrl ?? process.env.TUBELESS_STUDIO_PUBLIC_URL;
  if (!configured && (!domain || !/^[a-z0-9.-]+$/i.test(domain))) {
    throw new Error("Generate a Railway service domain or pass --public-url.");
  }
  const url = parseStudioPublicUrl(configured ?? `https://${domain}`);
  if (url.mount) throw new Error("Railway Studio requires a root public URL.");

  const portText = process.env.PORT ?? "";
  const port = /^\d+$/.test(portText) ? Number(portText) : Number.NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("Set PORT to an integer from 1 to 65535.");
  }
  const mount = process.env.RAILWAY_VOLUME_MOUNT_PATH;
  if (!mount || !isAbsolute(mount) || !(await stat(mount).catch(() => undefined))?.isDirectory()) {
    throw new Error("Attach a Railway volume and set RAILWAY_VOLUME_MOUNT_PATH to its directory.");
  }

  const digest = (value: string) => createHash("sha256").update(value).digest();
  const expected = digest(Buffer.from(`admin:${password}`).toString("base64"));
  return {
    port,
    filename: join(mount, "runs.sqlite"),
    hosting: {
      ...url,
      kind: "railway",
      authenticates(request) {
        const credential = /^Basic ([a-z0-9+/]+=*)$/i.exec(
          request.headers.get("authorization") ?? ""
        );
        return credential !== null && timingSafeEqual(expected, digest(credential[1]));
      },
    },
  };
}
