import { httpBase } from "./config";
import { supabase, isDemo } from "./supabase";

/**
 * Report a social event (friend request sent / request accepted) to
 * the Voxa server so it can push the OTHER phone if that app is
 * closed. Requests and acceptances are written client→Supabase, so
 * without this the server never learns they happened. Best-effort:
 * the server re-verifies the pair state before sending anything, and
 * skips recipients who are online (they see it live in the app).
 */
export async function reportSocialPush(to: string, kind: "request" | "accepted"): Promise<void> {
  if (isDemo) return;
  try {
    const base = httpBase();
    if (!base) return;
    const { data } = await supabase!.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    await fetch(`${base}/api/social-push`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ to, kind }),
      signal: AbortSignal.timeout(6_000),
    });
  } catch { /* a missed push is not worth an error in the UI */ }
}
