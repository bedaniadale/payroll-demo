/** Staff portraits, named after the employee id. Sources are listed in CREDITS.md. */
const files = import.meta.glob<string>('../assets/people/*.webp', { eager: true, query: '?url', import: 'default' });

export const PHOTOS: Record<string, string> = Object.fromEntries(
  Object.entries(files).map(([path, url]) => [path.replace(/^.*\/(.+)\.webp$/, '$1'), url]),
);
