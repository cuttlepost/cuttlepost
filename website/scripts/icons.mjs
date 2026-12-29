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
const IOS = join(REPO, "ios/Cuttlepost/Resources/Assets.xcassets/AppIcon.appiconset");
const ANDROID = join(REPO, "android/app/src/main/res/drawable");

const INK = "#1a1205";
const CREAM = "#fff8e6";
const BACKGROUND = "#0d0d0f";
const AMBER = { body: "#ffb300", fin: "#ffd566", flap: "#e09600" };
const DISGUISES = {
  bookshop: { body: "#5b7bd5", fin: "#9db4f0", flap: "#3f5db3", mark: "#86a1ec", pattern: "stripes" },
  gym: { body: "#2fa58a", fin: "#7fd8c3", flap: "#1c7d68", mark: "#62cbb3", pattern: "dots" },
  pizza: { body: "#d9574a", fin: "#f2a197", flap: "#b03c31", mark: "#ea8074", pattern: "checks" },
};

const fixed = (n) => String(+n.toFixed(2));

/** Wavy frill around the body. */
function frill(cx, cy, rx, ry, waves, height) {
  const points = [];
  for (let degrees = 0; degrees < 360; degrees += 3) {
    const a = (degrees * Math.PI) / 180;
    const wave = height * Math.sin(a * waves);
    points.push(`${fixed(cx + (rx + wave) * Math.cos(a))} ${fixed(cy + (ry + wave) * Math.sin(a))}`);
  }
  return `M${points.join("L")}Z`;
}

const EYES = [33.5, 66.5];
const eyes = (y) => EYES.map((x) => `M${x - 13} ${y}a13 13 0 1 0 26 0a13 13 0 1 0-26 0Z`).join("");
/** Cuttlefish pupils are shaped like a W. */
const pupils = (y, xs = EYES) => xs.map((x) => {
  const at = (dx, dy) => `${fixed(x + dx)} ${fixed(y + 0.5 + dy)}`;
  return `M${at(-7.5, -1.9)}C${at(-6.9, 5.7)} ${at(-1.9, 5.7)} ${at(0, 0)}C${at(1.9, 5.7)} ${at(6.9, 5.7)} ${at(7.5, -1.9)}`;
}).join("");

// Everything sits on a 100 by 100 grid.
const FRILL = frill(50, 42, 40, 36, 9, 2.6);
const BODY = "M50 10C70 10 82 28 82 50C82 58 80 65 76 70H24C20 65 18 58 18 50C18 28 30 10 50 10Z";
const flapTo = (edge, tip) => `M0 0H100V${edge}L53 ${tip}Q50 ${tip + 1.5} 47 ${tip}L0 ${edge}Z`;
const SWIM = {
  flap: flapTo(21, 42),
  arms: "M27 68C26 78 20 80 17 86M42 70C42 80 39 84 38 90M58 70C58 80 61 84 62 90M73 68C74 78 80 80 83 86",
  chin: "M29 60H71A8 8 0 0 1 71 76H29A8 8 0 0 1 29 60Z",
  smile: "M46 69Q50 73 54 69",
};
const PEEK = {
  flap: flapTo(15, 34),
  letter: "M15 62H85A7 7 0 0 1 92 69V88A7 7 0 0 1 85 95H15A7 7 0 0 1 8 88V69A7 7 0 0 1 15 62Z",
  fold: "M12 66L46 81Q50 83 54 81L88 66",
  arms: "M14 62V68M26 63V70M74 63V70M86 62V68",
};

const stroke = (d, color, width) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;

const PATTERNS = {
  stripes: (c) => [22, 34, 46, 58, 70].map((x) => `<path d="M${x} 0h6v80h-6z" fill="${c}"/>`).join(""),
  dots: (c) => [[36, 20], [50, 16], [64, 20], [28, 33], [43, 30], [57, 30], [72, 33], [50, 43]]
    .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.8" fill="${c}"/>`).join(""),
  checks: (c) => Array.from({ length: 80 }, (_, i) => [i % 8, Math.floor(i / 8)]).filter(([x, y]) => (x + y) % 2)
    .map(([x, y]) => `<path d="M${14 + x * 9} ${8 + y * 9}h9v9h-9z" fill="${c}"/>`).join(""),
};

/** Body, frill and flap, shared by every pose. */
function mantle({ body, fin, flap, mark, pattern }, flapPath, arms = "") {
  const skin = pattern ? PATTERNS[pattern](mark) : "";
  return `<clipPath id="body"><path d="${BODY}"/></clipPath>
  <path d="${FRILL}" fill="${fin}"/>${arms}
  <path d="${BODY}" fill="${body}"/>
  <g clip-path="url(#body)"><path d="${flapPath}" fill="${flap}"/>${skin}</g>`;
}

/** The whole animal. `simple` swaps the pupils for dots, which survive at 16 pixels. */
function swimming(look = AMBER, { simple = false, wink = false } = {}) {
  const pupil = simple
    ? EYES.map((x) => `<circle cx="${x}" cy="56" r="6.5" fill="${INK}"/>`).join("")
    : stroke(pupils(56, wink ? [EYES[0]] : EYES), INK, 4.7);
  const white = wink
    ? `<circle cx="33.5" cy="56" r="13" fill="${CREAM}"/>${stroke("M56 58Q66 47 76 58", INK, 5)}`
    : `<path d="${eyes(56)}" fill="${CREAM}"/>`;
  return `${mantle(look, SWIM.flap, stroke(SWIM.arms, look.body, 11.5))}
  <path d="${SWIM.chin}" fill="${look.body}"/>
  ${white}${pupil}${simple ? "" : stroke(SWIM.smile, INK, 3.4)}`;
}

/** The logo: peeking over a letter. The phone apps draw it again in Mascot.swift and Mascot.kt to animate it. */
const peeking = (look = AMBER) => `${mantle(look, PEEK.flap)}
  <path d="${eyes(45)}" fill="${CREAM}"/>${stroke(pupils(45), INK, 4.7)}
  <path d="${PEEK.letter}" fill="${CREAM}" stroke="${BACKGROUND}" stroke-width="4"/>
  ${stroke(PEEK.fold, BACKGROUND, 4)}${stroke(PEEK.arms, look.body, 10)}`;

/**
 * The animal with a class on every part that moves, for a page to put inline and animate with CSS.
 * It looks right without any. `id` keeps the clip paths of several on one page apart.
 * Poses: "letter" is the logo, "sitting" holds on to the edge of whatever is below it, "swimming" is the whole animal.
 */
function moving(id, pose, look = AMBER) {
  const part = (name, inner, extra = "") => `<g class="m-${name}"${extra}>${inner}</g>`;
  const swims = pose === "swimming";
  const y = swims ? 56 : 45;
  const skin = look.pattern ? part("pattern", PATTERNS[look.pattern](look.mark)) : "";
  const face = EYES.map((x, i) => {
    const eye = `<circle cx="${x}" cy="${y}" r="13" fill="${CREAM}"/>${part("pupil", stroke(pupils(y, [x]), INK, 4.7))}`;
    const lid = `<circle cx="${x}" cy="${y}" r="13.4" fill="${look.body}"/>${stroke(`M${x - 8} ${y}Q${x} ${y + 7} ${x + 8} ${y}`, INK, 4.7)}`;
    return part("eye", eye) + part(`lid m-lid-${i ? "right" : "left"}`, lid, ' opacity="0"');
  }).join("");
  const limbs = swims ? stroke(SWIM.arms, look.body, 11.5).replace("<path", '<path class="m-limbs"') : "";
  const animal = `<clipPath id="${id}-body"><path d="${BODY}"/></clipPath>
  <path class="m-fin" d="${FRILL}" fill="${look.fin}"/>${limbs}
  <path class="m-skin" d="${BODY}" fill="${look.body}"/>
  <g clip-path="url(#${id}-body)"><path class="m-flap" d="${swims ? SWIM.flap : PEEK.flap}" fill="${look.flap}"/>${skin}</g>
  ${swims ? `<path class="m-skin" d="${SWIM.chin}" fill="${look.body}"/>` : ""}${face}${swims ? stroke(SWIM.smile, INK, 3.4) : ""}`;
  const arms = part("arms", stroke(PEEK.arms, look.body, 10));
  const inner = {
    swimming: () => part("all", animal),
    letter: () => `${animal}
  <path d="${PEEK.letter}" fill="${CREAM}" stroke="${BACKGROUND}" stroke-width="4"/>
  ${stroke(PEEK.fold, BACKGROUND, 4)}${arms}`,
    sitting: () => `<clipPath id="${id}-edge"><path d="M-20 -20H120V63H-20Z"/></clipPath>
  <g clip-path="url(#${id}-edge)">${part("rise", animal)}</g>${arms}`,
  }[pose]();
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 ${pose === "sitting" ? 70 : 100}" aria-hidden="true">\n  ${inner}\n</svg>\n`;
}

const svg = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">\n  ${inner}\n</svg>\n`;
const tile = (inner, { radius = 24, scale = 0.82 } = {}) => {
  const margin = fixed(50 - 50 * scale);
  return svg(`<rect width="100" height="100" rx="${radius}" fill="${BACKGROUND}"/>
  <g transform="translate(${margin} ${margin}) scale(${scale})">${inner}</g>`);
};
// iOS rounds the corners itself and refuses transparency.
const square = tile(peeking(), { radius: 0, scale: 0.82 });
const small = (size) => tile(swimming(AMBER, { simple: size < 48 }), { scale: 0.92 });

const vector = (inner) => `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by website/scripts/icons.mjs. Do not edit by hand. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <group
        android:scaleX="0.58"
        android:scaleY="0.58"
        android:translateX="25"
        android:translateY="25.6">
${inner}
    </group>
</vector>
`;
const fill = (data, color, extra = "") => `        <path android:pathData="${data}" android:fillColor="${color}"${extra} />`;
const line = (data, color, width) =>
  `        <path android:pathData="${data}" android:strokeColor="${color}" android:strokeWidth="${width}" android:strokeLineCap="round" android:strokeLineJoin="round" />`;

const foreground = vector([
  fill(FRILL, AMBER.fin), fill(BODY, AMBER.body),
  `        <group>\n            <clip-path android:pathData="${BODY}" />\n    ${fill(PEEK.flap, AMBER.flap)}\n        </group>`,
  fill(eyes(45), CREAM), line(pupils(45), INK, 4.7),
  fill(PEEK.letter, CREAM), line(PEEK.letter, BACKGROUND, 4), line(PEEK.fold, BACKGROUND, 4), line(PEEK.arms, AMBER.body, 10),
].join("\n"));
// Themed icons get one colour, so the eyes, the fold and the gap above the letter are holes.
const ABOVE_LETTER = "M0 0H100V57H0Z";
const monochrome = vector([
  `        <group>\n            <clip-path android:pathData="${ABOVE_LETTER}" />\n    ${fill(FRILL + eyes(45), "#FFFFFF", ' android:fillType="evenOdd"')}\n        </group>`,
  line(pupils(45), "#FFFFFF", 4.7),
  fill("M8 61L45 77.5Q50 80 55 77.5L92 61V88A7 7 0 0 1 85 95H15A7 7 0 0 1 8 88Z", "#FFFFFF"),
  fill("M20 61H80L52 73Q50 74 48 73Z", "#FFFFFF"),
].join("\n"));

const png = (source, size) => sharp(Buffer.from(source), { density: (72 * size) / 100 }).resize(size, size);

const write = async (file, data) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, data);
};

// Browser tabs and toolbars are too small for the letter, so they get the plain character.
await write(join(REPO, "dashboard/public/favicon.svg"), small(48));
for (const size of [16, 32, 48, 128]) {
  await png(size < 128 ? small(size) : tile(peeking()), size).png().toFile(join(REPO, `extension/icons/icon-${size}.png`));
}
for (const name of await readdir(IOS)) {
  const size = Number(name.match(/^icon-(\d+)\.png$/)?.[1]);
  if (size) await png(square, size).removeAlpha().png().toFile(join(IOS, name));
}
await write(join(ANDROID, "ic_launcher_foreground.xml"), foreground);
await write(join(ANDROID, "ic_launcher_monochrome.xml"), monochrome);
for (const folder of [join(WEBSITE, "src/assets/mascot"), join(REPO, "dashboard/src/assets")]) {
  await write(join(folder, "logo.svg"), svg(peeking()));
  await write(join(folder, "moving-letter.svg"), moving("letter", "letter"));
  await write(join(folder, "moving-sitting.svg"), moving("sitting", "sitting"));
}
await write(join(REPO, "dashboard/src/assets/wink.svg"), svg(`<g transform="rotate(-9 50 50)">${swimming(AMBER, { wink: true })}</g>`));
await write(join(WEBSITE, "src/assets/mascot/moving-swimming.svg"), moving("swimming", "swimming"));
for (const [name, look] of Object.entries(DISGUISES)) {
  await write(join(WEBSITE, `src/assets/mascot/${name}.svg`), moving(name, "swimming", look));
}
