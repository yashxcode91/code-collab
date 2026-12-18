import { ArrowLeft, FileText, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandLogo } from '@/components/BrandLogo';
import { ThemeToggle } from '@/components/ThemeToggle';
import { StudioBackdrop } from '@/components/studio-ui/StudioBackdrop';

type LegalVariant = 'terms' | 'privacy';

interface LegalSection {
  title: string;
  body: string[];
}

interface LegalContent {
  badge: string;
  title: string;
  updated: string;
  summary: string;
  sections: LegalSection[];
}

const LEGAL_CONTENT: Record<LegalVariant, LegalContent> = {
  terms: {
    badge: 'Legal · Terms of Service',
    title: 'Terms of Service',
    updated: 'Last updated: December 2026',
    summary:
      'These terms govern access to Devnolith, including collaborative workspaces, real-time editing, sandboxed code execution, and AI developer tools.',
    sections: [
      {
        title: '1. Accounts & Authentication',
        body: [
          'You are responsible for maintaining the security of your account credentials and any third-party OAuth connections (Google or GitHub) linked to Devnolith.',
          'Accounts must not be shared across automated bots or used to bypass workspace permissions, rate limits, or sandbox quotas.',
        ],
      },
      {
        title: '2. Workspace Code & Ownership',
        body: [
          'You retain full ownership of all source code, files, branch snapshots, and project artifacts you create or upload inside your Devnolith workspaces.',
          'Workspace owners control collaborator roles (Owner, Editor, Viewer) and per-file or per-folder access permissions.',
        ],
      },
      {
        title: '3. Acceptable Use & Sandbox Limits',
        body: [
          'Code execution runs inside isolated, resource-constrained Docker containers with disabled external networking, memory limits, and execution timeouts.',
          'You may not use sandboxes or terminals for cryptocurrency mining, network scanning, denial-of-service traffic, privilege escalation attempts, or unlawful activity.',
        ],
      },
      {
        title: '4. AI Code Assistance',
        body: [
          'AI suggestions and explanations are generated automatically to assist development workflows and may contain inaccuracies. Review generated code before using it in production.',
        ],
      },
      {
        title: '5. Availability & Changes',
        body: [
          'Devnolith is provided on an as-is engineering preview basis. Features, resource quotas, and these terms may be updated as the platform evolves.',
        ],
      },
    ],
  },
  privacy: {
    badge: 'Legal · Privacy Policy',
    title: 'Privacy Policy',
    updated: 'Last updated: December 2026',
    summary:
      'This policy explains what account and workspace data Devnolith processes to provide authentication, real-time collaboration, code execution, and AI assistance.',
    sections: [
      {
        title: '1. Information We Collect',
        body: [
          'Account data: email address, username, optional avatar, and OAuth provider identifiers when signing in with Google or GitHub.',
          'Workspace data: project files, branch history, snapshots, execution console output, workspace chat messages, and collaborator access settings.',
        ],
      },
      {
        title: '2. Cookies & Session Security',
        body: [
          'Devnolith uses essential HttpOnly authentication and refresh cookies to keep your session signed in and to validate OAuth CSRF state during login.',
          'We do not use third-party advertising trackers.',
        ],
      },
      {
        title: '3. How Data Is Processed',
        body: [
          'Authentication tokens, collaboration presence, and execution job queues are processed in PostgreSQL and Redis.',
          'When you invoke AI assistance or semantic search, the relevant code context you submit is sent to configured model providers to generate responses and embeddings.',
        ],
      },
      {
        title: '4. Retention & Deletion',
        body: [
          'You can delete files, branches, or entire workspaces from Studio at any time. Ephemeral execution containers and temporary build directories are removed automatically after runs complete.',
        ],
      },
      {
        title: '5. Contact',
        body: [
          'For account or privacy inquiries, reach out via the contact details listed on your Devnolith workspace repository.',
        ],
      },
    ],
  },
};

function LegalDocumentPage({ variant }: { variant: LegalVariant }) {
  const doc = LEGAL_CONTENT[variant];
  const siblingPath = variant === 'terms' ? '/privacy' : '/terms';
  const siblingLabel = variant === 'terms' ? 'Privacy Policy' : 'Terms of Service';

  return (
    <div className="relative min-h-dvh bg-background text-foreground selection:bg-primary/25 selection:text-foreground">
      <StudioBackdrop />

      <header className="sticky top-4 z-40 mx-auto w-full max-w-5xl px-4 sm:px-6 lg:px-8">
        <div className="glass-mirror relative flex items-center justify-between gap-3 rounded-2xl border border-border/80 px-4 py-2.5 sm:px-5 shadow-xl backdrop-blur-md">
          <div className="flex items-center gap-3">
            <Link
              to="/"
              className="glass-control group inline-flex items-center gap-2 rounded-xl px-3 py-1.5 font-mono text-xs font-semibold text-foreground transition-colors hover:border-primary/50 hover:bg-foreground/[0.08]"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-primary transition-transform group-hover:-translate-x-0.5" />
              <span>Home</span>
            </Link>
            <div className="h-4 w-px bg-border/60" />
            <BrandLogo size="sm" />
          </div>

          <div className="flex items-center gap-2">
            <Link
              to={siblingPath}
              className="glass-control rounded-xl px-3 py-1.5 font-mono text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              {siblingLabel}
            </Link>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto w-full max-w-4xl px-4 pt-12 pb-20 sm:px-6 lg:px-8">
        <article className="glass-mirror rounded-3xl p-6 sm:p-10 space-y-8">
          <div className="space-y-3 border-b border-border/60 pb-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-border/70 bg-foreground/[0.03] px-3 py-1 font-mono text-[11px] font-medium text-primary">
              {variant === 'terms' ? (
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{doc.badge}</span>
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
              {doc.title}
            </h1>
            <p className="font-mono text-xs text-muted-foreground">{doc.updated}</p>
            <p className="text-sm leading-relaxed text-muted-foreground">{doc.summary}</p>
          </div>

          <div className="space-y-6">
            {doc.sections.map((section) => (
              <section key={section.title} className="space-y-2">
                <h2 className="text-base font-semibold text-foreground">{section.title}</h2>
                {section.body.map((paragraph, idx) => (
                  <p key={idx} className="text-sm leading-relaxed text-muted-foreground">
                    {paragraph}
                  </p>
                ))}
              </section>
            ))}
          </div>
        </article>
      </main>
    </div>
  );
}

/** Public Terms of Service page rendered at `/terms`. */
export function TermsPage() {
  return <LegalDocumentPage variant="terms" />;
}

/** Public Privacy Policy page rendered at `/privacy`. */
export function PrivacyPage() {
  return <LegalDocumentPage variant="privacy" />;
}
