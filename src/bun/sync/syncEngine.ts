import * as db from "../sqlite/db";
import * as supabaseService from "../services/supabaseService";
import { randomUUID } from "crypto";

export interface SyncStatus {
  isOnline: boolean;
  lastSyncedAt: string | null;
  pendingChangesCount: number;
  status: "idle" | "syncing" | "error";
  lastError?: string;
}

class SyncEngine {
  private isOnline: boolean = false;
  private isSyncing: boolean = false;
  private syncInterval: number = 30000; // 30 seconds
  private timer: Timer | null = null;
  private statusListeners: ((status: SyncStatus) => void)[] = [];
  private isStarted: boolean = false;
  private dbListeners: ((table: string) => void)[] = [];
  private syncDebounceTimer: any = null;
  private realtimeChannel: any = null;

  constructor() {
    // Session is restored and engine started explicitly in index.ts on startup
  }

  /**
   * Starts the Sync Engine scheduler and connectivity check loop.
   */
  public async start() {
    if (this.isStarted) return;
    this.isStarted = true;

    console.log("[SyncEngine] Starting Sync Engine...");
    
    // Check initial internet connection
    await this.checkConnectivity();

    // Start connectivity checking loop
    setInterval(() => this.checkConnectivity(), 3000); // Check every 3 seconds

    // Setup periodic sync
    this.startScheduler();

    // Setup real-time listener to trigger sync instantly when remote database changes
    this.setupRealtimeListener();

    // Trigger initial sync in background
    this.sync().catch(err => {
      console.error("[SyncEngine] Initial sync error:", err);
    });
  }

  /**
   * Sets up real-time listener to trigger sync instantly when remote database changes.
   */
  public setupRealtimeListener() {
    if (this.realtimeChannel) {
      console.log("[SyncEngine] Supabase Realtime listener is already active. Skipping setup.");
      return;
    }

    console.log("[SyncEngine] Setting up Supabase Realtime listener for remote changes...");
    
    // Dynamically require to avoid circular dependencies
    const { supabase } = require("../services/supabaseService");
    
    this.realtimeChannel = supabase
      .channel("sync-engine-realtime")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public"
        },
        (payload: any) => {
          console.log(`[SyncEngine] Real-time change detected on table: ${payload.table}. Triggering pull sync...`);
          // Trigger sync immediately to pull remote changes and push any local updates
          this.sync().catch(err => console.error("[SyncEngine] Real-time sync trigger failed:", err));
        }
      )
      .subscribe((status: string) => {
        console.log(`[SyncEngine] Supabase Realtime subscription status: ${status}`);
      });
  }

  /**
   * Cleans up the real-time Supabase listener when signing out.
   */
  public removeRealtimeListener() {
    if (this.realtimeChannel) {
      console.log("[SyncEngine] Removing Supabase Realtime listener...");
      const { supabase } = require("../services/supabaseService");
      try {
        supabase.removeChannel(this.realtimeChannel);
      } catch (err) {
        console.warn("[SyncEngine] Error removing channel:", err);
      }
      this.realtimeChannel = null;
    }
  }

  /**
   * Subscribes a listener to receive sync status changes.
   */
  public onStatusChanged(callback: (status: SyncStatus) => void) {
    this.statusListeners.push(callback);
    // Send current status immediately
    callback(this.getSyncStatus());
  }

  /**
   * Broadcasts status updates to all registered listeners.
   */
  private broadcastStatus(lastError?: string) {
    const status = this.getSyncStatus(lastError);
    for (const listener of this.statusListeners) {
      try {
        listener(status);
      } catch (err) {
        console.error("[SyncEngine] Error in status listener:", err);
      }
    }
  }

  /**
   * Subscribes a listener to receive database change notifications.
   */
  public onDatabaseChanged(callback: (table: string) => void) {
    this.dbListeners.push(callback);
  }

  /**
   * Broadcasts database change notifications to all listeners.
   */
  public notifyDatabaseChanged(table: string) {
    for (const listener of this.dbListeners) {
      try {
        listener(table);
      } catch (err) {
        console.error("[SyncEngine] Error in database change listener:", err);
      }
    }
  }

  /**
   * Returns current synchronization status.
   */
  public getSyncStatus(lastError?: string): SyncStatus {
    const pendingCount = db.queryOne<{ count: number }>(
      "SELECT COUNT(*) as count FROM sync_queue WHERE synced = 0"
    );
    const lastSynced = db.queryOne<{ value: string }>(
      "SELECT value FROM metadata WHERE key = 'last_synced_at'"
    );

    return {
      isOnline: this.isOnline,
      lastSyncedAt: lastSynced ? lastSynced.value : null,
      pendingChangesCount: pendingCount ? pendingCount.count : 0,
      status: this.isSyncing ? "syncing" : lastError ? "error" : "idle",
      lastError,
    };
  }

  /**
   * Starts the periodic synchronization scheduler.
   */
  public startScheduler() {
    if (this.timer) {
      clearInterval(this.timer);
    }
    this.timer = setInterval(() => {
      console.log("[SyncEngine] Periodic sync triggered.");
      this.sync().catch(err => console.error("[SyncEngine] Sync scheduled run failed:", err));
    }, this.syncInterval);
  }

  /**
   * Manually sets sync interval.
   */
  public setSyncInterval(ms: number) {
    this.syncInterval = ms;
    this.startScheduler();
  }

  /**
   * Detects internet connectivity by pinging Supabase endpoint.
   */
  public async checkConnectivity(): Promise<boolean> {
    const wasOnline = this.isOnline;
    try {
      // Direct lightweight ping via fetch to Supabase URL
      const supabaseUrl = process.env.VITE_SUPABASE_URL;
      if (!supabaseUrl) throw new Error("No URL configured");

      const controller = new AbortController();
      const id = setTimeout(() => controller.abort(), 5000);

      const response = await fetch(`${supabaseUrl}/rest/v1/`, {
        method: "GET",
        headers: { apikey: process.env.VITE_SUPABASE_ANON_KEY || "" },
        signal: controller.signal
      });
      clearTimeout(id);

      this.isOnline = response.status === 200 || response.status === 401; // 401 means reached but unauth, which is fine for connection test
    } catch (err) {
      this.isOnline = false;
    }

    if (wasOnline !== this.isOnline) {
      console.log(`[SyncEngine] Connectivity state changed. Online: ${this.isOnline}`);
      this.broadcastStatus();
      if (this.isOnline && !wasOnline) {
        console.log("[SyncEngine] Connection restored. Triggering immediate synchronization...");
        this.sync().catch(err => console.error("[SyncEngine] Sync on reconnect failed:", err));
      }
    }

    return this.isOnline;
  }

  /**
   * Triggers a full synchronization run.
   */
  public async sync(): Promise<boolean> {
    if (this.isSyncing) {
      console.log("[SyncEngine] Sync is already in progress. Skipping.");
      return false;
    }

    if (!this.isOnline) {
      console.log("[SyncEngine] Offline. Skipping sync.");
      return false;
    }

    // Ensure we have an active user session in Supabase before syncing
    const session = await supabaseService.getActiveSession();
    if (!session) {
      console.log("[SyncEngine] No active user session. Skipping sync.");
      return false;
    }

    console.log("[SyncEngine] Sync started...");
    this.isSyncing = true;
    this.broadcastStatus();

    try {
      // 1. Upload local changes to Supabase
      await this.uploadChanges();

      // 2. Download remote changes from Supabase
      await this.downloadUpdates();

      // 3. Synchronize deletions from Supabase
      await this.syncDeletions();

      // 4. Update sync metadata
      const nowStr = new Date().toISOString();
      db.execute(
        "INSERT INTO metadata (key, value) VALUES ('last_synced_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [nowStr]
      );

      this.isSyncing = false;
      this.broadcastStatus();
      console.log("[SyncEngine] Sync completed successfully.");
      return true;
    } catch (err: any) {
      console.error("[SyncEngine] Sync failed with error:", err);
      this.isSyncing = false;
      this.broadcastStatus(err.message || String(err));
      return false;
    }
  }

  /**
   * Upload Engine: Pushes unsynced changes to Supabase
   */
  private async uploadChanges() {
    console.log("[SyncEngine] Uploading pending changes...");
    
    // Fetch all unsynced queue items in order that haven't failed too many times
    const queue = db.query<any>(
      "SELECT * FROM sync_queue WHERE synced = 0 AND retry_count < 5 ORDER BY created_at ASC"
    );

    if (queue.length === 0) {
      console.log("[SyncEngine] No pending changes to upload.");
      return;
    }

    const now = Date.now();
    const readyItems = queue.filter(item => {
      if (item.retry_count === 0) return true;
      // Exponential backoff: wait 2^retry_count * 2 seconds before retrying
      const lastAttempt = new Date(item.updated_at).getTime();
      const backoffMs = Math.pow(2, item.retry_count) * 2000;
      return now - lastAttempt >= backoffMs;
    });

    if (readyItems.length === 0) {
      console.log("[SyncEngine] Pending changes exist but are currently in backoff cooling period.");
      return;
    }

    console.log(`[SyncEngine] Found ${readyItems.length} changes ready to upload.`);

    for (const item of readyItems) {
      try {
        const payload = JSON.parse(item.payload);
        
        if (item.operation === "UPLOAD_MEDIA") {
          await this.uploadMediaItem(payload);
        } else {
          const supabaseTable = supabaseService.getSupabaseTableName(item.table_name);
          if (!supabaseTable) {
            throw new Error(`Unsupported sync table: ${item.table_name}`);
          }

          if (item.operation === "INSERT" || item.operation === "UPDATE") {
            const supabasePayload = this.toSupabaseRecord(item.table_name, payload);
            await supabaseService.pushInsertOrUpdate(item.table_name, item.record_id, supabasePayload);
          } else if (item.operation === "DELETE") {
            await supabaseService.pushDelete(item.table_name, item.record_id);
          }
        }

        // Mark queue item as synced
        db.execute(
          "UPDATE sync_queue SET synced = 1, updated_at = ? WHERE id = ?",
          [new Date().toISOString(), item.id]
        );
      } catch (err: any) {
        console.error(`[SyncEngine] Failed to upload queue item ${item.id}:`, err);
        
        // Update retry count and error details
        const errorMsg = err.message || String(err);
        db.execute(
          "UPDATE sync_queue SET retry_count = retry_count + 1, last_error = ?, updated_at = ? WHERE id = ?",
          [errorMsg, new Date().toISOString(), item.id]
        );
        
        // Halt queue processing to prevent out-of-order execution errors (e.g. dependencies)
        throw new Error(`Upload halted due to failure: ${errorMsg}`);
      }
    }
  }

  /**
   * Uploads local file to Cloudinary and swaps URLs in SQLite tables and pending queue payloads
   */
  private async uploadMediaItem(payload: { localPath: string; fileName: string; fileType: string; fileUrl: string }) {
    const cloudName = process.env.VITE_CLOUDINARY_CLOUD_NAME;
    const uploadPreset = process.env.VITE_CLOUDINARY_UPLOAD_PRESET;

    if (!cloudName || !uploadPreset) {
      throw new Error("Missing Cloudinary configuration in environment (VITE_CLOUDINARY_CLOUD_NAME or VITE_CLOUDINARY_UPLOAD_PRESET).");
    }

    console.log(`[SyncEngine] Uploading media file to Cloudinary: ${payload.localPath}`);
    const file = Bun.file(payload.localPath);
    if (!(await file.exists())) {
      throw new Error(`Cached media file not found at path: ${payload.localPath}`);
    }

    const formData = new FormData();
    formData.append("file", file);
    formData.append("upload_preset", uploadPreset);

    const resourceType = payload.fileType.startsWith("video") ? "video" :
                         payload.fileType.startsWith("audio") ? "video" :
                         payload.fileType.startsWith("image") ? "image" :
                         payload.fileType === "application/pdf" ? "image" : "auto";

    const url = `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`;
    const res = await fetch(url, {
      method: "POST",
      body: formData
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Cloudinary API error: ${res.status} - ${text}`);
    }

    const response = await res.json();
    const secureUrl = response.secure_url;
    console.log(`[SyncEngine] Cloudinary upload successful. Secure URL: ${secureUrl}`);

    // Update SQLite tables and push changes to Supabase
    await this.updateLocalAndRemoteUrl("uploads", "url", payload.fileUrl, secureUrl);
    await this.updateLocalAndRemoteUrl("community_posts", "media_url", payload.fileUrl, secureUrl);
    await this.updateLocalAndRemoteUrl("music_items", "hero_image", payload.fileUrl, secureUrl);
    await this.updateLocalAndRemoteUrl("exercise_collections", "hero_image", payload.fileUrl, secureUrl);
    await this.updateLocalAndRemoteUrl("gat_bandish_media", "url", payload.fileUrl, secureUrl);
    await this.updateLocalAndRemoteUrl("gat_bandish_entries", "audio_url", payload.fileUrl, secureUrl);

    // Update pending sync queue items payloads
    const pendingQueue = db.query<any>("SELECT id, payload FROM sync_queue WHERE synced = 0");
    for (const qItem of pendingQueue) {
      if (qItem.payload && qItem.payload.includes(payload.fileUrl)) {
        const updatedPayload = qItem.payload.replaceAll(payload.fileUrl, secureUrl);
        db.execute("UPDATE sync_queue SET payload = ? WHERE id = ?", [updatedPayload, qItem.id]);
      }
    }
  }

  /**
   * Helper to update SQLite column and push changes to Supabase
   */
  private async updateLocalAndRemoteUrl(tableName: string, urlColumn: string, oldUrl: string, newUrl: string) {
    const rows = db.query<any>(`SELECT * FROM ${tableName} WHERE ${urlColumn} = ?`, [oldUrl]);
    if (rows.length > 0) {
      db.execute(`UPDATE ${tableName} SET ${urlColumn} = ? WHERE ${urlColumn} = ?`, [newUrl, oldUrl]);
      this.notifyDatabaseChanged(tableName);

      for (const row of rows) {
        const updatedRow = { ...row };
        updatedRow[urlColumn] = newUrl;
        const supabasePayload = this.toSupabaseRecord(tableName, updatedRow);
        
        try {
          console.log(`[SyncEngine] Pushing updated URL for ${tableName}:${row["id"]} to Supabase`);
          await supabaseService.pushInsertOrUpdate(tableName, row["id"], supabasePayload);
        } catch (err) {
          console.error(`[SyncEngine] Failed to push updated URL for ${tableName}:${row["id"]} to Supabase:`, err);
        }
      }
    }
  }

  /**
   * Download Engine: Pulls new records from Supabase and merges them
   */
  private async downloadUpdates() {
    console.log("[SyncEngine] Downloading remote changes...");

    const tablesToSync = Object.keys(supabaseService.TABLE_NAME_MAP);

    for (const localTable of tablesToSync) {
      const metaKey = `last_pulled_at_${localTable}`;

      // Self-healing: if the local table is completely empty, reset the pull timestamp to force a full re-sync
      try {
        const localCount = db.queryOne<{ count: number }>(`SELECT COUNT(*) as count FROM ${localTable}`);
        if (!localCount || localCount.count === 0) {
          console.log(`[SyncEngine] Local table ${localTable} is empty. Resetting last pulled timestamp to force full synchronization.`);
          db.execute("DELETE FROM metadata WHERE key = ?", [metaKey]);
        }
      } catch (err) {
        console.error(`[SyncEngine] Failed to check local count for self-healing on ${localTable}:`, err);
      }

      // 1. Get last pulled time for this specific table
      const lastPulledMeta = db.queryOne<{ value: string }>(
        "SELECT value FROM metadata WHERE key = ?",
        [metaKey]
      );
      const lastPulledAt = lastPulledMeta ? lastPulledMeta.value : null;

      console.log(`[SyncEngine] Pulling updates for ${localTable} since ${lastPulledAt || "beginning"}...`);
      const updates = await supabaseService.pullUpdates(localTable, lastPulledAt);

      if (updates.length === 0) {
        console.log(`[SyncEngine] No updates for ${localTable}.`);
        continue;
      }

      console.log(`[SyncEngine] Received ${updates.length} records for ${localTable}. Merging...`);

      // We run merges inside a transaction
      db.transaction(() => {
        let maxUpdatedAt = lastPulledAt;

        for (const remoteRecord of updates) {
          const remoteSqliteRecord = this.toSqliteRecord(localTable, remoteRecord);
          const recordId = remoteSqliteRecord.id;
          const remoteUpdatedAt = remoteSqliteRecord.updated_at || remoteSqliteRecord.created_at;

          // Track the latest remote update time
          if (!maxUpdatedAt || remoteUpdatedAt > maxUpdatedAt) {
            maxUpdatedAt = remoteUpdatedAt;
          }

          // Check if record exists locally
          const localRecord = db.queryOne(
            `SELECT * FROM ${localTable} WHERE id = ?`,
            [recordId]
          );

          if (localRecord) {
            // Check if there's an unsynced local change for this record in queue
            const inQueue = db.queryOne(
              "SELECT id FROM sync_queue WHERE table_name = ? AND record_id = ? AND synced = 0 LIMIT 1",
              [localTable, recordId]
            );

            if (inQueue) {
              // Conflict! Both local and remote are updated.
              // Apply Conflict Resolver: Last Write Wins based on updated_at
              const localUpdatedAt = localRecord.updated_at || localRecord.created_at;
              
              if (remoteUpdatedAt > localUpdatedAt) {
                console.log(`[SyncEngine] Conflict on ${localTable}:${recordId}. Server is newer (${remoteUpdatedAt} > ${localUpdatedAt}). Server Wins.`);
                this.saveRecordToSqlite(localTable, remoteSqliteRecord, true);
              } else {
                console.log(`[SyncEngine] Conflict on ${localTable}:${recordId}. Client is newer or equal (${localUpdatedAt} >= ${remoteUpdatedAt}). Client Wins. Client changes will upload during next run.`);
              }
            } else {
              // No conflict. Simple update from server
              this.saveRecordToSqlite(localTable, remoteSqliteRecord, true);
            }
          } else {
            // New record. Simple insert
            this.saveRecordToSqlite(localTable, remoteSqliteRecord, false);
          }
        }

        // Update last pulled metadata
        if (maxUpdatedAt) {
          db.execute(
            "INSERT INTO metadata (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [metaKey, maxUpdatedAt]
          );
        }
      });

      // Notify database change listener that we merged new data for this table
      this.notifyDatabaseChanged(localTable);
    }
  }

  /**
   * Helper: Inserts or Updates SQLite database tables directly.
   * Note: 'isSyncPull = true' means this update comes from the server, 
   * so we must NOT insert a sync_queue entry!
   */
  private saveRecordToSqlite(table: string, record: any, isUpdate: boolean) {
    // Dynamically retrieve valid columns for this table from SQLite
    const validCols = db.getTableColumns(table);
    if (validCols.length === 0) {
      console.warn(`[SyncEngine] No columns found for table: ${table}. Skipping write.`);
      return;
    }

    // Filter incoming payload keys to match local columns
    const filteredRecord: Record<string, any> = {};
    for (const key of Object.keys(record)) {
      if (validCols.includes(key)) {
        filteredRecord[key] = record[key];
      }
    }

    const keys = Object.keys(filteredRecord);
    if (keys.length === 0) return;

    const placeholders = keys.map(() => "?").join(", ");
    
    if (isUpdate) {
      const setClause = keys.map(k => `${k} = ?`).join(", ");
      const values = [...Object.values(filteredRecord), filteredRecord.id];
      db.execute(
        `UPDATE ${table} SET ${setClause} WHERE id = ?`,
        values
      );
    } else {
      const values = Object.values(filteredRecord);
      db.execute(
        `INSERT INTO ${table} (${keys.join(", ")}) VALUES (${placeholders})`,
        values
      );
    }
  }

  /**
   * Maps SQLite local schema fields (e.g. JSON strings) to Supabase's JS objects.
   */
  private toSupabaseRecord(table: string, sqliteRecord: any): any {
    const record = { ...sqliteRecord };

    if (table === "users") {
      if (typeof record.music_sub_style_types === "string") {
        record.music_sub_style_types = JSON.parse(record.music_sub_style_types);
      }
      if (typeof record.preferences === "string") {
        record.preferences = JSON.parse(record.preferences);
      }
      if (typeof record.hidden_system_defaults === "string") {
        record.hidden_system_defaults = JSON.parse(record.hidden_system_defaults);
      }
      if (typeof record.shared_items_from_students === "string") {
        record.shared_items_from_students = JSON.parse(record.shared_items_from_students);
      }
    } else if (table === "shared_items") {
      if (typeof record.edit_access_gat_bandish_ids === "string") {
        record.edit_access_gat_bandish_ids = JSON.parse(record.edit_access_gat_bandish_ids);
      }
      record.has_edit_access = record.has_edit_access === 1;
    } else if (table === "student_instructor_links") {
      record.active_status = record.active_status === 1;
    } else if (table === "music_items") {
      if (typeof record.detail_table === "string") {
        record.detail_table = JSON.parse(record.detail_table);
      }
      if (typeof record.music_sub_style_types === "string") {
        record.music_sub_style_types = JSON.parse(record.music_sub_style_types);
      }
      record.is_system_default = record.is_system_default === 1;
    } else if (table === "courses") {
      if (typeof record.module_content === "string") {
        record.module_content = JSON.parse(record.module_content);
      }
    } else if (table === "lessons") {
      record.completed = record.completed === 1;
    } else if (table === "uploads") {
      if (typeof record.likes === "string") {
        record.likes = JSON.parse(record.likes);
      }
    } else if (table === "community_posts") {
      if (typeof record.likes === "string") {
        record.likes = JSON.parse(record.likes);
      }
    } else if (table === "gat_bandish_media") {
      if (typeof record.likes === "string") {
        record.likes = JSON.parse(record.likes);
      }
    } else if (table === "exercise_collections") {
      if (typeof record.exercises === "string") record.exercises = JSON.parse(record.exercises);
      if (typeof record.pattern_input === "string") record.pattern_input = JSON.parse(record.pattern_input);
      if (typeof record.levels === "string") record.levels = JSON.parse(record.levels);
      if (typeof record.images === "string") record.images = JSON.parse(record.images);
      if (typeof record.edit_access_student_ids === "string") record.edit_access_student_ids = JSON.parse(record.edit_access_student_ids);
      record.has_stroke = record.has_stroke === 1;
      record.is_system_default = record.is_system_default === 1;
    }

    return record;
  }

  /**
   * Maps Supabase's JS objects to SQLite compatible formats (e.g. JSON strings).
   */
  private toSqliteRecord(table: string, supabaseRecord: any): any {
    const record = { ...supabaseRecord };

    if (table === "users") {
      if (record.music_sub_style_types && typeof record.music_sub_style_types !== "string") {
        record.music_sub_style_types = JSON.stringify(record.music_sub_style_types);
      }
      if (record.preferences && typeof record.preferences !== "string") {
        record.preferences = JSON.stringify(record.preferences);
      }
      if (record.hidden_system_defaults && typeof record.hidden_system_defaults !== "string") {
        record.hidden_system_defaults = JSON.stringify(record.hidden_system_defaults);
      }
      if (record.shared_items_from_students && typeof record.shared_items_from_students !== "string") {
        record.shared_items_from_students = JSON.stringify(record.shared_items_from_students);
      }
    } else if (table === "shared_items") {
      if (record.edit_access_gat_bandish_ids && typeof record.edit_access_gat_bandish_ids !== "string") {
        record.edit_access_gat_bandish_ids = JSON.stringify(record.edit_access_gat_bandish_ids);
      }
      record.has_edit_access = record.has_edit_access ? 1 : 0;
    } else if (table === "student_instructor_links") {
      record.active_status = record.active_status ? 1 : 0;
    } else if (table === "music_items") {
      if (record.detail_table && typeof record.detail_table !== "string") {
        record.detail_table = JSON.stringify(record.detail_table);
      }
      if (record.music_sub_style_types && typeof record.music_sub_style_types !== "string") {
        record.music_sub_style_types = JSON.stringify(record.music_sub_style_types);
      }
      record.is_system_default = record.is_system_default ? 1 : 0;
    } else if (table === "courses") {
      if (record.module_content && typeof record.module_content !== "string") {
        record.module_content = JSON.stringify(record.module_content);
      }
    } else if (table === "lessons") {
      record.completed = record.completed ? 1 : 0;
    } else if (table === "uploads") {
      if (record.likes && typeof record.likes !== "string") {
        record.likes = JSON.stringify(record.likes);
      }
    } else if (table === "community_posts") {
      if (record.likes && typeof record.likes !== "string") {
        record.likes = JSON.stringify(record.likes);
      }
    } else if (table === "gat_bandish_media") {
      if (record.likes && typeof record.likes !== "string") {
        record.likes = JSON.stringify(record.likes);
      }
    } else if (table === "exercise_collections") {
      if (record.exercises && typeof record.exercises !== "string") record.exercises = JSON.stringify(record.exercises);
      if (record.pattern_input && typeof record.pattern_input !== "string") record.pattern_input = JSON.stringify(record.pattern_input);
      if (record.levels && typeof record.levels !== "string") record.levels = JSON.stringify(record.levels);
      if (record.images && typeof record.images !== "string") record.images = JSON.stringify(record.images);
      if (record.edit_access_student_ids && typeof record.edit_access_student_ids !== "string") record.edit_access_student_ids = JSON.stringify(record.edit_access_student_ids);
      record.has_stroke = record.has_stroke ? 1 : 0;
      record.is_system_default = record.is_system_default ? 1 : 0;
    }

    return record;
  }

  /**
   * Sync Deletions: Pulls active IDs from Supabase and deletes local records that are no longer present on the server,
   * while making sure not to delete records that are currently pending upload.
   */
  private async syncDeletions() {
    console.log("[SyncEngine] Synchronizing deletions from server...");

    const tablesToSync = Object.keys(supabaseService.TABLE_NAME_MAP);

    for (const localTable of tablesToSync) {
      try {
        console.log(`[SyncEngine] Syncing deletions for ${localTable}...`);
        
        // 1. Fetch all active IDs from Supabase
        const remoteIds = await supabaseService.pullAllIds(localTable);
        const remoteIdSet = new Set(remoteIds);

        // 2. Fetch all local IDs from SQLite
        const localRecords = db.query<{ id: string }>(`SELECT id FROM ${localTable}`);
        const localIds = localRecords.map(r => String(r.id));

        // 3. Find IDs present locally but missing remotely
        const missingIds = localIds.filter(id => !remoteIdSet.has(id));

        if (missingIds.length === 0) {
          continue;
        }

        // 4. Exclude IDs that are currently in the local sync queue (pending upload/creation)
        // This prevents us from deleting newly created local-offline records before they have synced.
        const pendingQueue = db.query<{ record_id: string }>(
          `SELECT record_id FROM sync_queue WHERE table_name = ? AND synced = 0`,
          [localTable]
        );
        const pendingIds = new Set(pendingQueue.map(q => String(q.record_id)));

        const idsToDelete = missingIds.filter(id => !pendingIds.has(id));

        if (idsToDelete.length > 0) {
          console.log(`[SyncEngine] Found ${idsToDelete.length} stale records in ${localTable} that were deleted on server. Removing locally...`);
          
          db.transaction(() => {
            for (const id of idsToDelete) {
              db.execute(`DELETE FROM ${localTable} WHERE id = ?`, [id]);
            }
          });
          
          console.log(`[SyncEngine] Successfully deleted ${idsToDelete.length} records from ${localTable}.`);
        }
      } catch (err) {
        console.error(`[SyncEngine] Error syncing deletions for ${localTable}:`, err);
      }
    }
  }

  /**
   * Helper: Add a local modification record to the sync queue.
   */
  public enqueue(operation: "INSERT" | "UPDATE" | "DELETE" | "UPLOAD_MEDIA", tableName: string, recordId: string, payload: any) {
    db.execute(
      `INSERT INTO sync_queue (id, operation, table_name, record_id, payload, created_at, updated_at, synced)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        randomUUID(),
        operation,
        tableName,
        recordId,
        JSON.stringify(payload),
        new Date().toISOString(),
        new Date().toISOString()
      ]
    );
    this.broadcastStatus();

    // Trigger immediate local database changed notification so the local UI updates instantly
    this.notifyDatabaseChanged(tableName);

    // Trigger immediate auto-sync if we are online, debounced slightly to batch rapid edits
    if (this.isOnline) {
      if (this.syncDebounceTimer) {
        clearTimeout(this.syncDebounceTimer);
      }
      this.syncDebounceTimer = setTimeout(() => {
        this.sync().catch(err => console.error("[SyncEngine] Auto-sync triggered by enqueue failed:", err));
      }, 200);
    }
  }

}

export const syncEngine = new SyncEngine();
