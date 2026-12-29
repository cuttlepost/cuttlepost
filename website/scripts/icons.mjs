// Draws the cuttlefish once and writes every icon and mascot picture from it:
//
//   npm ci --prefix website && node website/scripts/icons.mjs
//
// Writes the favicon, the extension and iOS PNGs, the Android vectors and the landing page pictures.
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const WEBSITE = dirname(dirname(fileURLToPath(import.meta.url)));
const REPO = dirname(WEBSITE);
const IOS = join(REPO, "ios/HideMyEmail/Resources/Assets.xcassets/AppIcon.appiconset");
const ANDROID = join(REPO, "android/app/src/main/res/drawable");

const INK = "#1a1205";
const CREAM = "#fff8e6";
const BACKGROUND = "#0d0d0f";
const AMBER = { body: "#ffb300", fin: "#ffd566", flap: "#e09600" };
const DISGUISES = {
  bookshop: { body: "#5b7bd5", fin: "#9db4f0", flap: "#3f5db3", mark: "#4a68be", pattern: "stripes" },
  gym: { body: "#2fa58a", fin: "#7fd8c3", flap: "#1c7d68", mark: "#1f8770", pattern: "dots" },
  pizza: { body: "#d9574a", fin: "#f2a197", flap: "#b03c31", mark: "#c2463a", pattern: "checks" },
};

const fixed = (n) => String(+n.toFixed(2));

/** Wavy fin around the body. */
function fin(cx, cy, rx, ry, waves, height) {
  const points = [];
  for (let degrees = 0; degrees < 360; degrees += 3) {
    const a = (degrees * Math.PI) / 180;
    const wave = height * Math.sin(a * waves);
    points.push(`${fixed(cx + (rx + wave) * Math.cos(a))} ${fixed(cy + (ry + wave) * Math.sin(a))}`);
  }
  return `M${points.join("L")}Z`;
}

// The head, on a 100 by 100 grid. Used for icons.
const HEAD = {
  fin: fin(50, 46, 37, 35, 11, 2.2),
  body: "M50 12C68 12 80 30 80 52C80 70 68 78 50 78C32 78 20 70 20 52C20 30 32 12 50 12Z",
  flap: "M0 0H100V28L53 50Q50 51.5 47 50L0 28Z",
  arms: [30, 43.3, 56.7, 70].map((x) => `M${x} 74V86`).join(""),
  eyes: [36, 64].map((x) => `M${x - 10} 62a10 10 0 1 0 20 0a10 10 0 1 0-20 0Z`).join(""),
  pupils: [36, 64].map((x) => `M${x - 6} 60.5C${x - 5.5} 66.5 ${x - 1.5} 66.5 ${x} 62C${x + 1.5} 66.5 ${x + 5.5} 66.5 ${x + 6} 60.5`).join(""),
};

/** `simple` swaps the W-shaped pupils for dots, which survive at 16 pixels. */
function head({ simple = false } = {}) {
  const pupils = simple
    ? `<circle cx="37" cy="63" r="5.5" fill="${INK}"/><circle cx="63" cy="63" r="5.5" fill="${INK}"/>`
    : `<path d="${HEAD.pupils}" fill="none" stroke="${INK}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>`;
  return `<clipPath id="body"><path d="${HEAD.body}"/></clipPath>
  <path d="${HEAD.fin}" fill="${AMBER.fin}"/>
  <path d="${HEAD.arms}" stroke="${AMBER.body}" stroke-width="9" stroke-linecap="round"/>
  <path d="${HEAD.body}" fill="${AMBER.body}"/>
  <path d="${HEAD.flap}" fill="${AMBER.flap}" clip-path="url(#body)"/>
  <path d="${HEAD.eyes}" fill="${CREAM}"/>
  ${pupils}`;
}

const svg = (box, inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">\n  ${inner}\n</svg>\n`;
const rounded = (options) =>
  svg("0 0 100 100", `<rect width="100" height="100" rx="24" fill="${BACKGROUND}"/>\n  ${head(options)}`);
// iOS rounds the corners itself and refuses transparency.
const square = svg("0 0 100 100", `<rect width="100" height="100" fill="${BACKGROUND}"/>\n  <g transform="translate(4 5) scale(.92)">${head()}</g>`);

const BODY = "M100 8C136 8 166 52 166 104C166 146 140 176 100 176C60 176 34 146 34 104C34 52 64 8 100 8Z";
const PATTERNS = {
  stripes: (c) => Array.from({ length: 9 }, (_, i) => `<path d="M${20 + i * 20} 0h9v200h-9z" fill="${c}"/>`).join(""),
  dots: (c) => [[48, 88], [152, 88], [58, 114], [142, 114], [100, 122], [44, 138], [156, 138]]
    .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="7" fill="${c}"/>`).join(""),
  checks: (c) => Array.from({ length: 90 }, (_, i) => [i % 9, Math.floor(i / 9)]).filter(([x, y]) => (x + y) % 2)
    .map(([x, y]) => `<path d="M${24 + x * 18} ${y * 18}h18v18h-18z" fill="${c}"/>`).join(""),
};

/** The whole animal, holding a letter. */
function mascot({ body, fin: edge, flap, mark, pattern }) {
  const arms = [[64, -18], [82, -6], [100, 0], [118, 6], [136, 18]]
    .map(([x, d]) => `M${x} 180C${fixed(x + d * 0.3)} 200 ${x + d} 206 ${fixed(x + d * 1.2)} ${Math.abs(d) > 10 ? 214 : 204}`).join("");
  const pupil = (x) => `M${x - 12} 143C${x - 11} 155 ${x - 3} 155 ${x} 146C${x + 3} 155 ${x + 11} 155 ${x + 12} 143`;
  return svg("6 0 188 260", `<clipPath id="body"><path d="${BODY}"/></clipPath>
  <path d="${fin(100, 96, 80, 90, 15, 4)}" fill="${edge}"/>
  <path d="${arms}" fill="none" stroke="${body}" stroke-width="17" stroke-linecap="round"/>
  <path d="${BODY}" fill="${body}"/><ellipse cx="100" cy="158" rx="58" ry="34" fill="${body}"/>
  <g clip-path="url(#body)">${pattern ? PATTERNS[pattern](mark) : ""}<path d="M0-10H200V58L108 107Q100 111 92 107L0 58Z" fill="${flap}"/></g>
  <circle cx="74" cy="146" r="19" fill="${CREAM}"/><circle cx="126" cy="146" r="19" fill="${CREAM}"/>
  <path d="${pupil(74)}${pupil(126)}" fill="none" stroke="${INK}" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M93 166Q100 173 107 166" fill="none" stroke="${INK}" stroke-width="4.5" stroke-linecap="round"/>
  <rect x="67" y="210" width="66" height="44" rx="6" fill="${CREAM}" stroke="${BACKGROUND}" stroke-width="4"/>
  <path d="M70 214L100 236L130 214" fill="none" stroke="${BACKGROUND}" stroke-width="4" stroke-linejoin="round"/>
  <path d="M48 172C14 188 10 226 42 236C54 240 62 238 70 234M152 172C186 188 190 226 158 236C146 240 138 238 130 234" fill="none" stroke="${edge}" stroke-width="12" stroke-linecap="round"/>`);
}

const vector = (inner) => `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by website/scripts/icons.mjs. Do not edit by hand. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <group
        android:scaleX="0.72"
        android:scaleY="0.72"
        android:translateX="18"
        android:translateY="18.7">
${inner}
    </group>
</vector>
`;
const fill = (data, color, extra = "") => `        <path android:pathData="${data}" android:fillColor="${color}"${extra} />`;
const line = (data, color, width) =>
  `        <path android:pathData="${data}" android:strokeColor="${color}" android:strokeWidth="${width}" android:strokeLineCap="round" android:strokeLineJoin="round" />`;

const foreground = vector([
  fill(HEAD.fin, AMBER.fin), line(HEAD.arms, AMBER.body, 9), fill(HEAD.body, AMBER.body),
  `        <group>\n            <clip-path android:pathData="${HEAD.body}" />\n    ${fill(HEAD.flap, AMBER.flap)}\n        </group>`,
  fill(HEAD.eyes, CREAM), line(HEAD.pupils, INK, 3.6),
].join("\n"));
// Themed icons get one colour, so the eyes are holes.
const monochrome = vector([
  line(HEAD.arms.replaceAll(" 74V", " 78V"), "#FFFFFF", 9), fill(HEAD.fin + HEAD.eyes, "#FFFFFF", ' android:fillType="evenOdd"'), line(HEAD.pupils, "#FFFFFF", 3.6),
].join("\n"));

const png = (source, size) => sharp(Buffer.from(source), { density: (72 * size) / 100 }).resize(size, size);

await writeFile(join(REPO, "dashboard/public/favicon.svg"), rounded());
for (const size of [16, 32, 48, 128]) {
  await png(rounded({ simple: size < 48 }), size).png().toFile(join(REPO, `extension/icons/icon-${size}.png`));
}
for (const name of await readdir(IOS)) {
  const size = Number(name.match(/^icon-(\d+)\.png$/)?.[1]);
  if (size) await png(square, size).removeAlpha().png().toFile(join(IOS, name));
}
await writeFile(join(ANDROID, "ic_launcher_foreground.xml"), foreground);
await writeFile(join(ANDROID, "ic_launcher_monochrome.xml"), monochrome);
const pictures = join(WEBSITE, "src/assets/mascot");
await mkdir(pictures, { recursive: true });
await writeFile(join(pictures, "cuttlefish.svg"), mascot(AMBER));
for (const [name, look] of Object.entries(DISGUISES)) await writeFile(join(pictures, `${name}.svg`), mascot(look));
