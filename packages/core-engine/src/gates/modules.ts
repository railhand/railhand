function normalize(path: string): string {
  const clean = path.replace(/^\.\//, '').replace(/\/+$/, '');
  return clean === '' ? '.' : clean;
}

/**
 * The modules of the profile table that contain a changed file (AC-404.2). A file belongs to the module with the longest path that is its parent folder.
 * A file that is in no listed module belongs to the root module only when the table lists `.`. Else the result is an empty list, and so it is for an empty
 * diff: the caller must not guess a module.
 */
export function changedModulesOf(files: readonly string[], modules: readonly string[]): string[] {
  const known = modules.map(normalize);
  const nested = known.filter((module) => module !== '.');
  const found = new Set<string>();
  for (const file of files) {
    const owner = nested.filter((module) => file === module || file.startsWith(`${module}/`)).sort((a, b) => b.length - a.length)[0] ?? (known.includes('.') ? '.' : undefined);
    if (owner === undefined) return [];
    found.add(owner);
  }
  return [...found].sort();
}
