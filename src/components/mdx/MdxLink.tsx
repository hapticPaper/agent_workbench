import React, { createContext, useContext } from "react";
import { open as shellOpen } from "@tauri-apps/plugin-shell";

interface LinkPreviewCtx {
  openInModal: (url: string) => void;
}

const Ctx = createContext<LinkPreviewCtx | null>(null);

export function LinkPreviewProvider({
  openInModal,
  children,
}: {
  openInModal: (url: string) => void;
  children: React.ReactNode;
}) {
  return <Ctx.Provider value={{ openInModal }}>{children}</Ctx.Provider>;
}

const HTTP_RE = /^https?:\/\//i;
const SHELL_RE = /^(mailto:|tel:|sms:)/i;

export function MdxLink({
  href,
  children,
  onClick,
  ...rest
}: React.AnchorHTMLAttributes<HTMLAnchorElement>) {
  const ctx = useContext(Ctx);

  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented) return;
    if (!href) return;
    // In-document anchor links scroll naturally
    if (href.startsWith("#")) return;

    // Modifier-click on an external URL — open in the system browser
    // instead of the modal preview.
    const wantsExternal = e.metaKey || e.ctrlKey || e.shiftKey;

    if (HTTP_RE.test(href)) {
      e.preventDefault();
      if (ctx && !wantsExternal) {
        ctx.openInModal(href);
      } else {
        shellOpen(href).catch(() => {});
      }
      return;
    }

    if (SHELL_RE.test(href)) {
      e.preventDefault();
      shellOpen(href).catch(() => {});
      return;
    }

    // Unknown scheme / relative path — block navigation so the webview
    // doesn't replace the entire UI.
    e.preventDefault();
  };

  return (
    <a href={href} {...rest} onClick={handleClick}>
      {children}
    </a>
  );
}
