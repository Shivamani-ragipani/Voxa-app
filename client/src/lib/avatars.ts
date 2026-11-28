// Bundled profile icons. The image files ship inside the app (public/avatars);
// a user's choice is stored only as a short reference like "avatar:a5" —
// the image itself is never uploaded or stored in the database.
export const AVATAR_IDS = ["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9"] as const;
export function avatarSrc(photo?: string): string | undefined {
  if (!photo) return undefined;
  if (photo.startsWith("avatar:")) return `/avatars/${photo.slice(7)}.webp`;
  return photo;
}
export function isBundledAvatar(photo?: string): boolean { return !!photo && photo.startsWith("avatar:"); }
