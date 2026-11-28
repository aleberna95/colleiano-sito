import type { Metadata } from "next";

// Layout delle pagine OAuth: niente service worker, niente manifest del gestionale, niente indicizzazione.
export const metadata: Metadata = { title: "Collega Claude", robots: { index: false, follow: false } };

export default function OAuthLayout({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-dvh items-center justify-center bg-colleiano-surface p-4">{children}</div>;
}
