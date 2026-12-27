// Where the site is published. The Pages workflow passes the address set in
// GitHub (SITE_URL), so adding a custom domain there needs no change here.
const url = new URL(process.env.SITE_URL || "https://tilianb.github.io/hidemyemail/");

export const SITE = `https://${url.host}`;
/** Path prefix without a trailing slash: "" on a custom domain. */
export const BASE = url.pathname.replace(/\/+$/, "");
