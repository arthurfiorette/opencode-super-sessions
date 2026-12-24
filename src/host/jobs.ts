import type { JobInfo } from '@opencode/client';

// Background jobs: shells, Code Mode scripts and other work that goes on after the agent's turn
// ended. A session with one is idle by its run events and its times, yet OpenCode's own lists show
// it as working. Everything in the plugin that asks whether a session works asks about its runs
// and about this, never about the runs alone. The Desktop window loads this file too, so it
// imports no package at runtime.

/**
 * Published to every Location's subscriber when a job starts, moves to the background, reports
 * progress or ends (packages/schema/src/job.ts:102-104 at v2.6.7). Experimental in OpenCode, as
 * is `GET /api/experimental/job`, which lists them.
 */
export const JOB_EVENT = 'experimental.job.updated' as const;

/**
 * Whether a job keeps its session working once the run ended, by the app's rule for its session
 * lists (`is_working_background`, packages/desktop/crates/opencode-kit/src/model/job.rs:193-196 at
 * v2.6.7, read by `marks_scoped` in apps/desktop/src/session/meta/status.rs): a Code Mode script,
 * or a shell the agent did not mark persistent, as it marks a dev server left running for the
 * user. A subagent's job is left out because the subagent's own session runs meanwhile.
 */
function keepsWorking(job: JobInfo): boolean {
  return job.kind === 'codemode' || (job.kind === 'shell' && job.persistent !== true);
}

/** The running background jobs of one server; see {@link createJobs}. */
export interface Jobs {
  /** Takes in a {@link JOB_EVENT}; true when it started or ended a job. */
  apply(job: JobInfo): boolean;
  /**
   * Replaces the jobs with the server's list, with the events received meanwhile over it. A
   * failed read keeps what the events left.
   */
  load(list: () => Promise<readonly JobInfo[]>): Promise<void>;
  /** Drops the jobs of a deleted session. */
  forget(sessionID: string): void;
  /** The sessions a job keeps working ({@link keepsWorking}), without their ancestors. */
  working(): Set<string>;
  /** The sessions that own any running job, a persistent shell included. */
  owners(): Set<string>;
}

/** Follows the running background jobs of one server, from its events and its list. */
export function createJobs(): Jobs {
  let running = new Map<string, JobInfo>();
  // What the events said while the latest list was under way: newer than its answer.
  let during: Map<string, JobInfo> | undefined;
  /** Puts a job in `jobs`, or takes an ended one out. */
  const put = (jobs: Map<string, JobInfo>, job: JobInfo) => {
    if (job.status === 'running') jobs.set(job.id, job);
    else jobs.delete(job.id);
  };
  return {
    apply(job) {
      during?.set(job.id, job);
      const before = running.has(job.id);
      put(running, job);
      return running.has(job.id) !== before;
    },
    async load(list) {
      const news = new Map<string, JobInfo>();
      during = news;
      try {
        const listed = await list();
        // A later load answers for this one.
        if (during !== news) return;
        const next = new Map<string, JobInfo>();
        for (const job of listed) put(next, job);
        for (const job of news.values()) put(next, job);
        running = next;
      } catch {
        // The next load asks again.
      } finally {
        if (during === news) during = undefined;
      }
    },
    forget(sessionID) {
      for (const [id, job] of running) if (job.sessionID === sessionID) running.delete(id);
    },
    working: () => new Set([...running.values()].filter(keepsWorking).map((job) => job.sessionID)),
    owners: () => new Set([...running.values()].map((job) => job.sessionID))
  };
}
