/**
 * Image — display images from base64, URL, or local filesystem paths.
 *
 * Source detection from the `src` prop:
 *   - `data:`            → base64 / data URI (used as-is)
 *   - `http(s)://`       → external URL (used as-is)
 *   - `asset://`, `blob:`, `file://` → used as-is
 *   - absolute filesystem path (`/Users/...`, `~/...`, `C:\...`) → routed
 *                          through Tauri's `convertFileSrc` so the webview
 *                          can load it via the asset protocol.
 *   - anything else      → passthrough (webroot-relative URL, e.g. Vite
 *                          public assets like `/logo.png`).
 */

import { useEffect, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { ImageOff } from "lucide-react";

type ImageSourceKind = "base64" | "url" | "local" | "passthrough";

interface ImageProps {
  src: string;
  alt?: string;
  caption?: string;
  width?: number | string;
  height?: number | string;
  fit?: "cover" | "contain" | "fill" | "none" | "scale-down";
  align?: "left" | "center" | "right";
  rounded?: boolean;
}

// Common filesystem-root prefixes. Only paths under these roots are treated
// as local files and run through convertFileSrc. This keeps webroot URLs
// like `/haptic-loading-sm.png` from being misrouted to the asset protocol.
const FILESYSTEM_ROOTS = /^\/(?:Users|home|var|tmp|opt|usr|Library|Applications|System|Volumes|private|mnt|media|etc|srv|root)\//;

function classifySrc(src: string): ImageSourceKind {
  if (/^data:/i.test(src)) return "base64";
  if (/^https?:\/\//i.test(src)) return "url";
  if (/^(asset|blob|file):/i.test(src)) return "passthrough";
  if (/^[A-Za-z]:[\\/]/.test(src)) return "local";  // Windows drive letter
  if (/^~[/\\]/.test(src)) return "local";          // Home-relative
  if (FILESYSTEM_ROOTS.test(src)) return "local";
  return "passthrough";
}

function resolveSrc(src: string, kind: ImageSourceKind): string {
  if (kind === "local") {
    try {
      return convertFileSrc(src);
    } catch {
      return src;
    }
  }
  return src;
}

const DEFAULT_WIDTH = 540;

export function Image({
  src,
  alt = "",
  caption,
  width,
  height,
  fit = "contain",
  align = "center",
  rounded = true,
}: ImageProps) {
  const kind = classifySrc(src);
  const [resolved, setResolved] = useState(() => resolveSrc(src, kind));
  const [errored, setErrored] = useState(false);

  // Default to 540px width unless an explicit width is given. If only
  // `height` is specified, leave width unset so the image preserves
  // aspect ratio against the explicit height.
  const resolvedWidth = width ?? (height === undefined ? DEFAULT_WIDTH : undefined);

  useEffect(() => {
    setErrored(false);
    setResolved(resolveSrc(src, classifySrc(src)));
  }, [src]);

  const wrapperAlign =
    align === "left" ? "mr-auto"
    : align === "right" ? "ml-auto"
    : "mx-auto";

  if (errored) {
    return (
      <figure className={`my-3 flex max-w-full flex-col gap-1 ${wrapperAlign}`}>
        <div
          className={`flex items-center gap-2 border border-dashed border-[var(--content-error)]/40 bg-[var(--content-error)]/5 p-4 text-xs text-[var(--content-error)] ${rounded ? "rounded-lg" : ""}`}
        >
          <ImageOff className="h-4 w-4 shrink-0" />
          <div className="min-w-0">
            <p className="font-medium">Image failed to load</p>
            <p className="mt-0.5 truncate font-mono text-[10px] opacity-80">
              {src}
            </p>
          </div>
        </div>
        {caption && (
          <figcaption className="text-center text-xs text-[var(--content-fg-muted)]">
            {caption}
          </figcaption>
        )}
      </figure>
    );
  }

  return (
    <figure className={`my-3 flex max-w-full flex-col gap-1 ${wrapperAlign}`}>
      <img
        src={resolved}
        alt={alt}
        loading="lazy"
        onError={() => setErrored(true)}
        style={{
          width: resolvedWidth ?? undefined,
          height: height ?? undefined,
          objectFit: fit,
          maxWidth: "100%",
        }}
        className={rounded ? "rounded-lg" : undefined}
      />
      {caption && (
        <figcaption className="text-center text-xs text-[var(--content-fg-muted)]">
          {caption}
        </figcaption>
      )}
    </figure>
  );
}
