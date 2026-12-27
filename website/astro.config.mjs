// @ts-check
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";

// Published to GitHub Pages as a *project* site:
//   https://tilianb.github.io/hidemyemail/
// `site` + `base` must match that URL; the Pages workflow builds from this dir.
// The home page is src/pages/index.astro; everything else is synced docs.
const SITE = "https://tilianb.github.io";
const BASE = "/hidemyemail";
const OG_IMAGE = `${SITE}${BASE}/assets/og.png`;

export default defineConfig({
  site: SITE,
  base: BASE,
  integrations: [
    starlight({
      title: "HideMyEmail",
      description:
        "Open-source email aliases that forward to your inbox. Use the hosted app or run it yourself on Cloudflare Workers and AWS SES.",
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
          href: "https://github.com/tilianb/hidemyemail",
        },
      ],
      // Source of truth lives in the repo root, not in website/. The sync step
      // copies it into src/content/docs/, so "edit this page" points back there.
      editLink: {
        baseUrl: "https://github.com/tilianb/hidemyemail/edit/main/",
      },
      sidebar: [
        { label: "Overview", slug: "overview" },
        {
          label: "Self-hosting",
          items: [
            { label: "Getting started", slug: "getting-started" },
            { label: "Deployment guide", slug: "deploy" },
            { label: "AWS SES setup", slug: "aws-ses-setup" },
            { label: "Cloudflare Email setup", slug: "cloudflare-email" },
            { label: "Configuration", slug: "configuration" },
            { label: "API", slug: "api" },
            { label: "Troubleshooting", slug: "troubleshooting" },
            { label: "Security notes", slug: "security" },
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
