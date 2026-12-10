import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_PROXY } from "../extension/background/proxy-config.js";

const source = fileURLToPath(new URL("../extension", import.meta.url));
const [address, output = "dist/faceitaura"] = process.argv.slice(2);
let proxy;
try {
  const url = new URL(address);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
    !url.pathname.replace(/\/+$/, "").endsWith("/faceit")) throw new Error();
  proxy = url.origin + url.pathname.replace(/\/+$/, "");
} catch {
  console.error("Usage: npm run package:extension -- https://your-server.example/faceit [new-output-folder]");
  process.exit(1);
}

const target = resolve(output);
const manifest = JSON.parse(await readFile(resolve(source, "manifest.json"), "utf8"));
const defaultHost = new URL(DEFAULT_PROXY).origin + "/*";
manifest.host_permissions = [...new Set([...manifest.host_permissions.filter(host => host !== defaultHost), new URL(proxy).origin + "/*"])];
await mkdir(dirname(target), { recursive: true });
try {
  await mkdir(target);
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.error("The output folder already exists. Pass the path to a new output folder.");
  process.exit(1);
}
await cp(source, target, { recursive: true });
await writeFile(resolve(target, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
await writeFile(resolve(target, "background/proxy-config.js"), "export const DEFAULT_PROXY = " + JSON.stringify(proxy) + ";\n");
console.log(target);
