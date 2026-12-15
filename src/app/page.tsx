import Link from "next/link";
import {
  BookMarked,
  Brain,
  CloudOff,
  FolderTree,
  Search,
  ShieldCheck,
} from "lucide-react";
import { Logo } from "@/components/logo";

const features = [
  {
    icon: FolderTree,
    title: "Notes that stay organised",
    body: "Write in Markdown with live preview. Nest notebooks like folders, add tags, pin what matters.",
  },
  {
    icon: Search,
    title: "Find anything instantly",
    body: "Full-text search across notes, bookmarks and cards, with typo tolerance and filters.",
  },
  {
    icon: Brain,
    title: "Remember what you learn",
    body: "Turn notes into flashcards with one line of syntax, then review them on a spaced-repetition schedule.",
  },
  {
    icon: CloudOff,
    title: "Works offline",
    body: "Install Nook as an app. Everything works without a connection and syncs when you are back online.",
  },
  {
    icon: BookMarked,
    title: "Save resources",
    body: "Keep articles, videos and docs alongside your notes, with tags and a reading list.",
  },
  {
    icon: ShieldCheck,
    title: "Your data, portable",
    body: "Export a full backup or your notes as Markdown files at any time. No lock-in.",
  },
];

export default function Home() {
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <Logo />
        <nav className="flex items-center gap-2 text-sm">
          <Link href="/login" className="rounded-lg px-3 py-2 font-medium text-muted hover:text-fg">
            Sign in
          </Link>
          <Link
            href="/register"
            className="rounded-lg bg-accent px-4 py-2 font-medium text-accent-fg shadow-sm hover:bg-accent-hover"
          >
            Get started
          </Link>
        </nav>
      </header>

      <main>
        <section className="mx-auto max-w-4xl px-5 pb-16 pt-14 text-center sm:pt-24">
          <p className="mb-4 inline-block rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-muted">
            Notes · Flashcards · Spaced repetition
          </p>
          <h1 className="font-serif text-4xl leading-tight tracking-tight sm:text-6xl">
            A quiet corner for everything you learn.
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-lg text-muted">
            Nook brings your notes, saved resources and study cards into one calm workspace, and helps you
            actually remember them.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link
              href="/register"
              className="rounded-xl bg-accent px-6 py-3 font-medium text-accent-fg shadow-sm hover:bg-accent-hover"
            >
              Create your Nook
            </Link>
            <Link
              href="/login"
              className="rounded-xl border border-border bg-surface px-6 py-3 font-medium hover:bg-surface-2"
            >
              I have an account
            </Link>
          </div>
        </section>

        <section className="mx-auto max-w-5xl px-5 pb-20">
          <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
            <div className="flex items-center gap-1.5 border-b border-border px-4 py-3">
              <span className="h-2.5 w-2.5 rounded-full bg-border" />
              <span className="h-2.5 w-2.5 rounded-full bg-border" />
              <span className="h-2.5 w-2.5 rounded-full bg-border" />
            </div>
            <div className="grid gap-0 md:grid-cols-[200px_1fr]">
              <div className="hidden border-r border-border p-4 text-sm md:block">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Notebooks</p>
                {["Biology", "Spanish", "Reading notes", "Work"].map((n) => (
                  <p key={n} className="rounded-md px-2 py-1.5 text-muted first:bg-accent-soft first:text-accent">
                    {n}
                  </p>
                ))}
              </div>
              <div className="p-6 sm:p-8">
                <p className="text-xs font-medium text-muted">Biology · Cells</p>
                <h2 className="mt-1 text-2xl font-semibold">Cellular respiration</h2>
                <div className="prose-nook mt-4 text-[15px] text-fg/90">
                  <p>
                    Cells turn glucose into usable energy in three stages. Most ATP comes from the electron
                    transport chain.
                  </p>
                  <ul>
                    <li>
                      Where does glycolysis happen? <code>::</code> In the cytoplasm
                    </li>
                    <li>
                      Main product of respiration? <code>::</code> ATP
                    </li>
                  </ul>
                </div>
                <div className="mt-6 inline-flex items-center gap-2 rounded-lg bg-accent-soft px-3 py-2 text-sm font-medium text-accent">
                  <Brain size={16} /> 2 flashcards ready to study
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="mx-auto grid max-w-6xl gap-4 px-5 pb-24 sm:grid-cols-2 lg:grid-cols-3">
          {features.map(({ icon: Icon, title, body }) => (
            <div key={title} className="rounded-2xl border border-border bg-surface p-6">
              <div className="mb-4 inline-flex rounded-xl bg-accent-soft p-2.5 text-accent">
                <Icon size={20} />
              </div>
              <h3 className="font-semibold">{title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{body}</p>
            </div>
          ))}
        </section>
      </main>

      <footer className="border-t border-border py-8 text-center text-sm text-muted">
        Nook · A personal knowledge and learning workspace
      </footer>
    </div>
  );
}
