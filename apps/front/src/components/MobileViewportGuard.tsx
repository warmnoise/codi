import { useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import NeoButton from "./NeoButton";

const MOBILE_MAX_WIDTH_PX = 540;
const MOBILE_MEDIA_QUERY = `(max-width: ${MOBILE_MAX_WIDTH_PX}px)`;

const GALAXY_S25_VIEWPORT = {
  name: "Samsung Galaxy S25",
  width: 360,
  height: 780,
} as const;

const S25_WINDOW_NAME = "pinocchio_galaxy_s25_view";

function subscribeViewport(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  const mediaQuery = window.matchMedia(MOBILE_MEDIA_QUERY);
  const handleChange = () => onStoreChange();

  mediaQuery.addEventListener("change", handleChange);
  window.addEventListener("resize", handleChange);

  return () => {
    mediaQuery.removeEventListener("change", handleChange);
    window.removeEventListener("resize", handleChange);
  };
}

function getViewportWidthSnapshot(): number {
  if (typeof window === "undefined") {
    return GALAXY_S25_VIEWPORT.width;
  }
  return window.innerWidth;
}

function getServerViewportWidthSnapshot(): number {
  return GALAXY_S25_VIEWPORT.width;
}

function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } })
      .userAgentData?.platform ??
    navigator.platform ??
    navigator.userAgent;
  return /mac|iphone|ipad|ipod/i.test(platform);
}

function openGalaxyS25Popup(): Window | null {
  const left = Math.max(
    0,
    Math.round(window.screenX + (window.outerWidth - GALAXY_S25_VIEWPORT.width) / 2),
  );
  const top = Math.max(
    0,
    Math.round(window.screenY + (window.outerHeight - GALAXY_S25_VIEWPORT.height) / 2),
  );

  const features = [
    "popup=yes",
    `width=${GALAXY_S25_VIEWPORT.width}`,
    `height=${GALAXY_S25_VIEWPORT.height}`,
    `left=${left}`,
    `top=${top}`,
    "resizable=yes",
    "scrollbars=yes",
  ].join(",");

  const popup = window.open(window.location.href, S25_WINDOW_NAME, features);
  if (popup) {
    try {
      popup.resizeTo(GALAXY_S25_VIEWPORT.width, GALAXY_S25_VIEWPORT.height);
    } catch {
      // Algunos navegadores ignoran resizeTo por políticas de ventana
    }
    popup.focus();
  }
  return popup;
}

function DesktopBlockScreen({ viewportWidth }: { viewportWidth: number }) {
  const [popupFeedback, setPopupFeedback] = useState<"opened" | "blocked" | null>(
    null,
  );
  const isMac = isMacPlatform();

  function handleOpenS25Window() {
    const popup = openGalaxyS25Popup();
    setPopupFeedback(popup ? "opened" : "blocked");
  }

  return (
    <main className="min-h-dvh w-full bg-surface text-black px-6 py-10 flex items-center justify-center">
      <div className="w-full max-w-md flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <span className="bg-yellow-neo neo-border-sm px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-wide">
            Pinocchio-R · Móvil
          </span>
        </div>

        <section
          aria-labelledby="desktop-blocked-title"
          className="bg-white neo-border overflow-hidden"
        >
          <div className="bg-pink-neo border-b-3 border-black px-5 py-3 flex items-center justify-between gap-2">
            <span className="font-mono text-xs font-bold uppercase tracking-wide">
              Acceso desktop deshabilitado
            </span>
            <span className="font-mono text-[11px] font-bold">
              {viewportWidth}px
            </span>
          </div>

          <div className="p-5 flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <h1
                id="desktop-blocked-title"
                className="text-3xl font-bold tracking-tight leading-tight"
              >
                Esta app es exclusiva para celular
              </h1>
              <p className="text-sm font-medium leading-relaxed text-black-soft">
                El sitio &ldquo;desktop&rdquo; no está habilitado, favor de probar en
                celular o en modo desarrollador en celular.
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <NeoButton
                onClick={handleOpenS25Window}
                className="w-full bg-yellow-neo py-3.5 px-4 font-mono text-xs font-bold uppercase tracking-wide focus-visible:outline-3 focus-visible:outline-black focus-visible:outline-offset-2"
              >
                Abrir vista {GALAXY_S25_VIEWPORT.name} ({GALAXY_S25_VIEWPORT.width}×
                {GALAXY_S25_VIEWPORT.height})
              </NeoButton>
              <p className="font-mono text-[11px] text-black/70 text-center">
                Abre esta misma URL en una ventana tamaño Galaxy S25
              </p>
            </div>

            {popupFeedback === "blocked" && (
              <div
                role="alert"
                className="bg-pink-neo neo-border-sm px-3.5 py-2.5 font-mono text-xs font-bold leading-snug"
              >
                Tu navegador bloqueó la ventana emergente. Permite popups para este
                sitio o activa el modo móvil en DevTools abajo.
              </div>
            )}

            {popupFeedback === "opened" && (
              <div
                role="status"
                className="bg-blue-neo neo-border-sm px-3.5 py-2.5 font-mono text-xs font-bold leading-snug"
              >
                Ventana Galaxy S25 abierta. Si tu navegador la abrió en una pestaña
                completa, usa el atajo de DevTools de abajo.
              </div>
            )}

            <div className="bg-surface neo-border-sm p-3.5 flex flex-col gap-2">
              <span className="font-mono text-[11px] font-bold uppercase tracking-wide text-black/80">
                O abre DevTools en modo celular:
              </span>
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] font-bold">
                <kbd className="bg-white neo-border-sm px-2 py-0.5">
                  {isMac ? "⌘ + ⌥ + I" : "F12"}
                </kbd>
                <span>luego</span>
                <kbd className="bg-white neo-border-sm px-2 py-0.5">
                  {isMac ? "⌘ + Shift + M" : "Ctrl + Shift + M"}
                </kbd>
              </div>
              <span className="font-mono text-[10px] text-black/65">
                Ancho actual: {viewportWidth}px · Máx. permitido: {MOBILE_MAX_WIDTH_PX}
                px
              </span>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}

export function MobileViewportGuard({ children }: { children: ReactNode }) {
  const viewportWidth = useSyncExternalStore(
    subscribeViewport,
    getViewportWidthSnapshot,
    getServerViewportWidthSnapshot,
  );

  if (viewportWidth > MOBILE_MAX_WIDTH_PX) {
    return <DesktopBlockScreen viewportWidth={viewportWidth} />;
  }

  return <>{children}</>;
}

export default MobileViewportGuard;
