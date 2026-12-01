import { type SessionUpdater, setArchived } from './host/session-info.js';

// Archiving and restoring that keep a session's date. The host moves `time.updated` on both (see
// `setArchived`), which `activityTime` reads for a session without run times, so the server plugin
// stamps the old value first. No Node.js import: the Desktop window uses this too.

/** Most sessions one `activity.keep` call takes, the RPC's `sessionIDs` limit. */
const KEEP_BATCH = 200;

/**
 * Asks the server plugin to stamp the given sessions' activity time: `activity.keep` through the
 * caller's RPC client and Location. Undefined where no server plugin answers, such as a Desktop
 * server without it.
 */
export type KeepActivity = ((sessionIDs: string[]) => Promise<unknown>) | undefined;

/**
 * Stamps the activity time of sessions about to be archived, restored or renamed over HTTP, in
 * batches the RPC accepts. Never rejects: without the server plugin (`rpc.unavailable`), on an
 * older plugin without the method (`rpc.method_not_found`) or on any other failure the user's
 * action goes ahead without the stamp, since a lost date costs less than an archive that fails.
 */
export async function keepActivity(keep: KeepActivity, sessionIDs: readonly string[]) {
  if (keep === undefined) return;
  for (let start = 0; start < sessionIDs.length; start += KEEP_BATCH) {
    try {
      await keep(sessionIDs.slice(start, start + KEEP_BATCH));
    } catch {
      // Archive anyway; see above.
    }
  }
}

/**
 * Archives or restores a session over HTTP, optionally setting its title in the same update,
 * after the server plugin stamped its activity time, so the row keeps its date. Every archive
 * and restore goes through here, or through {@link keepActivity} once for a batch followed by
 * `setArchived` for each.
 */
export async function archiveKeepingDate(
  client: SessionUpdater,
  keep: KeepActivity,
  sessionID: string,
  archived: boolean,
  title?: string
): Promise<void> {
  await keepActivity(keep, [sessionID]);
  await setArchived(client, sessionID, archived, title);
}
