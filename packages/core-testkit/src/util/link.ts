/** The `type` for `symlink` of a folder. Windows links are junctions, because a symbolic link needs Developer Mode or an elevated terminal. */
export function directoryLinkType(platform: NodeJS.Platform = process.platform): 'dir' | 'junction' {
  return platform === 'win32' ? 'junction' : 'dir';
}
