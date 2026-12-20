/** The profiles app's tables and functions (the host's migrations create them; see docs/guide/profiles.md). */
export type ProfileRow = {
  id: string;
  user_id: string;
  identifier: string;
  slug: string;
  username: string;
  display_name: string;
  bio: string | null;
  avatar_media_id: string | null;
  header_media_id: string | null;
  is_public: boolean;
  show_followers: boolean;
  show_following: boolean;
  show_playlists: boolean;
  created_at: string;
  updated_at: string;
};

type ProfileWritable = Omit<ProfileRow, "identifier" | "slug" | "created_at" | "updated_at">;

export type ProfilesDatabase = {
  public: {
    Tables: {
      profiles: {
        Row: ProfileRow;
        Insert: Partial<ProfileWritable> & { id: string; user_id: string; username: string; display_name: string };
        Update: Partial<ProfileWritable>;
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      profile_page: { Args: { p_key: string; p_prefix: string }; Returns: unknown };
      profile_people: { Args: { p_key: string; p_kind: string; p_prefix: string }; Returns: unknown };
      profile_playlists: { Args: { p_key: string }; Returns: unknown };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
