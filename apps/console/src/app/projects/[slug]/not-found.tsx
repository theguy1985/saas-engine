import Link from "next/link";
import { ArrowLeft, FolderKanban } from "lucide-react";

export default function ProjectNotFound() {
  return (
    <div className="mx-auto max-w-lg rounded-lg border border-[var(--border)] bg-[var(--card)] p-6 text-center">
      <FolderKanban className="mx-auto h-8 w-8 text-[var(--muted-foreground)]" aria-hidden="true" />
      <h1 className="mt-3 text-xl font-bold tracking-tight">Project not found</h1>
      <p className="mt-2 text-sm text-[var(--muted-foreground)]">
        This project does not exist in your active organization, or you do not have permission to
        view it.
      </p>
      <div className="mt-4">
        <Link
          href="/projects"
          className="inline-flex items-center gap-1.5 rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-foreground)] hover:opacity-90"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to projects</span>
        </Link>
      </div>
    </div>
  );
}
