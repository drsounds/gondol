import { getSupabaseClient } from "../../../supabase/client";
import { lazy } from "../../../supabase/fetch";
import type { ProfilesDatabase } from "./types";

/** The shared client, typed with the profiles app's tables. */
export const supabase = lazy(() => getSupabaseClient<ProfilesDatabase>());
