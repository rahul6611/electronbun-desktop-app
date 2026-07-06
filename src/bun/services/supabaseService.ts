import { createClient } from "@supabase/supabase-js";
import * as db from "../sqlite/db";

const supabaseUrl = process.env.VITE_SUPABASE_URL;
const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  console.error("[SupabaseService] Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY in environment.");
}

export const supabase = createClient(supabaseUrl || "", supabaseAnonKey || "", {
  auth: {
    persistSession: false,
    autoRefreshToken: true,
  },
});

// Keep local SQLite session cache in sync with token changes (including auto-refreshes)
supabase.auth.onAuthStateChange(async (event, session) => {
  console.log(`[SupabaseService] Auth state changed: ${event}`);
  if (session) {
    try {
      const now = new Date().toISOString();
      db.execute("DELETE FROM sessions");
      db.execute(
        "INSERT INTO sessions (id, user_id, session_data, created_at) VALUES (?, ?, ?, ?)",
        [session.access_token, session.user.id, JSON.stringify(session), now]
      );
      console.log("[SupabaseService] Local SQLite session cache updated successfully.");

      // Dynamically load syncEngine to prevent circular imports, then setup realtime WebSocket listener
      const { syncEngine } = require("../sync/syncEngine");
      syncEngine.setupRealtimeListener();
    } catch (err) {
      console.error("[SupabaseService] Failed to cache session in SQLite:", err);
    }
  } else if (event === "SIGNED_OUT") {
    try {
      db.execute("DELETE FROM sessions");
      console.log("[SupabaseService] Local SQLite session cache cleared.");

      // Dynamically load syncEngine to clear realtime WebSocket listener
      const { syncEngine } = require("../sync/syncEngine");
      syncEngine.removeRealtimeListener();
    } catch (err) {
      console.error("[SupabaseService] Failed to clear SQLite session cache:", err);
    }
  }
});

// Map local SQLite table names to Supabase PostgreSQL table names
export const TABLE_NAME_MAP: Record<string, string> = {
  users: "users",
  student_instructor_links: "student_instructor_links",
  shared_items: "shared_items",
  music_items: "music_items",
  courses: "modules",                         // SQLite courses -> Supabase modules
  lessons: "student_module_assignments",      // SQLite lessons -> Supabase student_module_assignments
  uploads: "music_item_uploads",              // SQLite uploads -> Supabase music_item_uploads
  comments: "media_comments",                 // SQLite comments -> Supabase media_comments
  community_posts: "community_posts",
  exercise_collections: "exercise_collections",
  gat_bandish_entries: "gat_bandish_entries",
  gat_bandish_media: "gat_bandish_media",
};

/**
 * Resolves local table name to Supabase table name
 */
export function getSupabaseTableName(localTable: string): string | null {
  return TABLE_NAME_MAP[localTable] || null;
}

/**
 * Set the Supabase authentication session.
 * Used during synchronisation to perform requests on behalf of the logged-in user.
 */
export async function setSupabaseSession(accessToken: string, refreshToken: string) {
  try {
    const { error } = await supabase.auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken,
    });
    if (error) throw error;
    console.log("[SupabaseService] Successfully set active user session.");
  } catch (error) {
    console.error("[SupabaseService] Error setting session:", error);
  }
}

/**
 * Signs in a user with email and password via Supabase.
 */
export async function signIn(email: string, password: string) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });
  if (error) throw error;
  return data;
}

/**
 * Signs up a user via Supabase.
 */
export async function signUp(email: string, password: string, metadata: any) {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: metadata,
    },
  });
  if (error) throw error;
  return data;
}

/**
 * Signs out the current user via Supabase.
 */
export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

const CREATED_AT_ONLY_TABLES = new Set(["student_instructor_links", "shared_items", "lessons"]);

/**
 * Pulls newer records from a Supabase table.
 */
export async function pullUpdates(localTable: string, lastPulledAt: string | null) {
  const supabaseTable = getSupabaseTableName(localTable);
  if (!supabaseTable) {
    console.warn(`[SupabaseService] Skipping pull for unsupported table: ${localTable}`);
    return [];
  }

  const timestampColumn = CREATED_AT_ONLY_TABLES.has(localTable) ? "created_at" : "updated_at";

  try {
    let query = supabase.from(supabaseTable).select("*");
    
    if (lastPulledAt) {
      // Fetch only items modified after the last pulled timestamp
      query = query.gt(timestampColumn, lastPulledAt);
    }
    
    // Sort ascending so we process modifications chronologically
    query = query.order(timestampColumn, { ascending: true });

    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  } catch (error) {
    console.error(`[SupabaseService] Error pulling updates for ${localTable}:`, error);
    throw error;
  }
}

/**
 * Pulls all active record IDs from a Supabase table.
 */
export async function pullAllIds(localTable: string): Promise<string[]> {
  const supabaseTable = getSupabaseTableName(localTable);
  if (!supabaseTable) {
    console.warn(`[SupabaseService] Skipping ID pull for unsupported table: ${localTable}`);
    return [];
  }

  try {
    const { data, error } = await supabase.from(supabaseTable).select("id");
    if (error) throw error;
    return (data || []).map((row: any) => String(row.id));
  } catch (error) {
    console.error(`[SupabaseService] Error pulling IDs for ${localTable}:`, error);
    throw error;
  }
}

/**
 * Checks if there is an active authenticated user session.
 */
export async function getActiveSession() {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    return session;
  } catch (error) {
    console.error("[SupabaseService] Error getting session:", error);
    return null;
  }
}

/**
 * Upserts a record into Supabase.
 */
export async function pushInsertOrUpdate(localTable: string, recordId: string, payload: any) {
  const supabaseTable = getSupabaseTableName(localTable);
  if (!supabaseTable) {
    console.warn(`[SupabaseService] Skipping push for unsupported table: ${localTable}`);
    return;
  }

  try {
    // Format payload to match Supabase's expectations if we did local mappings.
    // e.g. mapping fields or renaming columns if needed.
    const supabasePayload = { ...payload };
    
    // Ensure the ID is set correctly
    supabasePayload.id = recordId;

    const { error } = await supabase
      .from(supabaseTable)
      .upsert(supabasePayload);
      
    if (error) throw error;
    console.log(`[SupabaseService] Successfully pushed upsert to ${supabaseTable} for record ID: ${recordId}`);
  } catch (error) {
    console.error(`[SupabaseService] Error pushing upsert to ${localTable} (ID: ${recordId}):`, error);
    throw error;
  }
}

/**
 * Deletes a record from Supabase.
 */
export async function pushDelete(localTable: string, recordId: string) {
  const supabaseTable = getSupabaseTableName(localTable);
  if (!supabaseTable) {
    console.warn(`[SupabaseService] Skipping delete push for unsupported table: ${localTable}`);
    return;
  }

  try {
    const { error } = await supabase
      .from(supabaseTable)
      .delete()
      .eq("id", recordId);
      
    if (error) throw error;
    console.log(`[SupabaseService] Successfully pushed delete to ${supabaseTable} for record ID: ${recordId}`);
  } catch (error) {
    console.error(`[SupabaseService] Error pushing delete to ${localTable} (ID: ${recordId}):`, error);
    throw error;
  }
}
