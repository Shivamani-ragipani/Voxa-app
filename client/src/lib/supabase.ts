import { createClient } from "@supabase/supabase-js";
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
export const isDemo = !url || !anon || import.meta.env.VITE_DEMO_MODE === "true";
export const supabase = isDemo ? null : createClient(url!, anon!);
/** A release build that declares production (VITE_DEMO_MODE=false) but is
 *  missing its Supabase config must say so, never silently become the demo. */
export const configBroken = import.meta.env.PROD && import.meta.env.VITE_DEMO_MODE === "false" && (!url || !anon);
