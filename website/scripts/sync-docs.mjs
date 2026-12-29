// Generates the Starlight content collection from the repository's own
// markdown, so docs/ and the changelog stay the single source of
// truth. Run automatically before `dev`/`build` (see package.json).
//
// For each source file it: strips the leading H1 (Starlight renders the title
// from frontmatter), injects a title, and rewrites repo-relative links — to
// in-site pages when the target is another synced doc, otherwise to GitHub
// (blob for files, raw for assets) so nothing 404s. Images under docs/assets/
// are copied into the site.
import { cp, mkdir, readFile, writeFile, copyFile, rm } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { BASE } from "../site.mjs";

const WEBSITE_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const REPO_ROOT = dirname(WEBSITE_DIR);
const OUT_DIR = join(WEBSITE_DIR, "src", "content", "docs");
const BLOB = "https://github.com/cuttlepost/cuttlepost/blob/main";
const RAW = "https://raw.githubusercontent.com/cuttlepost/cuttlepost/main";

// Images served by the site itself: repo-relative prefix/file -> public path.
const ASSETS_DIR = "docs/assets";
const FAVICON = "dashboard/public/favicon.svg";

// repo-relative source -> { slug, title }.
const PAGES = [
  { src: "docs/GETTING_STARTED.md", slug: "getting-started", title: "Getting started" },
  { src: "docs/DEPLOY.md", slug: "deploy", title: "Cloudflare deployment" },
  { src: "docs/AWS_SES_SETUP.md", slug: "aws-ses-setup", title: "AWS SES setup" },
  { src: "docs/MAIL_PROVIDERS.md", slug: "mail-providers", title: "Mail providers" },
  { src: "docs/CLOUDFLARE_EMAIL.md", slug: "cloudflare-email", title: "Cloudflare Email setup" },
  { src: "docs/CONFIGURATION.md", slug: "configuration", title: "Configuration" },
  { src: "docs/API.md", slug: "api", title: "API" },
  { src: "docs/TROUBLESHOOTING.md", slug: "troubleshooting", title: "Troubleshooting" },
  { src: "docs/SECURITY.md", slug: "security", title: "Security notes" },
  { src: "docs/BROWSER_EXTENSION.md", slug: "browser-extension", title: "Browser extension" },
  { src: "docs/PRIVACY.md", slug: "privacy", title: "Privacy policy" },
  { src: "docs/TERMS.md", slug: "terms", title: "Terms of service" },
  { src: "docs/ROADMAP.md", slug: "roadmap", title: "Roadmap" },
  { src: "CHANGELOG.md", slug: "changelog", title: "Changelog" },
];

const SLUG_BY_SRC = new Map(PAGES.map((p) => [p.src, p.slug]));

const isExternal = (t) => /^(https?:|mailto:|tel:|#|\/\/)/i.test(t);

function inSiteHref(slug, hash) {
  return `${BASE}/${slug}/${hash}`;
}

// Resolve a repo-relative target (from a file at `srcPath`) to a final URL.
function rewriteTarget(srcPath, target, asset) {
  if (!target || isExternal(target)) return target;
  const hashIndex = target.indexOf("#");
  const hash = hashIndex >= 0 ? target.slice(hashIndex) : "";
  const path = hashIndex >= 0 ? target.slice(0, hashIndex) : target;
  if (!path) return target; // pure anchor handled by isExternal already
  const resolved = posix.normalize(posix.join(posix.dirname(srcPath), path)).replace(/^\.\//, "");
  const slug = SLUG_BY_SRC.get(resolved);
  if (slug && !asset) return inSiteHref(slug, hash);
  if (asset && resolved.startsWith(`${ASSETS_DIR}/`)) return `${BASE}/assets/${resolved.slice(ASSETS_DIR.length + 1)}`;
  return asset ? `${RAW}/${resolved}` : `${BLOB}/${resolved}${hash}`;
}

function rewriteLinks(srcPath, content) {
  let out = content;
  // Markdown images: ![alt](target)
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt, t) => `![${alt}](${rewriteTarget(srcPath, t, true)})`);
  // Markdown links: [text](target) — negative lookbehind skips images.
  out = out.replace(/(?<!!)\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, text, t) => `[${text}](${rewriteTarget(srcPath, t, false)})`);
  // HTML attributes: src="..." (asset) and href="..." (link).
  out = out.replace(/\bsrc=("|')([^"']+)\1/g, (_m, q, t) => `src=${q}${rewriteTarget(srcPath, t, true)}${q}`);
  out = out.replace(/\bhref=("|')([^"']+)\1/g, (_m, q, t) => `href=${q}${rewriteTarget(srcPath, t, false)}${q}`);
  return out;
}

// Remove the first level-1 heading; its text becomes the title if none is set.
function stripFirstH1(content) {
  const lines = content.split("\n");
  const i = lines.findIndex((l) => /^#\s+\S/.test(l));
  if (i === -1) return { body: content, heading: null };
  const heading = lines[i].replace(/^#\s+/, "").trim();
  lines.splice(i, 1);
  if (lines[i] !== undefined && lines[i].trim() === "") lines.splice(i, 1);
  return { body: lines.join("\n"), heading };
}

// Right after a release the changelog's Unreleased section has nothing in it.
const dropEmptyUnreleased = (content) => content.replace(/^## \[Unreleased\]\s*(?=^## \[)/m, "");

const yamlString = (s) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

async function main() {
  await rm(OUT_DIR, { recursive: true, force: true });
  await mkdir(OUT_DIR, { recursive: true });

  for (const page of PAGES) {
    const raw = await readFile(join(REPO_ROOT, page.src), "utf8");
    const { body, heading } = stripFirstH1(raw);
    const rewritten = rewriteLinks(page.src, dropEmptyUnreleased(body)).trimStart();
    const title = page.title || heading || page.slug;
    // "Edit page" must point at the real source in the repo, not the generated
    // (git-ignored) file under src/content/docs/.
    const editUrl = `https://github.com/cuttlepost/cuttlepost/edit/main/${page.src}`;
    const frontmatter = `---\ntitle: ${yamlString(title)}\neditUrl: ${yamlString(editUrl)}\n---\n\n`;
    await writeFile(join(OUT_DIR, `${page.slug}.md`), frontmatter + rewritten + "\n");
    console.log(`synced ${page.src} -> ${page.slug}.md`);
  }

  // Brand favicon, reused from the dashboard.
  await mkdir(join(WEBSITE_DIR, "public"), { recursive: true });
  await copyFile(
    join(REPO_ROOT, FAVICON),
    join(WEBSITE_DIR, "public", "favicon.svg"),
  );
  console.log("copied favicon.svg");

  // docs/assets twice: to public/ for the synced pages and og:image, and to
  // src/ so the landing page can use Astro's image pipeline (resized, hashed).
  for (const target of [join("public", "assets"), join("src", "assets", "synced")]) {
    await rm(join(WEBSITE_DIR, target), { recursive: true, force: true });
    await cp(join(REPO_ROOT, ASSETS_DIR), join(WEBSITE_DIR, target), { recursive: true });
  }
  console.log("copied docs/assets");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
