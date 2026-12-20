import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./db";
import { mediaHost, type MediaFileLocation } from "../../../media/host";
import { entityUriScheme, toEntityUri } from "../../../entities/uri";
import { sessionUserId } from "../../../supabase/session";
import { useLibrary } from "../../library/models/library";
import type { ProfileRow } from "./types";

/**
 * Optional public and private user profiles. A profile is the row `profiles.id = user_id`, so its
 * entity URI (`<scheme>:user:<id>`) is the account's own. Following is saving that URI to the
 * library (saved_items): followers are the accounts that saved it, following the profiles an
 * account saved. Another user's profile, its images, counts and lists are read through
 * SECURITY DEFINER functions, which apply the profile's privacy settings.
 */

export const USERNAME_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Whether `value` can be a username: 3–32 lowercase letters and digits, single hyphens between. */
export function isValidUsername(value: string): boolean {
  return value.length >= 3 && value.length <= 32 && USERNAME_PATTERN.test(value);
}

/** What a user types, turned into the closest valid username ("Ada Lovelace!" → "ada-lovelace"). */
export function suggestUsername(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

export interface ProfileImage {
  id: string;
  name: string;
  src: string | null;
}

export interface ProfilePerson {
  id: string;
  username: string;
  slug: string;
  display_name: string;
  avatar: ProfileImage | null;
}

export interface ProfilePlaylist {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  is_public: boolean;
}

/** A profile as its page shows it. A count is null when its owner keeps it private. */
export interface ProfilePage {
  id: string;
  slug: string;
  username: string;
  display_name: string;
  bio: string | null;
  is_public: boolean;
  own: boolean;
  avatar: ProfileImage | null;
  header: ProfileImage | null;
  followers: number | null;
  following: number | null;
  show_followers: boolean;
  show_following: boolean;
  show_playlists: boolean;
}

/** The entity URI of a profile (`<scheme>:user:<id>`). */
export const profileUri = (id: string) => toEntityUri("user", id);

/** The prefix of every profile URI, for the functions that match saved items. */
const uriPrefix = () => `${entityUriScheme()}:user:`;

type RawImage = (MediaFileLocation & { id: string; name: string }) | null;

function toImage(raw: RawImage): ProfileImage | null {
  if (!raw) return null;
  return { id: raw.id, name: raw.name, src: mediaHost().mediaSrc(raw) };
}

interface RawPerson extends Omit<ProfilePerson, "avatar"> {
  avatar: RawImage;
}

interface RawPage extends Omit<ProfilePage, "avatar" | "header"> {
  avatar: RawImage;
  header: RawImage;
}

export const ownProfileQueryOptions = {
  queryKey: ["profiles", "own"],
  queryFn: async (): Promise<ProfileRow | null> => {
    const { data, error } = await supabase.from("profiles").select("*").eq("user_id", await sessionUserId()).maybeSingle();
    if (error) throw error;
    return data as ProfileRow | null;
  },
};

/** The signed-in user's own profile row, or null while they haven't made one. */
export function useOwnProfile() {
  return useQuery(ownProfileQueryOptions);
}

/** A profile by its username, slug, identifier or id; null when it doesn't exist or isn't visible to the viewer. */
export function profilePageQueryOptions(key: string) {
  return {
    queryKey: ["profiles", "page", key],
    queryFn: async (): Promise<ProfilePage | null> => {
      const { data, error } = await supabase.rpc("profile_page", { p_key: key, p_prefix: uriPrefix() });
      if (error) throw error;
      const raw = data as RawPage | null;
      return raw ? { ...raw, avatar: toImage(raw.avatar), header: toImage(raw.header) } : null;
    },
  };
}

export function useProfilePage(key: string) {
  return useQuery(profilePageQueryOptions(key));
}

/** The people who follow a profile (`followers`) or that it follows (`following`), as far as their profiles are public. */
export function useProfilePeople(key: string | undefined, kind: "followers" | "following", enabled = true) {
  return useQuery({
    queryKey: ["profiles", "people", key, kind],
    enabled: !!key && enabled,
    queryFn: async (): Promise<ProfilePerson[]> => {
      const { data, error } = await supabase.rpc("profile_people", { p_key: key!, p_kind: kind, p_prefix: uriPrefix() });
      if (error) throw error;
      return ((data ?? []) as RawPerson[]).map((p) => ({ ...p, avatar: toImage(p.avatar) }));
    },
  });
}

/** The playlists a profile shows: all of the owner's own, else the public ones when it shares them. */
export function useProfilePlaylists(key: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["profiles", "playlists", key],
    enabled: !!key && enabled,
    queryFn: async (): Promise<ProfilePlaylist[]> => {
      const { data, error } = await supabase.rpc("profile_playlists", { p_key: key! });
      if (error) throw error;
      return (data ?? []) as ProfilePlaylist[];
    },
  });
}

/** Public profiles (and the user's own), newest first, for the directory. */
export function useProfileDirectory() {
  return useQuery({
    queryKey: ["profiles", "directory"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, slug, username, display_name, is_public")
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as Pick<ProfileRow, "id" | "slug" | "username" | "display_name" | "is_public">[];
    },
  });
}

/** Follows or unfollows a profile: saving its URI to the library. */
export function useFollow(profile: { id: string; display_name: string } | undefined) {
  const library = useLibrary();
  const queryClient = useQueryClient();
  const uri = profile ? profileUri(profile.id) : "";
  return {
    following: !!profile && library.isSaved(uri),
    set: async (on: boolean) => {
      if (!profile) return;
      await library.setSaved(uri, on, profile.display_name);
      await queryClient.invalidateQueries({ queryKey: ["profiles"] });
    },
  };
}

export interface ProfileInput {
  username: string;
  display_name: string;
  bio: string;
  avatar_media_id: string | null;
  header_media_id: string | null;
  is_public: boolean;
  show_followers: boolean;
  show_following: boolean;
  show_playlists: boolean;
}

/** Creates the user's profile (its id is the account's) or updates it. */
export function useSaveProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ input, existing }: { input: ProfileInput; existing: ProfileRow | null }) => {
      const payload = { ...input, username: input.username.trim().toLowerCase(), display_name: input.display_name.trim(), bio: input.bio.trim() || null };
      if (existing) {
        const { error } = await supabase.from("profiles").update(payload).eq("id", existing.id);
        if (error) throw error;
        return existing.id;
      }
      const user_id = await sessionUserId();
      const { error } = await supabase.from("profiles").insert({ id: user_id, user_id, ...payload });
      if (error) throw error;
      return user_id;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["profiles"] }),
  });
}

export function useDeleteProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("profiles").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["profiles"] }),
  });
}
