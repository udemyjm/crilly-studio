export function redirectFor(pathname: string, signedIn: boolean): string | null {
  if (pathname === "/login") return signedIn ? "/" : null;
  return signedIn ? null : "/login";
}
