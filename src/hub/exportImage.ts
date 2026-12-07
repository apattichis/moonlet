/**
 * Share cards as PNG files, drawn entirely on this computer: the card's markup
 * goes into an SVG with the page's styles and fonts inlined, and the browser
 * rasterizes that at full size. No library and no upload.
 */
import { SPRITE } from "./sprite";

let styles: Promise<string> | null = null;

const dataUrl = (blob: Blob) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => fail(r.error);
    r.readAsDataURL(blob);
  });

/** Font files referenced by a rule, swapped for inline copies (an SVG image can't load files). */
async function inlineFonts(css: string, base: string) {
  for (const [, url] of css.matchAll(/url\(["']?([^"')]+)["']?\)/g)) {
    if (url.startsWith("data:")) continue;
    const res = await fetch(new URL(url, base));
    css = css.replace(url, await dataUrl(await res.blob()));
  }
  return css;
}

/** The page's styles, fonts included, read once. */
function pageStyles(): Promise<string> {
  styles ??= (async () => {
    const parts: string[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      for (const rule of Array.from(sheet.cssRules)) {
        parts.push(rule instanceof CSSFontFaceRule ? await inlineFonts(rule.cssText, sheet.href ?? location.href) : rule.cssText);
      }
    }
    // A still picture, everything at rest, and edge to edge: a posted image brings its own corners.
    parts.push("*,*::before,*::after{animation:none!important;transition:none!important}.card{border-radius:0!important}");
    return parts.join("\n");
  })();
  return styles;
}

const images = new Map<string, Promise<string>>();

/** Pictures in the card (Wrapped's moonlet), swapped for inline copies like the fonts. */
async function inlineImages(host: HTMLElement) {
  await Promise.all(
    Array.from(host.querySelectorAll("img")).map(async (img) => {
      const src = img.getAttribute("src");
      if (!src || src.startsWith("data:")) return;
      let copy = images.get(src);
      if (!copy) {
        copy = fetch(new URL(src, location.href)).then((r) => r.blob()).then(dataUrl);
        images.set(src, copy);
      }
      img.setAttribute("src", await copy);
    }),
  );
}

/** Render `html` (a card `width` × `height` CSS px) as a PNG `scale` times larger. */
export async function renderPng(html: string, width: number, height: number, scale: number): Promise<Blob> {
  const host = document.createElement("div");
  // Scaled by the card itself, not by a viewBox: WebKit (a Mac's WebView) draws a foreignObject at its own size
  // whatever the viewBox says, which left the card a third of the picture in its corner.
  host.style.cssText = `width:${width}px;height:${height}px;transform:scale(${scale});transform-origin:0 0`;
  host.innerHTML = `<style>${await pageStyles()}</style><svg width="0" height="0" style="position:absolute" aria-hidden="true">${SPRITE}</svg>${html}`;
  await inlineImages(host);
  const xhtml = new XMLSerializer().serializeToString(host);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}"><foreignObject width="${width * scale}" height="${height * scale}">${xhtml}</foreignObject></svg>`;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  canvas.getContext("2d")!.drawImage(img, 0, 0);
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("The image couldn't be drawn"))), "image/png"));
}
