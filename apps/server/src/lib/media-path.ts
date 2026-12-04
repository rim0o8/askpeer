/**
 * The single place that decides whether a request path names a /media/ asset.
 *
 * Decodes each segment and collapses repeated slashes exactly like Workers Static Assets,
 * so `/media/%61.webp`, `/%6Dedia/a.webp` and `//media//a.webp` all resolve to the asset the
 * asset server would serve. Returns the decoded path, or null when the path is not under
 * /media/ or decodes to a dot segment or separator that could leave it.
 */
export function mediaAssetPath(pathname: string): string | null {
  const decoded = pathname.split("/").map(segment => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  }).join("/").replace(/\/+/g, "/");
  if (!decoded.startsWith("/media/")) return null;
  const segments = decoded.slice(1).split("/");
  if (segments.some(s => s === "." || s === ".." || s.includes("\\") || s.includes("\0"))) return null;
  return decoded;
}

/** Re-encodes a decoded path for a URL, one segment at a time. */
export function encodeMediaPath(decoded: string): string {
  return decoded.split("/").map(encodeURIComponent).join("/");
}
