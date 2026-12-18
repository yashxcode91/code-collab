import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Brain,
  Code2,
  Cpu,
  Layers,
  Network,
  Server,
  Shield,
  Terminal,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FeedbackCategory, FeedbackItem } from '@codecollab/shared';
import { BrandLogo } from '@/components/BrandLogo';
import { ThemeToggle } from '@/components/ThemeToggle';
import { StudioBackdrop } from '@/components/studio-ui/StudioBackdrop';
import { useAuth } from '@/context/AuthContext';
import {
  createFeedback,
  fetchFeedback,
  queryKeys,
  voteFeedback,
} from '@/lib/queries';

// ============================================================================
// TYPES & STATUSES
// ============================================================================

export type FeatureStatus =
  | 'Completed'
  | 'In Progress'
  | 'Planned'
  | 'Exploring';

export type RoadmapCategory = 'now' | 'next' | 'future';

interface RoadmapItem {
  id: string;
  title: string;
  category: RoadmapCategory;
  categoryLabel: string;
  status: FeatureStatus;
  summary: string;
  details: string[];
  techPills: string[];
}

interface TechCategory {
  id: string;
  title: string;
  icon: string;
  items: Array<{ name: string; version?: string; role: string }>;
}

type CommunityFeature = FeedbackItem;

// ============================================================================
// DATA SETS (VERIFIED CODECOLLAB DATA)
// ============================================================================

const ROADMAP_HORIZONS: Array<{
  id: RoadmapCategory;
  label: string;
  subtitle: string;
  dotColor: string;
  accentText: string;
}> = [
  {
    id: 'now',
    label: 'Now · Ready',
    subtitle: 'Active in production',
    dotColor: 'bg-emerald-400',
    accentText: 'text-emerald-400',
  },
  {
    id: 'next',
    label: 'Next · Planned',
    subtitle: 'Queued for upcoming releases',
    dotColor: 'bg-sky-400',
    accentText: 'text-sky-400',
  },
  {
    id: 'future',
    label: 'Future · Exploring',
    subtitle: 'Long-term platform direction',
    dotColor: 'bg-purple-400',
    accentText: 'text-purple-400',
  },
];

const ROADMAP_ITEMS: RoadmapItem[] = [
  // NOW: Production Readiness
  {
    id: 'prod-deploy',
    title: 'Multi-Stage Containerization',
    category: 'now',
    categoryLabel: 'Now · Production',
    status: 'Completed',
    summary:
      'Lean Alpine containers for web, API server, and isolated execution workers with automated health checks.',
    details: [
      'Static SPA served behind Nginx reverse proxy',
      'Non-root Node.js API & worker service mesh',
    ],
    techPills: ['Docker', 'Nginx', 'Alpine Linux'],
  },
  {
    id: 'security-hardening',
    title: 'Auth & Sandbox Security',
    category: 'now',
    categoryLabel: 'Now · Production',
    status: 'Completed',
    summary:
      'Dual-token JWT rotation, strict CORS/CSRF protection, Zod validation, and air-gapped code sandboxes.',
    details: [
      'HttpOnly access & refresh cookie rotation',
      'Zero-network containers with CPU/RAM limits',
    ],
    techPills: ['JWT', 'Helmet', 'Zod'],
  },
  {
    id: 'perf-optimization',
    title: 'Edge Caching & CRDT Sync',
    category: 'now',
    categoryLabel: 'Now · Production',
    status: 'Completed',
    summary:
      'Gzip compression, immutable asset caching, query deduplication, and low-latency CRDT editing.',
    details: [
      '1-year immutable cache for fingerprinted assets',
      'Batched Yjs updates over WebSockets',
    ],
    techPills: ['Nginx', 'TanStack Query', 'Yjs CRDT'],
  },

  // NEXT: Planned Features
  {
    id: 'ai-vector-search',
    title: 'AI Semantic Vector Search',
    category: 'next',
    categoryLabel: 'Next · Planned',
    status: 'Planned',
    summary:
      'pgvector cosine similarity search across branch codebases paired with fast exact-match search.',
    details: [
      'AST code chunking with vector similarity ranking',
      'Exact text & semantic search mode toggle',
    ],
    techPills: ['pgvector', 'Gemini Embeddings', 'PostgreSQL'],
  },
  {
    id: 'agent-workstation',
    title: 'Autonomous Agent Workstation',
    category: 'next',
    categoryLabel: 'Next · Planned',
    status: 'Planned',
    summary:
      'Multi-step coding agent that reads files, runs tests, and stages diffs for human review before apply.',
    details: [
      'Staged multi-file diffs with conflict checks',
      'Branch & per-file ACL enforcement',
    ],
    techPills: ['Gemini 1.5 Pro', 'Unified Diff', 'RBAC'],
  },
  {
    id: 'github-integration',
    title: 'GitHub Bi-Directional Sync',
    category: 'next',
    categoryLabel: 'Next · Planned',
    status: 'Planned',
    summary:
      'Clone repositories into Studio workspaces, sync branches, and open pull requests directly.',
    details: [
      'One-click repo import into branch trees',
      'Push verified commits directly to GitHub',
    ],
    techPills: ['GitHub API', 'OAuth2', 'Git'],
  },

  // FUTURE: Exploring
  {
    id: 'webcontainers',
    title: 'In-Browser WebContainers',
    category: 'future',
    categoryLabel: 'Future · Exploring',
    status: 'Exploring',
    summary:
      'Run Node.js toolchains directly inside browser WebAssembly with container fallback for native binaries.',
    details: [
      'Instant client-side JS/TS execution',
      'Server sandbox fallback for C++, Python & Java',
    ],
    techPills: ['WebAssembly', 'WebContainers', 'Docker'],
  },
  {
    id: 'webrtc-collab',
    title: 'Voice Huddles & Pairing',
    category: 'future',
    categoryLabel: 'Future · Exploring',
    status: 'Exploring',
    summary:
      'Low-latency peer-to-peer voice channels built directly inside collaborative workspace rooms.',
    details: [
      'In-editor audio rooms for pair programming',
      'Adaptive SFU routing for larger teams',
    ],
    techPills: ['WebRTC', 'Opus Audio', 'WebSockets'],
  },
  {
    id: 'cloud-hosting',
    title: 'One-Click Edge Deployments',
    category: 'future',
    categoryLabel: 'Future · Exploring',
    status: 'Exploring',
    summary:
      'Publish web previews directly from Studio branches with custom domains and automated TLS.',
    details: [
      'Auto-detected builds from branch snapshots',
      'Automated HTTPS certificate provisioning',
    ],
    techPills: ['Edge CDN', 'TLS', 'DNS'],
  },
];

const TECH_CATEGORIES: TechCategory[] = [
  {
    id: 'frontend',
    title: 'Frontend & Editor',
    icon: 'Layout',
    items: [
      { name: 'React 18', role: 'Component UI architecture & concurrent rendering' },
      { name: 'TypeScript', role: 'End-to-end static type safety across packages' },
      { name: 'Monaco Editor', role: 'Code editor, diff viewer & multi-cursor host' },
      { name: 'Tailwind CSS & Vite', role: 'Utility design system & fast ESM bundling' },
    ],
  },
  {
    id: 'backend',
    title: 'Backend & Real-Time',
    icon: 'Server',
    items: [
      { name: 'Node.js & Express', role: 'REST API gateway & auth middleware' },
      { name: 'Socket.IO', role: 'Low-latency rooms, presence & stream transport' },
      { name: 'BullMQ', role: 'Distributed execution queue & worker orchestration' },
      { name: 'Zod & JWT', role: 'Boundary validation & dual-token auth rotation' },
    ],
  },
  {
    id: 'database',
    title: 'Data & Collaboration',
    icon: 'Database',
    items: [
      { name: 'PostgreSQL', role: 'Primary relational store & branch snapshots' },
      { name: 'pgvector & Redis', role: 'Vector search index, pub/sub & rate limits' },
      { name: 'Prisma ORM', role: 'Type-safe schema migrations & query client' },
      { name: 'Yjs & y-monaco', role: 'Conflict-free CRDT sync & cursor awareness' },
    ],
  },
  {
    id: 'ai-ml',
    title: 'AI & Code Intelligence',
    icon: 'Brain',
    items: [
      { name: 'Gemini 1.5 Pro', role: 'Multi-file reasoning & staged diff workflows' },
      { name: 'Gemini 2.0 Flash', role: 'Low-latency streaming editor assistance' },
      { name: 'Gemini Embeddings', role: '768-dim semantic representations per branch' },
      { name: 'AST Code Chunker', role: 'Syntax-aware function & class indexing' },
    ],
  },
  {
    id: 'devops',
    title: 'Containers & Edge',
    icon: 'Boxes',
    items: [
      { name: 'Docker Engine', role: 'Isolated polyglot runtimes & preview sandboxes' },
      { name: 'Docker Compose', role: 'Multi-service production stack orchestration' },
      { name: 'Nginx Gateway', role: 'TLS termination, HTTP/WS routing & caching' },
      { name: 'Alpine Linux', role: 'Minimal hardened runtime container images' },
    ],
  },
  {
    id: 'testing',
    title: 'Testing & Quality',
    icon: 'ShieldCheck',
    items: [
      { name: 'Vitest', role: 'Unit & API integration suite for web and server' },
      { name: 'Playwright', role: 'Automated Chromium end-to-end verification' },
      { name: 'Testing Library', role: 'Component DOM & interaction coverage' },
      { name: 'TypeScript Strict', role: 'Strict compiler checks across monorepo' },
    ],
  },
];

const ENGINEERING_PRINCIPLES = [
  {
    title: 'Security-First Architecture',
    icon: 'Shield',
    highlight: 'Zero Trust & Hardened Sandboxes',
    desc: 'Every API request, WebSocket payload, and container execution is treated as untrusted. Dual-token JWTs, strict CORS, Zod validation, and unprivileged user execution are enforced across all layers.',
  },
  {
    title: 'Isolated Code Execution',
    icon: 'Terminal',
    highlight: 'Air-Gapped Container Runtimes',
    desc: 'Developer code never executes on the host application machine. All runs happen in ephemeral Docker sandboxes with network=none, 128MB RAM limits, and seccomp syscall blacklists.',
  },
  {
    title: 'Conflict-Free Real-Time Collaboration',
    icon: 'Network',
    highlight: 'Mathematical CRDT Guarantees',
    desc: 'Concurrent edits converge deterministically using Yjs CRDTs without merge conflicts or lost keystrokes. Sub-25ms latency with optional line-level collision prevention locks.',
  },
  {
    title: 'Modular Monorepo Architecture',
    icon: 'Layers',
    highlight: 'Clean Boundary Isolation',
    desc: 'Separation of concerns enforced by pnpm workspaces: @codecollab/shared houses validation schemas and types; @codecollab/database manages Prisma; web and server communicate strictly via typed contracts.',
  },
  {
    title: 'End-to-End Type Safety',
    icon: 'Code2',
    highlight: 'Zero Runtime Surprises',
    desc: 'Shared Zod schemas and TypeScript interfaces flow unbroken from PostgreSQL database models through Express REST endpoints down to React client components and Monaco buffers.',
  },
  {
    title: 'Scalable Infrastructure',
    icon: 'Server',
    highlight: 'Stateless Application Tier',
    desc: 'API servers are completely stateless, delegating coordination to Redis and persistent state to PostgreSQL. Nginx edge gateway delivers sub-second cached static assets with gzip compression.',
  },
  {
    title: 'User-Controlled AI Operations',
    icon: 'Brain',
    highlight: 'Human-in-the-Loop Verification',
    desc: 'AI agents propose structured multi-file diffs that developers must inspect and approve. Optimistic concurrency control (OCC) prevents race conditions and automated snapshots guarantee rollback.',
  },
];

const INITIAL_COMMUNITY_FEATURES: CommunityFeature[] = [
  {
    id: 'f-1',
    title: 'WebContainers In-Browser Node.js Execution',
    description: 'Run Node.js, npm, and dev servers 100% on client hardware without needing cloud container spin-up time.',
    category: 'Infrastructure',
    votes: 0,
    createdAt: '2026-11-10T12:00:00.000Z',
  },
  {
    id: 'f-2',
    title: 'GitHub Bi-Directional Commit & PR Sync',
    description: 'Link your GitHub account to push commits, create pull requests, and pull remote updates directly inside Studio.',
    category: 'Collaboration',
    votes: 0,
    createdAt: '2026-11-10T13:00:00.000Z',
  },
  {
    id: 'f-3',
    title: 'Competitive Coding Arena 1v1 PvP Battles',
    description: 'Challenge team members to timed algorithmic duels with live dual-editor views and automated test judges.',
    category: 'Competitive',
    votes: 0,
    createdAt: '2026-11-11T09:00:00.000Z',
  },
  {
    id: 'f-4',
    title: 'Multi-Thread AI Conversation Popover Drawer',
    description: 'Restore multi-thread chat switching with a clean popover drawer, search history, and export capabilities.',
    category: 'AI',
    votes: 0,
    createdAt: '2026-11-11T14:30:00.000Z',
  },
  {
    id: 'f-5',
    title: 'WebRTC In-Editor Audio Huddle Rooms',
    description: 'Hop into low-latency voice channels and share screens with workspace collaborators without third-party apps.',
    category: 'Collaboration',
    votes: 0,
    createdAt: '2026-11-12T10:15:00.000Z',
  },
  {
    id: 'f-6',
    title: 'AI Automated Security Audits on Branch Diffs',
    description: 'Receive instant vulnerability, memory leak, and SQL injection audits on any uncommitted branch changes.',
    category: 'AI',
    votes: 0,
    createdAt: '2026-11-12T16:00:00.000Z',
  },
];

// ============================================================================
// COMPONENT
// ============================================================================

export function RoadmapPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  // Persistent Client Voter ID for guest upvoting
  const [clientVoterId] = useState<string>(() => {
    if (typeof window === 'undefined') return 'anon';
    let stored = localStorage.getItem('cc_feedback_voter_id');
    if (!stored) {
      stored = `voter_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      localStorage.setItem('cc_feedback_voter_id', stored);
    }
    return stored;
  });

  // Live Community Proposals Query
  const feedbackQuery = useQuery({
    queryKey: [...queryKeys.feedback.all, clientVoterId, user?.id],
    queryFn: () => fetchFeedback(clientVoterId),
    initialData: INITIAL_COMMUNITY_FEATURES.map((f) => ({
      id: f.id,
      title: f.title,
      description: f.description,
      category: f.category,
      votes: 0,
      userVoted: false,
      userVoteDirection: null,
      createdAt: '2026-11-12T00:00:00.000Z',
    })),
  });

  // Display only official curated roadmap features for community voting (user submissions are sent directly to backend)
  const features = (feedbackQuery.data ?? []).filter((f) => f.id.startsWith('f-'));

  // Live Upvote / Downvote Mutation with Optimistic Updates (Up = Green, Down = Red)
  const voteMutation = useMutation({
    mutationFn: ({ featureId, direction }: { featureId: string; direction: 'up' | 'down' }) =>
      voteFeedback(featureId, direction, clientVoterId),
    onMutate: async ({ featureId, direction }) => {
      const qk = [...queryKeys.feedback.all, clientVoterId, user?.id];
      await queryClient.cancelQueries({ queryKey: qk });
      const previous = queryClient.getQueryData<FeedbackItem[]>(qk);
      if (previous) {
        queryClient.setQueryData<FeedbackItem[]>(
          qk,
          previous.map((item) => {
            if (item.id !== featureId) return item;
            const currentDir = item.userVoteDirection ?? (item.userVoted ? 'up' : null);
            let nextDir: 'up' | 'down' | null = null;
            let voteDelta = 0;

            if (direction === 'up') {
              if (currentDir === 'up') {
                nextDir = null;
                voteDelta = -1;
              } else if (currentDir === 'down') {
                nextDir = 'up';
                voteDelta = 2;
              } else {
                nextDir = 'up';
                voteDelta = 1;
              }
            } else {
              if (currentDir === 'down') {
                nextDir = null;
                voteDelta = 1;
              } else if (currentDir === 'up') {
                nextDir = 'down';
                voteDelta = -2;
              } else {
                nextDir = 'down';
                voteDelta = -1;
              }
            }

            return {
              ...item,
              userVoted: nextDir !== null,
              userVoteDirection: nextDir,
              votes: item.votes + voteDelta,
            };
          }),
        );
      }
      return { previous, qk };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous && context.qk) {
        queryClient.setQueryData(context.qk, context.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.feedback.all });
    },
  });

  const handleVote = (featureId: string, direction: 'up' | 'down') => {
    voteMutation.mutate({ featureId, direction });
  };

  // Proposal Creation Mutation — sends directly to backend engineering backlog
  const createProposalMutation = useMutation({
    mutationFn: (input: { title: string; description: string; category: FeedbackCategory }) =>
      createFeedback(input, clientVoterId),
    onSuccess: () => {
      setSuggestTitle('');
      setSuggestDesc('');
      setSuggestSubmitted(true);
      setTimeout(() => setSuggestSubmitted(false), 4000);
    },
  });

  const [suggestTitle, setSuggestTitle] = useState('');
  const [suggestDesc, setSuggestDesc] = useState('');
  const [suggestCategory, setSuggestCategory] = useState<FeedbackCategory>('Editor');
  const [suggestSubmitted, setSuggestSubmitted] = useState(false);

  const handleSuggestSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!suggestTitle.trim() || !suggestDesc.trim()) return;

    createProposalMutation.mutate({
      title: suggestTitle.trim(),
      description: suggestDesc.trim(),
      category: suggestCategory,
    });
  };

  const visibleHorizons = ROADMAP_HORIZONS.map((horizon) => ({
    ...horizon,
    items: ROADMAP_ITEMS.filter((item) => item.category === horizon.id),
  }));

  return (
    <div className="relative min-h-dvh bg-background text-foreground selection:bg-primary/25 selection:text-foreground">
      {/* Dynamic Background Grid & Solar Glow Mesh */}
      <StudioBackdrop />

      {/* ==================================================================== */}
      {/* TOP NAVIGATION BAR (Wide like workplace page + vibrant radiant glass) */}
      {/* ==================================================================== */}
      <header className="sticky top-4 z-40 mx-auto w-full max-w-7xl xl:max-w-[1400px] 2xl:max-w-[1536px] px-4 sm:px-6 lg:px-8">
        <div className="relative">
          {/* Subtle Ambient Backlight Glow under top bar */}
          <div
            className="pointer-events-none absolute -inset-0.5 rounded-2xl bg-gradient-to-r from-primary/25 via-amber-500/15 to-primary/25 blur-md opacity-40 dark:opacity-60 -z-10"
            aria-hidden="true"
          />

          <div className="glass-mirror relative flex items-center justify-between rounded-2xl border border-border/80 px-4 py-2.5 sm:px-5 shadow-2xl backdrop-blur-md">
            {/* Left: Brand + Back to Studio */}
            <div className="flex items-center gap-3 z-20">
              <Link
                to="/"
                className="glass-control group inline-flex items-center gap-2 rounded-xl px-3 py-1.5 font-mono text-xs font-semibold text-foreground transition-all hover:border-primary/50 hover:bg-foreground/[0.08] active:scale-95 shadow-sm"
                title="Return to Studio"
              >
                <ArrowLeft className="h-3.5 w-3.5 text-primary transition-transform group-hover:-translate-x-1" />
                <span>Studio</span>
              </Link>
              <div className="h-4 w-px bg-border/60" />
              <BrandLogo size="sm" />
            </div>

            {/* Center: In-Page Quick Section Anchors in Segmented Pill Box (True Absolute Center) */}
            <nav
              aria-label="Roadmap sections"
              className="glass-control hidden items-center rounded-2xl p-1.5 md:flex border border-border/70 shadow-inner gap-1 sm:gap-1.5 absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-10"
            >
              <a
                href="#roadmap"
                className="rounded-xl px-3.5 py-1.5 sm:px-4 sm:py-2 text-xs sm:text-[13px] font-semibold text-muted-foreground transition-all hover:bg-foreground/[0.08] hover:text-foreground active:scale-95"
              >
                Roadmap
              </a>
              <a
                href="#tech-stack"
                className="rounded-xl px-3.5 py-1.5 sm:px-4 sm:py-2 text-xs sm:text-[13px] font-semibold text-muted-foreground transition-all hover:bg-foreground/[0.08] hover:text-foreground active:scale-95"
              >
                Tech Stack
              </a>
              <a
                href="#principles"
                className="rounded-xl px-3.5 py-1.5 sm:px-4 sm:py-2 text-xs sm:text-[13px] font-semibold text-muted-foreground transition-all hover:bg-foreground/[0.08] hover:text-foreground active:scale-95"
              >
                Principles
              </a>
              <a
                href="#feedback"
                className="rounded-xl px-3.5 py-1.5 sm:px-4 sm:py-2 text-xs sm:text-[13px] font-semibold text-muted-foreground transition-all hover:bg-foreground/[0.08] hover:text-foreground active:scale-95"
              >
                Voting
              </a>
            </nav>

            {/* Right: Theme Toggle + User Pill */}
            <div className="flex items-center gap-2.5 z-20">
              <ThemeToggle />
              {user && (
                <span className="glass-control hidden items-center gap-2 rounded-xl px-3 py-1.5 font-mono text-xs text-foreground sm:inline-flex shadow-sm">
                  <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                  <span>@{user.username}</span>
                </span>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* ==================================================================== */}
      {/* MAIN CONTENT CONTAINER (Wide like workplace page) */}
      {/* ==================================================================== */}
      <main className="relative z-10 mx-auto w-full max-w-7xl xl:max-w-[1400px] 2xl:max-w-[1536px] space-y-12 sm:space-y-14 px-4 pb-16 pt-5 sm:px-6 lg:px-8">
        {/* ================================================================== */}
        {/* HERO SECTION */}
        {/* ================================================================== */}
        <section className="glass-mirror relative overflow-hidden rounded-3xl py-12 px-6 sm:py-16 sm:px-10 lg:py-20 lg:px-12">
          {/* Subtle Ambient Radial Highlight */}
          <div
            className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-primary/15 blur-3xl"
            aria-hidden="true"
          />

          <div className="relative z-10 max-w-3xl space-y-5">
            {/* Required Hero Heading & Description */}
            <h1 className="text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl lg:text-5xl">
              The Future of Collaborative Development
            </h1>
            <p className="text-base leading-relaxed text-muted-foreground sm:text-lg">
              Explore what's coming next, the technologies we're building with, and the architecture powering the next generation of developer collaboration.
            </p>
          </div>
        </section>

        {/* ================================================================== */}
        {/* SECTION A — PRODUCT ROADMAP */}
        {/* ================================================================== */}
        <section id="roadmap" className="space-y-5 scroll-mt-20">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              Product Roadmap
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">
              Upcoming features, active work, and long-term plans.
            </p>
          </div>

          {/* 3 Grouped Horizon Cards: Now · Planned · Future */}
          <div className="grid gap-4 md:grid-cols-3">
            {visibleHorizons.map((horizon) => (
              <HorizonCard key={horizon.id} horizon={horizon} />
            ))}
          </div>
        </section>

        {/* ================================================================== */}
        {/* SECTION B — TECHNOLOGY STACK */}
        {/* ================================================================== */}
        <section id="tech-stack" className="space-y-5 scroll-mt-20">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              Production Stack & Libraries
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">
              Core frameworks, databases, and runtimes used by Devnolith.
            </p>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {TECH_CATEGORIES.map((category) => (
              <div key={category.id} className="glass-mirror rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-border/60 pb-2">
                  <h3 className="font-semibold text-foreground text-sm flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-primary" />
                    {category.title}
                  </h3>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {category.items.map((item) => (
                    <div
                      key={item.name}
                      className="rounded-xl border border-border/50 bg-foreground/[0.025] px-2.5 py-2 text-xs"
                    >
                      <div className="font-medium text-foreground truncate" title={item.name}>
                        {item.name}
                      </div>
                      <div className="mt-0.5 text-[10.5px] leading-snug text-muted-foreground line-clamp-2">
                        {item.role}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* ================================================================== */}
        {/* SECTION C — ENGINEERING PRINCIPLES */}
        {/* ================================================================== */}
        <section id="principles" className="space-y-6 scroll-mt-20">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              Core Architectural Pillars
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">
              Design choices and isolation guarantees across the platform.
            </p>
          </div>

          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {ENGINEERING_PRINCIPLES.map((principle, index) => (
              <div
                key={principle.title}
                className="glass-mirror relative rounded-2xl p-4 sm:p-5 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    {renderIcon(principle.icon)}
                  </div>
                  <span className="font-mono text-xs font-bold text-muted-foreground/50">
                    0{index + 1}
                  </span>
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    {principle.title}
                  </h3>
                  <div className="font-mono text-[11px] font-medium text-primary">
                    {principle.highlight}
                  </div>
                </div>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {principle.desc}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* ================================================================== */}
        {/* SECTION D — COMMUNITY FEEDBACK & FEATURE VOTING */}
        {/* ================================================================== */}
        <section id="feedback" className="space-y-6 scroll-mt-20">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              Community Feature Voting & Proposals
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">
              Vote on upcoming capabilities or suggest new tools.
            </p>
          </div>

          {/* Voting Grid */}
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((feature) => {
              const userVoteDirection =
                feature.userVoteDirection ?? (feature.userVoted ? 'up' : null);

              return (
                <div
                  key={feature.id}
                  className="glass-mirror flex flex-col justify-between rounded-2xl p-4 space-y-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="rounded-md bg-foreground/[0.06] px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {feature.category}
                      </span>
                      <span
                        className={`font-mono text-xs font-semibold ${
                          feature.votes > 0
                            ? 'text-emerald-400'
                            : feature.votes < 0
                              ? 'text-rose-400'
                              : 'text-muted-foreground'
                        }`}
                      >
                        {feature.votes > 0 ? `+${feature.votes}` : feature.votes}{' '}
                        {Math.abs(feature.votes) === 1 ? 'vote' : 'votes'}
                      </span>
                    </div>
                    <h3 className="font-semibold text-foreground text-sm">
                      {feature.title}
                    </h3>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {feature.description}
                    </p>
                    {feature.authorName && (
                      <div className="font-mono text-[10px] text-muted-foreground/70 pt-0.5">
                        By {feature.authorName}
                      </div>
                    )}
                  </div>

                  {/* Dual Action Voting: Upvote (Green) & Downvote (Red) */}
                  <div className="flex items-center justify-center gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => handleVote(feature.id, 'up')}
                      className={`flex-1 max-w-[124px] flex h-10 items-center justify-center gap-2 rounded-xl text-xs font-semibold transition-all border ${
                        userVoteDirection === 'up'
                          ? 'bg-emerald-600 border-emerald-500 text-white shadow-sm shadow-emerald-600/30'
                          : 'glass-control border-border/60 text-muted-foreground hover:text-emerald-400 hover:border-emerald-500/40 hover:bg-emerald-500/10'
                      }`}
                      title={userVoteDirection === 'up' ? 'Remove Upvote' : 'Upvote Feature'}
                      aria-label={userVoteDirection === 'up' ? 'Remove Upvote' : 'Upvote Feature'}
                    >
                      <ThumbsUp className="h-4 w-4" />
                      <span>Upvote</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleVote(feature.id, 'down')}
                      className={`flex-1 max-w-[124px] flex h-10 items-center justify-center gap-2 rounded-xl text-xs font-semibold transition-all border ${
                        userVoteDirection === 'down'
                          ? 'bg-rose-600 border-rose-500 text-white shadow-sm shadow-rose-600/30'
                          : 'glass-control border-border/60 text-muted-foreground hover:text-rose-400 hover:border-rose-500/40 hover:bg-rose-500/10'
                      }`}
                      title={userVoteDirection === 'down' ? 'Remove Downvote' : 'Downvote Feature'}
                      aria-label={userVoteDirection === 'down' ? 'Remove Downvote' : 'Downvote Feature'}
                    >
                      <ThumbsDown className="h-4 w-4" />
                      <span>Downvote</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Feature Suggestion Form */}
          <div className="glass-mirror rounded-2xl p-5 sm:p-6 space-y-3.5">
            <div>
              <h3 className="text-sm sm:text-base font-semibold text-foreground">
                Propose a Feature or Improvement
              </h3>
              <p className="text-xs text-muted-foreground">
                Suggest a capability for future releases.
              </p>
            </div>

            <form onSubmit={handleSuggestSubmit} className="space-y-3.5">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="suggest-title"
                    className="block font-mono text-[11px] text-muted-foreground mb-1"
                  >
                    Feature Title
                  </label>
                  <input
                    id="suggest-title"
                    name="suggestTitle"
                    type="text"
                    required
                    placeholder="e.g. AI-assisted Git Conflict Resolver"
                    value={suggestTitle}
                    onChange={(e) => setSuggestTitle(e.target.value)}
                    className="w-full glass-control rounded-xl px-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
                <div>
                  <label
                    htmlFor="suggest-category"
                    className="block font-mono text-[11px] text-muted-foreground mb-1"
                  >
                    Category
                  </label>
                  <select
                    id="suggest-category"
                    name="suggestCategory"
                    value={suggestCategory}
                    onChange={(e) =>
                      setSuggestCategory(e.target.value as FeedbackCategory)
                    }
                    className="w-full glass-control rounded-xl px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    <option value="Editor">Editor & UI</option>
                    <option value="AI">AI & Agents</option>
                    <option value="Infrastructure">Infrastructure</option>
                    <option value="Collaboration">Collaboration</option>
                    <option value="Competitive">Competitive Arena</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="suggest-desc"
                  className="block font-mono text-[11px] text-muted-foreground mb-1"
                >
                  Feature Description & Impact
                </label>
                <textarea
                  id="suggest-desc"
                  name="suggestDescription"
                  required
                  rows={2}
                  placeholder="Explain why this feature matters and how developers would use it..."
                  value={suggestDesc}
                  onChange={(e) => setSuggestDesc(e.target.value)}
                  className="w-full glass-control rounded-xl p-2.5 text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>

              <div className="flex items-center justify-between">
                {suggestSubmitted ? (
                  <span className="font-mono text-xs font-semibold text-primary">
                    ✓ Proposal submitted!
                  </span>
                ) : (
                  <span />
                )}
                <button
                  type="submit"
                  disabled={createProposalMutation.isPending}
                  className="btn-studio-primary inline-flex h-10 items-center justify-center gap-2 rounded-xl px-5 text-xs font-semibold disabled:opacity-50 transition-all shadow-sm"
                >
                  <span>
                    {createProposalMutation.isPending
                      ? 'Submitting…'
                      : 'Submit Proposal'}
                  </span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </form>
          </div>
        </section>
      </main>
    </div>
  );
}

// ============================================================================
// HELPER SUB-COMPONENTS
// ============================================================================

function HorizonCard({
  horizon,
}: {
  horizon: {
    id: RoadmapCategory;
    label: string;
    subtitle: string;
    dotColor: string;
    accentText: string;
    items: RoadmapItem[];
  };
}) {
  return (
    <div className="glass-mirror flex flex-col rounded-2xl p-4 sm:p-5 space-y-3.5">
      {/* Horizon Header */}
      <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-2.5">
        <div>
          <div className="flex items-center gap-2">
            <span className={`h-2 w-2 rounded-full ${horizon.dotColor}`} />
            <h3 className="font-semibold text-foreground text-sm">{horizon.label}</h3>
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground">{horizon.subtitle}</p>
        </div>
        <span className={`font-mono text-[11px] font-semibold ${horizon.accentText}`}>
          {horizon.items.length} items
        </span>
      </div>

      {/* Grouped Initiatives */}
      <div className="space-y-2.5">
        {horizon.items.map((item) => (
          <div
            key={item.id}
            className="rounded-xl border border-border/50 bg-foreground/[0.025] p-3 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-medium text-foreground text-xs sm:text-[13px]">
                {item.title}
              </h4>
              <StatusBadge status={item.status} />
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {item.summary}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: FeatureStatus }) {
  switch (status) {
    case 'Completed':
      return (
        <span className="glass-control inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-medium text-emerald-400">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          Completed
        </span>
      );
    case 'In Progress':
      return (
        <span className="glass-control inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-medium text-primary">
          <span className="h-1.5 w-1.5 rounded-full bg-primary animate-pulse" />
          In Progress
        </span>
      );
    case 'Planned':
      return (
        <span className="glass-control inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-medium text-sky-400">
          <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
          Planned
        </span>
      );
    case 'Exploring':
      return (
        <span className="glass-control inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-medium text-purple-400">
          <span className="h-1.5 w-1.5 rounded-full bg-purple-400" />
          Exploring
        </span>
      );
  }
}

function renderIcon(name: string) {
  switch (name) {
    case 'Code2':
      return <Code2 className="h-5 w-5" />;
    case 'Terminal':
      return <Terminal className="h-5 w-5" />;
    case 'Brain':
      return <Brain className="h-5 w-5" />;
    case 'Shield':
      return <Shield className="h-5 w-5" />;
    case 'Network':
      return <Network className="h-5 w-5" />;
    case 'Layers':
      return <Layers className="h-5 w-5" />;
    case 'Server':
      return <Server className="h-5 w-5" />;
    default:
      return <Cpu className="h-5 w-5" />;
  }
}
