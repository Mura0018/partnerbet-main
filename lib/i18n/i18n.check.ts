// =====================================================================
//  LUG'AT TEKSHIRUVI — OFFLINE (`npm run test:i18n`, prebuild).
//   1) uz va ru kalit to'plamlari bir xilmi
//   2) kodda ishlatilgan har bir kalit (t("ns.key"), serverT(_, "ns.key"),
//      labelKey/captionKey: "ns.key") lug'atda (uz) bormi
//  Mos kelmasa exit 1 — build TO'XTAYDI. Dinamik kalitlar (t(`ns.${x}`))
//  statik tekshirilmaydi.
// =====================================================================
import * as fs from "node:fs";
import * as path from "node:path";
import { dictionaries } from "./dictionaries";

type Tree = { [k: string]: string | Tree };

function flatten(obj: Tree, prefix = "", out = new Set<string>()): Set<string> {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.add(key);
    else if (v && typeof v === "object") flatten(v as Tree, key, out);
  }
  return out;
}

const ROOT = process.cwd();
const SCAN_DIRS = ["app", "lib", "components"];
const SKIP = new Set(["node_modules", ".next", ".sign-check"]);

function walk(dir: string, files: string[] = []): string[] {
  if (!fs.existsSync(dir)) return files;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, files);
    else if (/\.(tsx?|jsx?)$/.test(e.name) && !/\.check\.ts$/.test(e.name) && !p.endsWith(path.join("i18n", "dictionaries.ts"))) files.push(p);
  }
  return files;
}

const PATTERNS = [
  /\bt\(\s*["']([a-zA-Z][\w]*\.[\w.]+)["']/g,
  /\bserverT\(\s*[^,()]+,\s*["']([a-zA-Z][\w]*\.[\w.]+)["']/g,
  /\b(?:labelKey|captionKey)\s*:\s*["']([a-zA-Z][\w]*\.[\w.]+)["']/g,
];

export function collectUsedKeys(): Map<string, string> {
  const used = new Map<string, string>(); // key -> birinchi fayl
  for (const d of SCAN_DIRS) {
    for (const f of walk(path.join(ROOT, d))) {
      const src = fs.readFileSync(f, "utf8");
      for (const re of PATTERNS) {
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(src))) if (!used.has(m[1])) used.set(m[1], path.relative(ROOT, f));
      }
    }
  }
  return used;
}

function run(): boolean {
  const uz = flatten(dictionaries.uz as unknown as Tree);
  const ru = flatten(dictionaries.ru as unknown as Tree);
  let ok = true;

  const onlyUz = [...uz].filter((k) => !ru.has(k));
  const onlyRu = [...ru].filter((k) => !uz.has(k));
  if (onlyUz.length || onlyRu.length) {
    ok = false;
    if (onlyUz.length) console.error(`[i18n-check] ru da YO'Q (${onlyUz.length}):`, onlyUz.slice(0, 50).join(", "));
    if (onlyRu.length) console.error(`[i18n-check] uz da YO'Q (${onlyRu.length}):`, onlyRu.slice(0, 50).join(", "));
  }

  const used = collectUsedKeys();
  const missing = [...used.entries()].filter(([k]) => !uz.has(k));
  if (missing.length) {
    ok = false;
    console.error(`[i18n-check] kodda ishlatilgan, lug'atda YO'Q (${missing.length}):`);
    for (const [k, f] of missing.slice(0, 80)) console.error(`  ${k}  (${f})`);
  }

  if (ok) console.log(`[i18n-check] Lug'at: OK (uz=${uz.size}, ru=${ru.size}, ishlatilgan=${used.size})`);
  return ok;
}

if (!run()) process.exit(1);
