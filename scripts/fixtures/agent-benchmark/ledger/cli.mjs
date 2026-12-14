import { readFileSync } from "node:fs";
import { reconcile } from "./reconcile.mjs";
const sources = process.argv.slice(2).map((file) => readFileSync(file, "utf8"));
console.log(JSON.stringify(reconcile(sources)));
