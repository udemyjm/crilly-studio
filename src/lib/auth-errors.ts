export function loginErrorMessage(code: string | undefined): string {
  switch (code) {
    case "invalid_credentials":
      return "Email ou mot de passe incorrect.";
    case "email_not_confirmed":
      return "Email non confirmé : confirme le compte dans Supabase.";
    case "over_request_rate_limit":
      return "Trop d'essais. Attends une minute puis réessaie.";
    default:
      return "Connexion impossible. Vérifie que le projet Supabase est actif.";
  }
}
