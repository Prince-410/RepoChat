/**
 * Server-side, single-use OAuth state ledger.
 *
 * Raw state values are intentionally never persisted. The provider receives
 * the nonce in the authorization URL, while this service stores only its
 * SHA-256 digest and atomically marks a matching live record as consumed.
 */

import { sha256Hex } from "../../core/crypto";
import { AppError } from "../../core/errors";
import { getDb } from "../../db/supabase";

export async function recordOAuthState(
  sessionId: string,
  state: string,
  expiresAtEpochSeconds: number,
): Promise<void> {
  const expiresAt = new Date(expiresAtEpochSeconds * 1000);
  if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
    throw new AppError("INTERNAL_ERROR", { logReason: "invalid OAuth state expiry" });
  }

  const { error } = await getDb()
    .from("oauth_states")
    .insert({
      session_id: sessionId,
      state_hash: await sha256Hex(state),
      expires_at: expiresAt.toISOString(),
    });
  if (error) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: `could not record OAuth state: ${error.code ?? "unknown"} ${error.message}`,
    });
  }
}

/** Returns false when a state is unknown, expired, already consumed, or bound to another session. */
export async function consumeOAuthState(sessionId: string, state: string): Promise<boolean> {
  const { data, error } = await getDb()
    .from("oauth_states")
    .update({ consumed_at: new Date().toISOString() })
    .eq("session_id", sessionId)
    .eq("state_hash", await sha256Hex(state))
    .is("consumed_at", null)
    .gt("expires_at", new Date().toISOString())
    .select("id");

  if (error) {
    throw new AppError("INTERNAL_ERROR", {
      logReason: `could not consume OAuth state: ${error.code ?? "unknown"} ${error.message}`,
    });
  }
  return Array.isArray(data) && data.length === 1;
}
