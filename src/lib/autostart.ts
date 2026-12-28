// Projet à générer dès l'ouverture : « Générer les clips » a été cliqué sur la page d'accueil.
let pending: string | null = null;

export const requestStart = (projectId: string) => {
  pending = projectId;
};

export function takeStart(projectId: string): boolean {
  if (pending !== projectId) return false;
  pending = null;
  return true;
}
