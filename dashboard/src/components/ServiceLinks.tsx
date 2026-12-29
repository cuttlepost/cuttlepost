import { contactHref, safeHttpUrl } from "../lib/links";

export interface ServiceInfo {
  terms_url?: string;
  privacy_url?: string;
  contact_url?: string;
  support_email?: string;
}

/** Operator links. Renders nothing on instances that have not set any. */
export function ServiceLinks({ info }: { info: ServiceInfo }) {
  const links = [
    { label: "Terms", href: safeHttpUrl(info.terms_url) },
    { label: "Privacy", href: safeHttpUrl(info.privacy_url) },
    { label: "Contact", href: contactHref(info) },
  ].filter((link): link is { label: string; href: string } => link.href !== null);
  if (links.length === 0) return null;

  return (
    <nav className="service-links" aria-label="About this service">
      {links.map(link => (
        <a key={link.label} href={link.href} {...(link.href.startsWith("mailto:") ? {} : { target: "_blank", rel: "noopener noreferrer" })}>
          {link.label}
        </a>
      ))}
    </nav>
  );
}

export function TermsNote({ info }: { info: ServiceInfo }) {
  const terms = safeHttpUrl(info.terms_url);
  const privacy = safeHttpUrl(info.privacy_url);
  if (!terms && !privacy) return null;
  const link = (href: string, label: string) => <a href={href} target="_blank" rel="noopener noreferrer">{label}</a>;
  return (
    <p className="muted-copy-sm">
      {terms
        ? <>By creating an account you agree to the {link(terms, "terms")}{privacy && <> and {link(privacy, "privacy policy")}</>}.</>
        : <>See the {link(privacy!, "privacy policy")} for how your data is handled.</>}
    </p>
  );
}
