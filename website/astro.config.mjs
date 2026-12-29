// @ts-check
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import { BASE, SITE } from "./site.mjs";

// Published to GitHub Pages; site.mjs holds the address.
// The home page is src/pages/index.astro; everything else is synced docs.
const OG_IMAGE = `${SITE}${BASE}/assets/og.png`;

export default defineConfig({
  site: SITE,
  base: BASE || "/",
  // The README used to be published here.
  redirects: { "/overview": `${BASE}/getting-started/` },
  integrations: [
    starlight({
      title: "Cuttlepost",
      description:
        "Open-source email aliases that forward to your inbox. Use the hosted app, or run it yourself on Cloudflare Workers or Docker.",
      favicon: "/favicon.svg",
      customCss: ["./src/styles/fonts.css", "./src/styles/docs.css"],
      head: [
        { tag: "meta", attrs: { property: "og:image", content: OG_IMAGE } },
        { tag: "meta", attrs: { property: "og:image:width", content: "1200" } },
        { tag: "meta", attrs: { property: "og:image:height", content: "630" } },
        { tag: "meta", attrs: { name: "twitter:image", content: OG_IMAGE } },
      ],
      social: [
        {
          icon: "github",
          label: "GitHub",
          href: "https://github.com/cuttlepost/cuttlepost",
        },
      ],
      // Source of truth lives in the repo root, not in website/. The sync step
      // copies it into src/content/docs/, so "edit this page" points back there.
      editLink: {
        baseUrl: "https://github.com/cuttlepost/cuttlepost/edit/main/",
      },
      sidebar: [
        {
          label: "Self-hosting",
          items: [
            { label: "Getting started", slug: "getting-started" },
            { label: "Cloudflare deployment", slug: "deploy" },
            { label: "AWS SES setup", slug: "aws-ses-setup" },
            { label: "Mail providers", slug: "mail-providers" },
            { label: "Cloudflare Email setup", slug: "cloudflare-email" },
            { label: "Configuration", slug: "configuration" },
            { label: "API", slug: "api" },
            { label: "Troubleshooting", slug: "troubleshooting" },
            { label: "Security notes", slug: "security" },
          ],
        },
        {
          label: "Apps",
          items: [{ label: "Browser extension", slug: "browser-extension" }],
        },
        {
          label: "Hosted app",
          items: [
            { label: "Privacy policy", slug: "privacy" },
            { label: "Terms of service", slug: "terms" },
            { label: "Contact", link: "/contact/" },
          ],
        },
        {
          label: "Project",
          items: [
            { label: "Roadmap", slug: "roadmap" },
            { label: "Changelog", slug: "changelog" },
          ],
        },
      ],
    }),
  ],
});
