/**
 * A trip page depends on its id, which no build can know: it renders on request. The Header's
 * usePathname() would otherwise block the prerender (Next.js 16, cacheComponents).
 */
export const instant = false;

export default function TripLayout({ children }: { children: React.ReactNode }) {
  return children;
}
