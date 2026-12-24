export function redirectFor(pathname: string, signedIn: boolean): string | null {
  // Les routes API répondent elles-mêmes 401 en JSON.
  if (pathname.startsWith("/api/")) return null;
  if (pathname === "/login") return signedIn ? "/" : null;
  return signedIn ? null : "/login";
}
