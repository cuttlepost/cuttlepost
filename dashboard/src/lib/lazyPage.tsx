import { lazy, Suspense, useState, type ComponentType } from "react";
import { Notice, Skeleton } from "../ui";

const RELOADED = "hme:reloaded-at";

/** After a deploy the old files are gone, so an open tab has to reload to get the new ones. Tries that once a minute at most. */
function reloadForNewVersion(): boolean {
  try {
    if (Date.now() - Number(sessionStorage.getItem(RELOADED) ?? 0) < 60_000) return false;
    sessionStorage.setItem(RELOADED, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

function LoadFailed() {
  return (
    <Notice
      tone="danger"
      title="This page didn't load"
      action={<button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Reload</button>}
    >
      Check your connection, then reload.
    </Notice>
  );
}

/** A page whose code is fetched when needed. Once `preload` has finished it renders without a loading state. */
export function lazyPage<P extends object>(load: () => Promise<ComponentType<P>>) {
  let ready: ComponentType<P> | null = null;
  const fetchPage = async () => (ready ??= await load());
  const Lazy = lazy(async () => {
    try {
      return { default: await fetchPage() };
    } catch {
      if (reloadForNewVersion()) await new Promise(() => {});
      return { default: LoadFailed as ComponentType<P> };
    }
  });

  function Page(props: P) {
    // Fixed for the life of this page: changing component would drop what was typed.
    const [Component] = useState<ComponentType<P>>(() => ready ?? (Lazy as unknown as ComponentType<P>));
    return (
      <Suspense fallback={<div className="stack" role="status" aria-label="Loading"><Skeleton height={32} /><Skeleton height={120} /></div>}>
        <Component {...props} />
      </Suspense>
    );
  }
  return Object.assign(Page, { preload: () => { fetchPage().catch(() => {}); } });
}
