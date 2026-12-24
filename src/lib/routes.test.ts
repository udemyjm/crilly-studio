import { describe, expect, it } from "vitest";
import { loginErrorMessage } from "./auth-errors";
import { redirectFor } from "./routes";

describe("redirectFor", () => {
  it("protège toutes les pages sauf la connexion", () => {
    expect(redirectFor("/", false)).toBe("/login");
    expect(redirectFor("/projects/1", false)).toBe("/login");
    expect(redirectFor("/login", false)).toBeNull();
  });
  it("renvoie un utilisateur connecté vers l'accueil", () => {
    expect(redirectFor("/login", true)).toBe("/");
    expect(redirectFor("/", true)).toBeNull();
  });
});

describe("loginErrorMessage", () => {
  it("ne laisse jamais un code inconnu sans message", () => {
    expect(loginErrorMessage(undefined)).toContain("Connexion impossible");
    expect(loginErrorMessage("invalid_credentials")).toContain("incorrect");
  });
});
