import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "./auth";
import { Login } from "./pages/Login";
import { UnsavedCredentialsNotice } from "./components/UnsavedCredentialsNotice";
import { hasPasskeyHere, hasSignedInBefore } from "./lib/browser-state";
import { captureInvite, clearInvite } from "./lib/invite";
import { lazyPage } from "./lib/lazyPage";
import { prefetchTabs } from "./queries/resources";
import { friendlyError } from "./lib/errors";
import { api } from "./api";
import { keepPasskeyHint } from "./security/passkeySignIn";
import { Globe, Mail, Ban, BarChart3, LogOut, Send, Shield, Settings as SettingsIcon } from "lucide-react";
import { useToast } from "./ui";
import logo from "./assets/logo.svg";

const Aliases = lazyPage(() => import("./pages/Aliases").then(m => m.Aliases));
const Destinations = lazyPage(() => import("./pages/Destinations").then(m => m.Destinations));
const Domains = lazyPage(() => import("./pages/Domains").then(m => m.Domains));
const Blocks = lazyPage(() => import("./pages/Blocks").then(m => m.Blocks));
const Stats = lazyPage(() => import("./pages/Stats").then(m => m.Stats));
const Settings = lazyPage(() => import("./pages/Settings").then(m => m.Settings));
const Admin = lazyPage(() => import("./pages/Admin").then(m => m.Admin));
const Recover = lazyPage(() => import("./pages/Recover").then(m => m.Recover));
const AppAuth = lazyPage(() => import("./pages/AppAuth").then(m => m.AppAuth));
const PAGES = { aliases: Aliases, destinations: Destinations, domains: Domains, blocks: Blocks, stats: Stats, settings: Settings, admin: Admin };

type Tab = "domains" | "aliases" | "destinations" | "blocks" | "stats" | "settings" | "admin";
const TABS: Tab[] = ["aliases", "destinations", "domains", "blocks", "stats", "settings", "admin"];

function tabFromHash(isAdmin: boolean): Tab {
  const candidate = window.location.hash.slice(1);
  return TABS.includes(candidate as Tab) && (candidate !== "admin" || isAdmin)
    ? candidate as Tab
    : "aliases";
}

const standalonePage = () => ["/recover", "/app-auth"].includes(window.location.pathname);
// A returning browser is probably signed in, so fetch its page while the session is checked.
const returning = hasSignedInBefore();
if (returning && !standalonePage()) PAGES[tabFromHash(true)].preload();

// `overflow` items leave the mobile bottom tab bar (max 5 tabs) and surface
// as icon buttons in the mobile top bar instead. Desktop sidebar shows all.
type NavItem = { id: Tab; label: string; icon: typeof Globe; title: string; overflow?: boolean };
const BASE_NAV: NavItem[] = [
  { id: "aliases", label: "Aliases", icon: Mail, title: "Your aliases" },
  { id: "destinations", label: "Destinations", icon: Send, title: "The inboxes your mail goes to" },
  { id: "domains", label: "Domains", icon: Globe, title: "Your own subdomains" },
  { id: "blocks", label: "Rules", icon: Ban, title: "Block or allow senders" },
  { id: "stats", label: "Stats", icon: BarChart3, title: "Recent activity" },
  { id: "settings", label: "Settings", icon: SettingsIcon, title: "Account and security", overflow: true },
];

export function App() {
  const { authed, isAdmin, userName, accountId, setAuthed, loading } = useAuth();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>(() => tabFromHash(isAdmin));

  const { toast } = useToast();

  const navItems = isAdmin
    ? [...BASE_NAV, { id: "admin" as Tab, label: "Admin", icon: Shield, title: "Server administration", overflow: true }]
    : BASE_NAV;
  const overflowItems = navItems.filter(n => n.overflow);

  const navigate = (next: Tab) => {
    const allowed = next !== "admin" || isAdmin;
    const destination = allowed ? next : "aliases";
    if (window.location.hash !== `#${destination}`) window.location.hash = destination;
    else setTab(destination);
  };

  useEffect(() => {
    // Signed out, the hash may hold an invite or the page to open after sign-in.
    if (loading || !authed) return;
    const syncTab = () => {
      if (captureInvite()) {
        clearInvite();
        toast("You're already signed in, so the invite link wasn't used.", "info");
      }
      const next = tabFromHash(isAdmin);
      setTab(next);
      if (window.location.hash !== `#${next}`) history.replaceState(null, "", `#${next}`);
    };
    syncTab();
    window.addEventListener("hashchange", syncTab);
    return () => window.removeEventListener("hashchange", syncTab);
  }, [authed, isAdmin, loading, toast]);

  const label = navItems.find(n => n.id === tab)?.label;
  useEffect(() => {
    document.title = authed && label ? `${label} · Cuttlepost` : "Cuttlepost: private email aliases";
  }, [authed, label]);

  // Buttons inside a page can switch tabs and vanish with it. Put focus on the
  // new page so keyboard and screen reader users are not sent back to the top.
  const previousTab = useRef(tab);
  useEffect(() => {
    if (previousTab.current === tab) return;
    previousTab.current = tab;
    window.scrollTo(0, 0);
    if (document.activeElement === document.body) document.getElementById("main-content")?.focus();
  }, [tab]);

  // Give the open page a head start, then get the other tabs ready.
  useEffect(() => {
    if (!authed || accountId === null) return;
    const timer = window.setTimeout(() => {
      prefetchTabs(queryClient, accountId);
      for (const [name, page] of Object.entries(PAGES)) if (name !== "admin" || isAdmin) page.preload();
    }, 600);
    return () => window.clearTimeout(timer);
  }, [authed, accountId, isAdmin, queryClient]);

  const logout = async () => {
    try {
      const passkeyHere = hasPasskeyHere();
      await api.logout();
      keepPasskeyHint(passkeyHere);
      setAuthed(false);
    } catch (err) {
      toast(friendlyError(err, "Couldn't sign you out. Try again in a moment."), "error");
    }
  };

  // A new visitor gets the sign-in page at once, without waiting for the session check.
  if (loading && (returning || standalonePage())) {
    return (
      <div style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        minHeight: "100dvh",
        width: "100%",
        background: "#0a0a0f",
        color: "#f3f4f6",
        fontFamily: "var(--font-display)"
      }}>
        <div style={{
          fontSize: "24px",
          fontWeight: 700,
          marginBottom: "20px",
          letterSpacing: "-0.03em"
        }}>
          cuttle<span className="brand-redact" style={{ fontSize: "16px", padding: "1px 5px", verticalAlign: "middle" }}>post</span>
        </div>
        <div style={{
          width: "24px",
          height: "24px",
          border: "2px solid rgba(255, 179, 0, 0.1)",
          borderTop: "2px solid #ffb300",
          borderRadius: "50%",
          animation: "spin 1s linear infinite"
        }} />
        <style>{`
          @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
          }
        `}</style>
      </div>
    );
  }

  if (window.location.pathname === "/recover") return <Recover />;
  if (window.location.pathname === "/app-auth") return <AppAuth />;

  if (!authed) return <Login />;

  return (
    <div id="app-shell" style={{ display: "flex", width: "100%", minHeight: "100dvh" }}>
      <a
        className="skip-link"
        href="#main-content"
        onClick={event => {
          event.preventDefault();
          document.getElementById("main-content")?.focus();
        }}
      >
        Skip to main content
      </a>
      {/* Mobile-only top bar (hidden on desktop via CSS) */}
      <header className="mobile-topbar">
        <span className="sidebar-logo">
          <img src={logo} alt="" width="28" height="28" />
          cuttle<span className="brand-redact" style={{ fontSize: "0.85em", padding: "0 4px", verticalAlign: "middle" }}>post</span>
        </span>
        <div className="mobile-top-actions">
          {overflowItems.map(n => {
            const Icon = n.icon;
            return (
              <button
                key={n.id}
                className={`btn-ghost mobile-top-action${tab === n.id ? " active" : ""}`}
                onClick={() => navigate(n.id)}
                title={n.title}
                aria-label={n.label}
                aria-current={tab === n.id ? "page" : undefined}
              >
                <Icon size={18} />
              </button>
            );
          })}
          <button className="btn-ghost mobile-signout" onClick={logout} title="Sign out" aria-label="Sign out">
            <LogOut size={18} />
          </button>
        </div>
      </header>

      {/* Sidebar */}
      <aside className="sidebar">
        <div className="sidebar-brand">
          <span className="sidebar-logo">
            <img src={logo} alt="" width="28" height="28" />
            cuttle<span className="brand-redact" style={{ fontSize: "0.85em", padding: "0 4px", verticalAlign: "middle" }}>post</span>
          </span>
          <div className="sidebar-logo-sub">private email aliases</div>
        </div>

        <nav className="sidebar-nav" aria-label="Dashboard navigation">
          {navItems.map(n => {
            const Icon = n.icon;
            return (
              <button
                key={n.id}
                className={`nav-item${tab === n.id ? " active" : ""}${n.overflow ? " nav-overflow" : ""}`}
                onClick={() => navigate(n.id)}
                title={n.title}
                aria-current={tab === n.id ? "page" : undefined}
              >
                <span className="nav-icon">
                  <Icon size={16} />
                </span>
                <span className="nav-label">{n.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="user-chip" title={`Signed in as ${userName}`}>
            <span className="user-chip-dot" />
            <span style={{ minWidth: 0 }}>
              <span className="user-chip-role">{isAdmin ? "Admin" : "Signed in as"}</span>
              <span className="user-chip-name" style={{ display: "block" }}>{userName}</span>
            </span>
          </div>
          <button
            className="nav-item"
            onClick={logout}
            title="Sign out"
          >
            <span className="nav-icon">
              <LogOut size={16} />
            </span>
            <span className="nav-label">Sign out</span>
          </button>
        </div>
      </aside>

      {/* Main content */}
      <main id="main-content" className="page-main" tabIndex={-1}>
        <div className="page-content">
          <UnsavedCredentialsNotice onSettings={tab === "settings"} onOpenSettings={() => navigate("settings")} />
          {tab === "domains" && <Domains isAdmin={isAdmin} onNavigate={navigate} />}
          {tab === "aliases" && <Aliases isAdmin={isAdmin} onNavigate={navigate} />}
          {tab === "destinations" && <Destinations />}
          {tab === "blocks" && <Blocks />}
          {tab === "stats"  && <Stats />}
          {tab === "settings" && <Settings />}
          {tab === "admin" && isAdmin && <Admin />}
        </div>
      </main>
    </div>
  );
}
