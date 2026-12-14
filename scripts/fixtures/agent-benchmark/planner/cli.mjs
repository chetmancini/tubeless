import { plan } from "./plan.mjs";
let source = "";
for await (const chunk of process.stdin) source += chunk;
console.log(JSON.stringify(plan(JSON.parse(source))));
