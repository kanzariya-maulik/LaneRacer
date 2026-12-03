// Render every logo SVG to a sharp RGBA PNG (the livery decals) with Chrome's SVG renderer, which handles
// clip paths, gradients, even-odd holes and text that Blender's importer drops.
// Ported from downforce-web. Usage: node scripts/cars/render_logos.mjs [svgDir] [outDir] [widthPx]
// playwright-core is not a LanRace dependency: point PLAYWRIGHT at an installed copy, e.g.
// PLAYWRIGHT=/path/to/downforce-web/node_modules/playwright-core/index.mjs
// Each SVG is loaded as an <img> (scripts inside an SVG never run there) on a transparent page.
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright-core");
const src = process.argv[2] ?? "scripts/cars/logos";
const out = process.argv[3] ?? "scripts/cars/logos/png";
const width = Number(process.argv[4] ?? 2048);
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width, height: width }, deviceScaleFactor: 1 });
for (const f of readdirSync(src).filter((n) => n.endsWith(".svg")).sort()) {
  const data = `data:image/svg+xml;base64,${readFileSync(join(src, f)).toString("base64")}`;
  await page.setContent(`<html><body style="margin:0;background:transparent"><img id="i" src="${data}"></body></html>`);
  const ok = await page.evaluate(async (w) => {
    const img = document.getElementById("i");
    await img.decode().catch(() => {});
    if (!img.naturalWidth || !img.naturalHeight) return null;
    const ratio = img.naturalHeight / img.naturalWidth;
    img.style.width = `${w}px`;
    img.style.height = `${Math.round(w * ratio)}px`;
    img.style.display = "block";
    return [w, Math.round(w * ratio)];
  }, width);
  if (!ok) { console.log("LOGO_FAIL", f); continue; }
  await page.setViewportSize({ width: ok[0], height: Math.max(ok[1], 1) });
  const name = basename(f, ".svg") + ".png";
  await page.locator("#i").screenshot({ path: join(out, name), omitBackground: true });
  console.log("LOGO", name, ok.join("x"));
}
await browser.close();
