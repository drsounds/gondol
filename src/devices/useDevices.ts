import { useQuery } from "@tanstack/react-query";
import { supabase } from "../supabase/client";
import type { Device } from "./device";

export const devicesQueryKey = ["devices"] as const;

/** The signed-in account's devices (devices/device.ts), most recently used first. */
export function useDevices() {
  return useQuery({
    queryKey: devicesQueryKey,
    queryFn: async () => {
      const { data, error } = await supabase.from("devices").select("*").order("last_seen_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as Device[];
    },
  });
}
