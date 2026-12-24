// La vidéo source reste sur le PC, dans le stockage privé du navigateur (OPFS).

const directory = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("sources", { create: true });

export async function saveSource(key: string, file: Blob): Promise<boolean> {
  try {
    await navigator.storage.persist?.();
    const handle = await (await directory()).getFileHandle(key, { create: true });
    const writable = await handle.createWritable();
    await file.stream().pipeTo(writable);
    return true;
  } catch (error) {
    console.warn("Mise en cache impossible", error);
    return false;
  }
}

export async function loadSource(key: string): Promise<File | null> {
  try {
    const file = await (await (await directory()).getFileHandle(key)).getFile();
    return file.size ? file : null;
  } catch {
    return null;
  }
}

export async function removeSources(prefix: string): Promise<void> {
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
