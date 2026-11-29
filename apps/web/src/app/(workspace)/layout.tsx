import { Suspense, type ReactNode } from "react";
import { AppShell } from "../../components/app-shell";
import { LoadingBlock } from "../../components/ui";

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  // The shell reads the current path, which is only known at request time, so
  // it streams in behind a fallback instead of blocking the prerender.
  return (
    <Suspense
      fallback={
        <div className="p-8">
          <LoadingBlock />
        </div>
      }
    >
      <AppShell>{children}</AppShell>
    </Suspense>
  );
}
