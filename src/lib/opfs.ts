// La vidéo source reste sur le PC, dans le stockage privé du navigateur (OPFS).
// Si l'écriture échoue (Safari avant la version 26, stockage plein), le fichier reste en mémoire
// jusqu'au rechargement de la page.
const memory = new Map<string, File>();

const directory = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("sources", { create: true });

export async function saveSource(key: string, file: Blob): Promise<void> {
  memory.delete(key);
  try {
    await navigator.storage.persist?.();
    const handle = await (await directory()).getFileHandle(key, { create: true });
    const writable = await handle.createWritable();
    await file.stream().pipeTo(writable);
  } catch (error) {
    console.warn("Mise en cache impossible", error);
    memory.set(key, file instanceof File ? file : new File([file], key, { type: file.type }));
  }
}

export async function loadSource(key: string): Promise<File | null> {
  const kept = memory.get(key);
  if (kept) return kept;
  try {
    const file = await (await (await directory()).getFileHandle(key)).getFile();
    return file.size ? file : null;
  } catch {
    return null;
  }
}

export async function removeSources(prefix: string): Promise<void> {
  for (const key of memory.keys()) if (key.startsWith(prefix)) memory.delete(key);
  try {
    const dir = await directory();
    const names: string[] = [];
    for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) {
      if (name.startsWith(prefix)) names.push(name);
    }
    await Promise.all(names.map((name) => dir.removeEntry(name)));
  } catch {
    // rien à supprimer
  }
}
