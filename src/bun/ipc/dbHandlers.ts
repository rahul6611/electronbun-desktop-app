import * as db from "../sqlite/db";
import { syncEngine } from "../sync/syncEngine";
import * as supabaseService from "../services/supabaseService";
import { mediaServerPort } from "../services/mediaServer";
import * as path from "path";
import * as os from "os";

const dbDir = path.join(os.homedir(), ".music_app_offline");
const mediaDir = path.join(dbDir, "media_cache");

// Convert file:///... URL or http://localhost:PORT/filename to the current local server HTTP URL
function rewriteLocalUrls(val: any): any {
  if (val === null || val === undefined) return val;
  if (typeof val === "string") {
    // Match http://localhost:PORT/filename
    const httpMatch = val.match(/^http:\/\/localhost:\d+\/([^\/]+)$/);
    if (httpMatch) {
      return `http://localhost:${mediaServerPort}/${httpMatch[1]}`;
    }
    // Match file:///PATH/media_cache/filename
    const fileMatch = val.match(/^file:\/\/\/.*\/media_cache\/([^\/]+)$/);
    if (fileMatch) {
      return `http://localhost:${mediaServerPort}/${fileMatch[1]}`;
    }
    return val;
  }
  if (Array.isArray(val)) {
    return val.map(item => rewriteLocalUrls(item));
  }
  if (typeof val === "object") {
    const res: any = {};
    for (const key of Object.keys(val)) {
      res[key] = rewriteLocalUrls(val[key]);
    }
    return res;
  }
  return val;
}

// Convert http://localhost:PORT/filename or similar back to the standard file:///... absolute path URL
function normalizeLocalUrls(val: any): any {
  if (val === null || val === undefined) return val;
  if (typeof val === "string") {
    const httpMatch = val.match(/^http:\/\/localhost:\d+\/([^\/]+)$/);
    if (httpMatch) {
      const filePath = path.join(mediaDir, httpMatch[1]);
      return `file:///${filePath.replace(/\\/g, "/")}`;
    }
    return val;
  }
  if (Array.isArray(val)) {
    return val.map(item => normalizeLocalUrls(item));
  }
  if (typeof val === "object") {
    const res: any = {};
    for (const key of Object.keys(val)) {
      res[key] = normalizeLocalUrls(val[key]);
    }
    return res;
  }
  return val;
}

export const rpcHandlers: any = {
  // ─── AUTHENTICATION HANDLERS ───────────────────────────────────────
  
  signIn: async (params: { email: string; password: string }) => {
    try {
      console.log(`[IPC:signIn] Attempting sign-in for: ${params.email}`);
      const data = await supabaseService.signIn(params.email, params.password);
      
      if (data.session) {
        // Cache session and user details locally in SQLite
        const userId = data.user.id;
        const now = new Date().toISOString();
        
        // Save session in sessions table
        db.execute(
          "INSERT INTO sessions (id, user_id, session_data, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET session_data = excluded.session_data",
          [data.session.access_token, userId, JSON.stringify(data.session), now]
        );

        // Save user profile locally
        const userPayload = {
          id: userId,
          email_address: data.user.email || params.email,
          first_name: data.user.user_metadata?.first_name || "",
          last_name: data.user.user_metadata?.last_name || "",
          account_type: data.user.user_metadata?.account_type || "Student",
          music_sub_style_types: JSON.stringify(data.user.user_metadata?.music_sub_style_types || []),
          preferences: JSON.stringify(data.user.user_metadata?.preferences || {}),
          hidden_system_defaults: JSON.stringify(data.user.user_metadata?.hidden_system_defaults || {}),
          status: "accepted",
          created_at: data.user.created_at || now,
          updated_at: now
        };

        db.execute(
          `INSERT INTO users (id, first_name, last_name, email_address, account_type, music_sub_style_types, preferences, hidden_system_defaults, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET first_name = excluded.first_name, last_name = excluded.last_name, email_address = excluded.email_address, account_type = excluded.account_type, music_sub_style_types = excluded.music_sub_style_types, preferences = excluded.preferences, hidden_system_defaults = excluded.hidden_system_defaults, updated_at = excluded.updated_at`,
          Object.values(userPayload)
        );

        // Tell Supabase Service to use this session token for pull/push operations
        await supabaseService.setSupabaseSession(data.session.access_token, data.session.refresh_token);



        // Trigger background sync immediately to pull newest content
        syncEngine.sync().catch(err => console.error("[IPC:signIn] Post-auth sync failed:", err));

        return { success: true, user: userPayload };
      }
      return { success: false, error: "Failed to create session." };
    } catch (err: any) {
      console.error("[IPC:signIn] Error signing in:", err);
      // Offline fallback login validation check
      const localUser = db.queryOne(
        "SELECT * FROM users WHERE email_address = ? LIMIT 1",
        [params.email]
      );
      if (localUser) {
        console.log(`[IPC:signIn] Offline login successful for cached user: ${params.email}`);
        return { success: true, user: localUser };
      }
      return { success: false, error: err.message || String(err) };
    }
  },

  signUp: async (params: { email: string; password: string; metadata: any }) => {
    try {
      console.log(`[IPC:signUp] Registering user: ${params.email}`);
      const data = await supabaseService.signUp(params.email, params.password, params.metadata);
      
      if (data.user) {
        const userId = data.user.id;
        const now = new Date().toISOString();
        
        const userPayload = {
          id: userId,
          first_name: params.metadata.first_name || "",
          last_name: params.metadata.last_name || "",
          email_address: params.email,
          account_type: params.metadata.account_type || "Student",
          music_sub_style_types: JSON.stringify(params.metadata.music_sub_style_types || []),
          preferences: JSON.stringify(params.metadata.preferences || {}),
          hidden_system_defaults: JSON.stringify(params.metadata.hidden_system_defaults || {}),
          status: "pending",
          created_at: now,
          updated_at: now
        };

        db.execute(
          `INSERT INTO users (id, first_name, last_name, email_address, account_type, music_sub_style_types, preferences, hidden_system_defaults, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          Object.values(userPayload)
        );

        // Queue the sign up details for cloud synchronization
        syncEngine.enqueue("INSERT", "users", userId, userPayload);

        return { success: true, user: userPayload };
      }
      return { success: false, error: "Sign up failed." };
    } catch (err: any) {
      console.error("[IPC:signUp] Error signing up:", err);
      return { success: false, error: err.message || String(err) };
    }
  },

  signOut: async () => {


    try {
      await supabaseService.signOut();
    } catch (err) {
      console.warn("[IPC:signOut] Error calling Supabase signOut, clearing locally anyway:", err);
    }
    // Delete session from SQLite database
    db.execute("DELETE FROM sessions");
    console.log("[IPC:signOut] Local session cleared.");
    return { success: true };
  },

  getCurrentUser: async () => {
    const session = db.queryOne("SELECT * FROM sessions LIMIT 1");
    if (session) {
      const user = db.queryOne("SELECT * FROM users WHERE id = ? LIMIT 1", [session.user_id]);
      if (user) {
        // Automatically restore token in Supabase Service on startup
        const sessionData = JSON.parse(session.session_data);
        await supabaseService.setSupabaseSession(sessionData.access_token, sessionData.refresh_token);
        return { user };
      }
    }
    return { user: null };
  },

  // ─── SYNCHRONIZATION HANDLERS ──────────────────────────────────────
  
  syncNow: async () => {
    console.log("[IPC:syncNow] Manual sync requested.");
    const success = await syncEngine.sync();
    return { success };
  },

  getSyncStatus: async () => {
    return syncEngine.getSyncStatus();
  },

  // ─── USER REPOSITORY HANDLERS ──────────────────────────────────────
  
  getUserData: async (params: { userId: string }) => {
    const userRow = db.queryOne("SELECT * FROM users WHERE id = ? LIMIT 1", [params.userId]);
    if (!userRow) return null;

    // Resolve relationships locally just like fetchUserData does on Supabase
    let instructorIds: string[] = [];
    let studentsArray: any[] = [];
    let assignedModules: string[] = [];
    let sharedItems: any[] = [];

    if (userRow.account_type === "Student") {
      const linkRows = db.query<any>(
        "SELECT instructor_id FROM student_instructor_links WHERE student_id = ? AND active_status = 1",
        [params.userId]
      );
      instructorIds = linkRows.map(r => r.instructor_id);

      const moduleRows = db.query<any>(
        "SELECT module_id FROM lessons WHERE student_id = ?",
        [params.userId]
      );
      assignedModules = moduleRows.map(r => r.module_id);

      const sharedRows = db.query<any>(
        "SELECT * FROM shared_items WHERE student_id = ?",
        [params.userId]
      );
      sharedItems = sharedRows.map(r => ({
        itemType: r.item_type,
        itemId: r.item_id,
        instructorId: r.instructor_id,
        createdAt: r.created_at,
        editAccessGatBandishIds: JSON.parse(r.edit_access_gat_bandish_ids || "[]"),
        hasEditAccess: r.has_edit_access === 1
      }));
    } else if (userRow.account_type === "Instructor") {
      const linkRows = db.query<any>(
        "SELECT student_id, joining_date, active_status FROM student_instructor_links WHERE instructor_id = ?",
        [params.userId]
      );
      studentsArray = linkRows.map(r => ({
        studentId: r.student_id,
        studentJoiningDate: r.joining_date,
        studentActiveStatus: r.active_status === 1
      }));
    }

    return {
      ...userRow,
      music_sub_style_types: JSON.parse(userRow.music_sub_style_types || "[]"),
      preferences: JSON.parse(userRow.preferences || "{}"),
      hidden_system_defaults: JSON.parse(userRow.hidden_system_defaults || "{}"),
      instructorIds,
      studentsArray,
      assignedModules,
      sharedItems
    };
  },

  saveUserData: async (params: { userId: string; data: any }) => {
    const now = new Date().toISOString();
    const current = db.queryOne("SELECT * FROM users WHERE id = ? LIMIT 1", [params.userId]);
    
    const payload = {
      id: params.userId,
      first_name: params.data.first_name || (current ? current.first_name : ""),
      last_name: params.data.last_name || (current ? current.last_name : ""),
      email_address: params.data.email_address || (current ? current.email_address : ""),
      account_type: params.data.account_type || (current ? current.account_type : "Student"),
      music_sub_style_types: JSON.stringify(params.data.music_sub_style_types || []),
      preferences: JSON.stringify(params.data.preferences || {}),
      hidden_system_defaults: JSON.stringify(params.data.hidden_system_defaults || {}),
      status: params.data.status || (current ? current.status : "accepted"),
      created_at: current ? current.created_at : now,
      updated_at: now
    };

    db.execute(
      `INSERT INTO users (id, first_name, last_name, email_address, account_type, music_sub_style_types, preferences, hidden_system_defaults, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET first_name = excluded.first_name, last_name = excluded.last_name, email_address = excluded.email_address, music_sub_style_types = excluded.music_sub_style_types, preferences = excluded.preferences, hidden_system_defaults = excluded.hidden_system_defaults, updated_at = excluded.updated_at`,
      Object.values(payload)
    );

    // Enqueue in sync queue
    syncEngine.enqueue("UPDATE", "users", params.userId, payload);
    return params.data;
  },

  getAllUsers: async () => {
    const rows = db.query("SELECT * FROM users ORDER BY created_at ASC");
    return rows.map(r => ({
      ...r,
      music_sub_style_types: JSON.parse(r.music_sub_style_types || "[]"),
      preferences: JSON.parse(r.preferences || "{}"),
      hidden_system_defaults: JSON.parse(r.hidden_system_defaults || "{}")
    }));
  },

  // ─── MUSIC REPOSITORY HANDLERS ──────────────────────────────────────
  
  getMusicItems: async () => {
    const rows = db.query("SELECT * FROM music_items ORDER BY name ASC");
    const unsyncedQueue = db.query<{ record_id: string }>(
      "SELECT record_id FROM sync_queue WHERE table_name = 'music_items' AND synced = 0"
    );
    const unsyncedIds = new Set(unsyncedQueue.map(q => String(q.record_id)));

    const result = rows.map(r => ({
      ...r,
      detail_table: JSON.parse(r.detail_table || "[]"),
      music_sub_style_types: JSON.parse(r.music_sub_style_types || "[]"),
      is_system_default: r.is_system_default === 1,
      is_offline: unsyncedIds.has(String(r.id))
    }));
    return rewriteLocalUrls(result);
  },

  saveMusicItem: async (params: { item: any }) => {
    const normalizedParams = normalizeLocalUrls(params);
    const now = new Date().toISOString();
    const isEdit = !!normalizedParams.item.id;
    const itemId = normalizedParams.item.id || crypto.randomUUID();

    const session = db.queryOne<{ user_id: string }>("SELECT user_id FROM sessions LIMIT 1");
    const activeUserId = session ? session.user_id : null;

    const payload = {
      id: itemId,
      item_type: normalizedParams.item.item_type,
      name: normalizedParams.item.name,
      description: normalizedParams.item.description || "",
      hero_image: normalizedParams.item.hero_image || "",
      detail_table: JSON.stringify(normalizedParams.item.detail_table || []),
      source_item_id: normalizedParams.item.source_item_id || null,
      is_system_default: normalizedParams.item.is_system_default ? 1 : 0,
      created_by: normalizedParams.item.created_by || activeUserId,
      music_sub_style_types: JSON.stringify(normalizedParams.item.music_sub_style_types || []),
      main_notation_id: normalizedParams.item.main_notation_id || null,
      created_at: normalizedParams.item.created_at || now,
      updated_at: now
    };

    db.execute(
      `INSERT INTO music_items (id, item_type, name, description, hero_image, detail_table, source_item_id, is_system_default, created_by, music_sub_style_types, main_notation_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET item_type = excluded.item_type, name = excluded.name, description = excluded.description, hero_image = excluded.hero_image, detail_table = excluded.detail_table, source_item_id = excluded.source_item_id, is_system_default = excluded.is_system_default, music_sub_style_types = excluded.music_sub_style_types, main_notation_id = excluded.main_notation_id, updated_at = excluded.updated_at`,
      Object.values(payload)
    );

    syncEngine.enqueue(isEdit ? "UPDATE" : "INSERT", "music_items", itemId, payload);
    return rewriteLocalUrls({ ...normalizedParams.item, id: itemId });
  },

  deleteMusicItem: async (params: { id: string }) => {
    db.execute("DELETE FROM music_items WHERE id = ?", [params.id]);
    syncEngine.enqueue("DELETE", "music_items", params.id, {});
  },

  // ─── COURSE / MODULE HANDLERS ───────────────────────────────────────
  
  getCourses: async () => {
    const rows = db.query("SELECT * FROM courses ORDER BY sort_order ASC, created_at ASC");
    return rows.map(r => ({
      ...r,
      module_content: JSON.parse(r.module_content || "[]")
    }));
  },

  getLessons: async (params: { studentId: string }) => {
    const rows = db.query("SELECT * FROM lessons WHERE student_id = ?", [params.studentId]);
    return rows.map(r => ({
      ...r,
      completed: r.completed === 1
    }));
  },

  saveLesson: async (params: { lesson: any }) => {
    const now = new Date().toISOString();
    const isEdit = !!params.lesson.id;
    const lessonId = params.lesson.id || crypto.randomUUID();

    const payload = {
      id: lessonId,
      student_id: params.lesson.student_id,
      module_id: params.lesson.module_id,
      assigned_by: params.lesson.assigned_by || null,
      completed: params.lesson.completed ? 1 : 0,
      progress: params.lesson.progress || 0,
      created_at: params.lesson.created_at || now,
      updated_at: now
    };

    db.execute(
      `INSERT INTO lessons (id, student_id, module_id, assigned_by, completed, progress, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET completed = excluded.completed, progress = excluded.progress, updated_at = excluded.updated_at`,
      Object.values(payload)
    );

    syncEngine.enqueue(isEdit ? "UPDATE" : "INSERT", "lessons", lessonId, payload);
    return { ...params.lesson, id: lessonId };
  },

  // ─── UPLOADS / MEDIA HANDLERS ───────────────────────────────────────
  
  getUploads: async () => {
    const rows = db.query("SELECT * FROM uploads ORDER BY created_at DESC");
    const result = rows.map(r => ({
      ...r,
      likes: JSON.parse(db.queryOne<{ likes: string }>("SELECT group_concat(user_id) as likes FROM likes WHERE media_id = ?", [r.id])?.likes || "[]").reduce((acc: any, uid: string) => {
        acc[uid] = true;
        return acc;
      }, {})
    }));
    return rewriteLocalUrls(result);
  },

  saveUpload: async (params: { upload: any }) => {
    const normalizedParams = normalizeLocalUrls(params);
    const now = new Date().toISOString();
    const isEdit = !!normalizedParams.upload.id;
    const uploadId = normalizedParams.upload.id || crypto.randomUUID();

    const session = db.queryOne<{ user_id: string }>("SELECT user_id FROM sessions LIMIT 1");
    const activeUserId = session ? session.user_id : null;

    const payload = {
      id: uploadId,
      music_item_id: normalizedParams.upload.music_item_id,
      upload_type_enum: normalizedParams.upload.upload_type_enum,
      url: normalizedParams.upload.url,
      title: normalizedParams.upload.title,
      notes: normalizedParams.upload.notes || "",
      youtube_id: normalizedParams.upload.youtube_id || null,
      file_name: normalizedParams.upload.file_name || null,
      file_size: normalizedParams.upload.file_size || null,
      uploaded_by: normalizedParams.upload.uploaded_by || activeUserId,
      uploaded_by_name: normalizedParams.upload.uploaded_by_name || null,
      likes_count: normalizedParams.upload.likes_count || 0,
      comments_count: normalizedParams.upload.comments_count || 0,
      created_at: normalizedParams.upload.created_at || now,
      updated_at: now
    };

    db.execute(
      `INSERT INTO uploads (id, music_item_id, upload_type_enum, url, title, notes, youtube_id, file_name, file_size, uploaded_by, uploaded_by_name, likes_count, comments_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET title = excluded.title, notes = excluded.notes, url = excluded.url, updated_at = excluded.updated_at`,
      Object.values(payload)
    );

    syncEngine.enqueue(isEdit ? "UPDATE" : "INSERT", "uploads", uploadId, payload);
    return rewriteLocalUrls({ ...normalizedParams.upload, id: uploadId });
  },

  // ─── COMMENTS HANDLERS ─────────────────────────────────────────────
  
  getComments: async (params: { mediaId: string }) => {
    return db.query(
      "SELECT * FROM comments WHERE media_id = ? ORDER BY created_at ASC",
      [params.mediaId]
    );
  },

  saveComment: async (params: { comment: any }) => {
    const now = new Date().toISOString();
    const commentId = params.comment.id || crypto.randomUUID();

    const payload = {
      id: commentId,
      media_id: params.comment.media_id,
      author_id: params.comment.author_id,
      author_name: params.comment.author_name,
      text_content: params.comment.text_content,
      created_at: params.comment.created_at || now,
      updated_at: now
    };

    // Use a transaction to save the comment AND update the parent upload's comments count
    db.transaction(() => {
      db.execute(
        `INSERT INTO comments (id, media_id, author_id, author_name, text_content, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        Object.values(payload)
      );

      // Increment comments_count in local uploads
      db.execute(
        "UPDATE uploads SET comments_count = comments_count + 1 WHERE id = ?",
        [params.comment.media_id]
      );
    });

    // Enqueue comment in sync queue
    syncEngine.enqueue("INSERT", "comments", commentId, payload);

    return { ...params.comment, id: commentId };
  },

  // ─── LIKES HANDLERS ────────────────────────────────────────────────
  
  toggleLike: async (params: { mediaId: string; userId: string }) => {
    const compositeId = `${params.mediaId}_${params.userId}`;
    const existing = db.queryOne("SELECT id FROM likes WHERE id = ?", [compositeId]);
    const now = new Date().toISOString();
    let liked = false;

    db.transaction(() => {
      if (existing) {
        db.execute("DELETE FROM likes WHERE id = ?", [compositeId]);
        db.execute("UPDATE uploads SET likes_count = MAX(0, likes_count - 1) WHERE id = ?", [params.mediaId]);
        db.execute("UPDATE community_posts SET likes_count = MAX(0, likes_count - 1) WHERE id = ?", [params.mediaId]);
        liked = false;
      } else {
        db.execute(
          "INSERT INTO likes (id, media_id, user_id, created_at) VALUES (?, ?, ?, ?)",
          [compositeId, params.mediaId, params.userId, now]
        );
        db.execute("UPDATE uploads SET likes_count = likes_count + 1 WHERE id = ?", [params.mediaId]);
        db.execute("UPDATE community_posts SET likes_count = likes_count + 1 WHERE id = ?", [params.mediaId]);
        liked = true;
      }
    });

    // Likes are merged in the parent records in Supabase (community_posts / uploads / performances).
    // So to synchronize this like to the cloud, we enqueue the updated parent record!
    const updatedUpload = db.queryOne("SELECT * FROM uploads WHERE id = ?", [params.mediaId]);
    if (updatedUpload) {
      // Find all likes for this upload to update its Supabase likes JSON
      const likesList = db.query("SELECT user_id FROM likes WHERE media_id = ?", [params.mediaId]);
      const likesObj = likesList.reduce((acc: any, row) => {
        acc[row.user_id] = true;
        return acc;
      }, {});
      
      const payload = {
        ...updatedUpload,
        likes: likesObj
      };
      
      syncEngine.enqueue("UPDATE", "uploads", params.mediaId, payload);
      return { likesCount: updatedUpload.likes_count, liked };
    }

    const updatedPost = db.queryOne("SELECT * FROM community_posts WHERE id = ?", [params.mediaId]);
    if (updatedPost) {
      const likesList = db.query("SELECT user_id FROM likes WHERE media_id = ?", [params.mediaId]);
      const likesObj = likesList.reduce((acc: any, row) => {
        acc[row.user_id] = true;
        return acc;
      }, {});

      const payload = {
        ...updatedPost,
        likes: likesObj
      };

      syncEngine.enqueue("UPDATE", "community_posts", params.mediaId, payload);
      return { likesCount: updatedPost.likes_count, liked };
    }

    return { likesCount: 0, liked: false };
  },

  // ─── COMMUNITY POSTS HANDLERS ──────────────────────────────────────
  
  getCommunityPosts: async () => {
    const rows = db.query("SELECT * FROM community_posts ORDER BY created_at DESC");
    return rows.map(r => {
      // Retrieve likes mapping
      const likesList = db.query("SELECT user_id FROM likes WHERE media_id = ?", [r.id]);
      const likesObj = likesList.reduce((acc: any, row) => {
        acc[row.user_id] = true;
        return acc;
      }, {});

      return {
        ...r,
        likes: likesObj,
        likes_count: r.likes_count,
        comments_count: r.comments_count
      };
    });
  },

  saveCommunityPost: async (params: { post: any }) => {
    const now = new Date().toISOString();
    const isEdit = !!params.post.id;
    const postId = params.post.id || crypto.randomUUID();

    const payload = {
      id: postId,
      author_id: params.post.author_id,
      author_name: params.post.author_name,
      author_role: params.post.author_role,
      post_type: params.post.post_type,
      title: params.post.title,
      text_content: params.post.text_content,
      media_type: params.post.media_type || null,
      media_url: params.post.media_url || null,
      youtube_id: params.post.youtube_id || null,
      file_name: params.post.file_name || null,
      file_size: params.post.file_size || null,
      likes_count: params.post.likes_count || 0,
      comments_count: params.post.comments_count || 0,
      created_at: params.post.created_at || now,
      updated_at: now
    };

    db.execute(
      `INSERT INTO community_posts (id, author_id, author_name, author_role, post_type, title, text_content, media_type, media_url, youtube_id, file_name, file_size, likes_count, comments_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET title = excluded.title, text_content = excluded.text_content, media_url = excluded.media_url, updated_at = excluded.updated_at`,
      Object.values(payload)
    );

    syncEngine.enqueue(isEdit ? "UPDATE" : "INSERT", "community_posts", postId, payload);
    return { ...params.post, id: postId };
  },

  // ─── NOTIFICATIONS HANDLERS ────────────────────────────────────────
  
  getNotifications: async (params: { userId: string }) => {
    return db.query(
      "SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC",
      [params.userId]
    );
  },

  markNotificationRead: async (params: { id: string }) => {
    db.execute(
      "UPDATE notifications SET read_status = 1, updated_at = ? WHERE id = ?",
      [new Date().toISOString(), params.id]
    );
  },

  // ─── SETTINGS HANDLERS ─────────────────────────────────────────────
  
  getSettings: async (params: { userId: string }) => {
    // Attempt to read from settings table first
    const rows = db.query("SELECT * FROM settings");
    const localSettings = rows.reduce((acc: any, row) => {
      acc[row.key] = row.value;
      return acc;
    }, {});

    // Or merge/retrieve from users table preferences column
    const user = db.queryOne("SELECT preferences FROM users WHERE id = ? LIMIT 1", [params.userId]);
    const preferences = user && user.preferences ? JSON.parse(user.preferences) : {};

    return { ...preferences, ...localSettings };
  },

  saveSettings: async (params: { userId: string; settings: any }) => {
    const keys = Object.keys(params.settings);
    
    // Save locally to local settings table
    db.transaction(() => {
      for (const key of keys) {
        db.execute(
          "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          [key, String(params.settings[key])]
        );
      }
    });

    // Update users profile preferences column and enqueue update for cloud sync
    const user = db.queryOne("SELECT * FROM users WHERE id = ? LIMIT 1", [params.userId]);
    if (user) {
      const currentPrefs = JSON.parse(user.preferences || "{}");
      const updatedPrefs = { ...currentPrefs, ...params.settings };
      
      const payload = {
        ...user,
        preferences: updatedPrefs
      };
      
      db.execute(
        "UPDATE users SET preferences = ?, updated_at = ? WHERE id = ?",
        [JSON.stringify(updatedPrefs), new Date().toISOString(), params.userId]
      );

      // Queue sync
      syncEngine.enqueue("UPDATE", "users", params.userId, payload);
    }
  },

  // ─── SHARED ITEMS IPC HANDLERS ──────────────────────────────────────

  getSharedItems: async () => {
    const rows = db.query("SELECT * FROM shared_items");
    return rows.map(r => ({
      ...r,
      edit_access_gat_bandish_ids: JSON.parse(r.edit_access_gat_bandish_ids || "[]"),
      has_edit_access: r.has_edit_access === 1
    }));
  },

  saveSharedItem: async (params: { payload: any }) => {
    const now = new Date().toISOString();
    const studentId = params.payload.student_id;
    const instructorId = params.payload.instructor_id;
    const itemType = params.payload.item_type;
    const itemId = params.payload.item_id;
    
    // Generate a deterministic ID if not provided
    const id = params.payload.id || `${studentId}_${instructorId}_${itemType}_${itemId}`;
    const isEdit = !!params.payload.id;

    const row = {
      id,
      student_id: studentId,
      instructor_id: instructorId,
      item_type: itemType,
      item_id: itemId,
      edit_access_gat_bandish_ids: JSON.stringify(params.payload.edit_access_gat_bandish_ids || []),
      has_edit_access: params.payload.has_edit_access ? 1 : 0,
      created_at: params.payload.created_at || now
    };

    db.execute(
      `INSERT INTO shared_items (id, student_id, instructor_id, item_type, item_id, edit_access_gat_bandish_ids, has_edit_access, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET 
         edit_access_gat_bandish_ids = excluded.edit_access_gat_bandish_ids,
         has_edit_access = excluded.has_edit_access`,
      Object.values(row)
    );

    syncEngine.enqueue(isEdit ? "UPDATE" : "INSERT", "shared_items", id, row);
    return { ...params.payload, id };
  },

  deleteSharedItem: async (params: { id: string }) => {
    db.execute("DELETE FROM shared_items WHERE id = ?", [params.id]);
    syncEngine.enqueue("DELETE", "shared_items", params.id, {});
  },

  // ─── STUDENT INSTRUCTOR LINKS IPC HANDLERS ──────────────────────────

  getStudentInstructorLinks: async () => {
    const rows = db.query("SELECT * FROM student_instructor_links");
    return rows.map(r => ({
      ...r,
      active_status: r.active_status === 1
    }));
  },

  saveStudentInstructorLink: async (params: { payload: any }) => {
    const now = new Date().toISOString();
    const id = params.payload.id || crypto.randomUUID();
    const isEdit = !!params.payload.id;

    const row = {
      id,
      student_id: params.payload.student_id,
      instructor_id: params.payload.instructor_id,
      joining_date: params.payload.joining_date || now,
      active_status: params.payload.active_status ? 1 : 0,
      created_at: params.payload.created_at || now
    };

    db.execute(
      `INSERT INTO student_instructor_links (id, student_id, instructor_id, joining_date, active_status, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET active_status = excluded.active_status`,
      Object.values(row)
    );

    syncEngine.enqueue(isEdit ? "UPDATE" : "INSERT", "student_instructor_links", id, row);
    return { ...params.payload, id };
  },

  deleteStudentInstructorLink: async (params: { id: string }) => {
    db.execute("DELETE FROM student_instructor_links WHERE id = ?", [params.id]);
    syncEngine.enqueue("DELETE", "student_instructor_links", params.id, {});
  },

  // ─── EXERCISE COLLECTIONS IPC HANDLERS ──────────────────────────────

  getExerciseCollections: async () => {
    const rows = db.query("SELECT * FROM exercise_collections ORDER BY title ASC");
    return rows.map(r => ({
      ...r,
      exercises: JSON.parse(r.exercises || "[]"),
      pattern_input: JSON.parse(r.pattern_input || "[]"),
      levels: JSON.parse(r.levels || "[]"),
      images: JSON.parse(r.images || "[]"),
      edit_access_student_ids: JSON.parse(r.edit_access_student_ids || "[]"),
      has_stroke: r.has_stroke === 1,
      is_system_default: r.is_system_default === 1
    }));
  },

  saveExerciseCollection: async (params: { payload: any }) => {
    const now = new Date().toISOString();
    const isEdit = !!params.payload.id;
    const id = params.payload.id || crypto.randomUUID();

    const session = db.queryOne<{ user_id: string }>("SELECT user_id FROM sessions LIMIT 1");
    const activeUserId = session ? session.user_id : null;

    const row = {
      id,
      title: params.payload.title,
      description: params.payload.description || "",
      additional_notes: params.payload.additional_notes || "",
      exercise_count: params.payload.exercise_count || 0,
      exercises: JSON.stringify(params.payload.exercises || []),
      pattern_type: params.payload.pattern_type || null,
      creation_mode: params.payload.creation_mode || null,
      beats_per_cycle: params.payload.beats_per_cycle || null,
      beats_breakdown: params.payload.beats_breakdown || null,
      has_stroke: params.payload.has_stroke ? 1 : 0,
      pattern_input: JSON.stringify(params.payload.pattern_input || []),
      levels: JSON.stringify(params.payload.levels || []),
      images: JSON.stringify(params.payload.images || []),
      hero_image: params.payload.hero_image || "",
      category: params.payload.category || "exercises",
      created_by: params.payload.created_by || activeUserId,
      is_system_default: params.payload.is_system_default ? 1 : 0,
      edit_access_student_ids: JSON.stringify(params.payload.edit_access_student_ids || []),
      created_at: params.payload.created_at || now,
      updated_at: now
    };

    db.execute(
      `INSERT INTO exercise_collections (id, title, description, additional_notes, exercise_count, exercises, pattern_type, creation_mode, beats_per_cycle, beats_breakdown, has_stroke, pattern_input, levels, images, hero_image, category, created_by, is_system_default, edit_access_student_ids, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET 
         title = excluded.title, 
         description = excluded.description, 
         additional_notes = excluded.additional_notes,
         exercise_count = excluded.exercise_count,
         exercises = excluded.exercises,
         pattern_type = excluded.pattern_type,
         creation_mode = excluded.creation_mode,
         beats_per_cycle = excluded.beats_per_cycle,
         beats_breakdown = excluded.beats_breakdown,
         has_stroke = excluded.has_stroke,
         pattern_input = excluded.pattern_input,
         levels = excluded.levels,
         images = excluded.images,
         hero_image = excluded.hero_image,
         category = excluded.category,
         is_system_default = excluded.is_system_default,
         edit_access_student_ids = excluded.edit_access_student_ids,
         updated_at = excluded.updated_at`,
      Object.values(row)
    );

    syncEngine.enqueue(isEdit ? "UPDATE" : "INSERT", "exercise_collections", id, row);
    return { ...params.payload, id };
  },

  deleteExerciseCollection: async (params: { id: string }) => {
    db.execute("DELETE FROM exercise_collections WHERE id = ?", [params.id]);
    syncEngine.enqueue("DELETE", "exercise_collections", params.id, {});
  },

  // ─── GAT / BANDISH ENTRIES HANDLERS ────────────────────────────────
  
  getGatBandishEntries: async () => {
    const rows = db.query("SELECT * FROM gat_bandish_entries ORDER BY created_at ASC");
    return rewriteLocalUrls(rows);
  },

  saveGatBandishEntry: async (params: { entry: any }) => {
    const normalizedParams = normalizeLocalUrls(params);
    const now = new Date().toISOString();
    const isEdit = !!normalizedParams.entry.id;
    const id = normalizedParams.entry.id || crypto.randomUUID();

    const row = {
      id,
      music_item_id: normalizedParams.entry.music_item_id,
      type: normalizedParams.entry.type,
      name: normalizedParams.entry.name,
      taal: normalizedParams.entry.taal || null,
      laya: normalizedParams.entry.laya || null,
      prasang: normalizedParams.entry.prasang || null,
      audio_url: normalizedParams.entry.audio_url || null,
      audio_file_name: normalizedParams.entry.audio_file_name || null,
      created_at: normalizedParams.entry.created_at || now,
      updated_at: now
    };

    db.execute(
      `INSERT INTO gat_bandish_entries (id, music_item_id, type, name, taal, laya, prasang, audio_url, audio_file_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET 
         music_item_id = excluded.music_item_id,
         type = excluded.type,
         name = excluded.name,
         taal = excluded.taal,
         laya = excluded.laya,
         prasang = excluded.prasang,
         audio_url = excluded.audio_url,
         audio_file_name = excluded.audio_file_name,
         updated_at = excluded.updated_at`,
      Object.values(row)
    );

    syncEngine.enqueue(isEdit ? "UPDATE" : "INSERT", "gat_bandish_entries", id, row);
    return rewriteLocalUrls({ ...normalizedParams.entry, id });
  },

  deleteGatBandishEntry: async (params: { id: string }) => {
    db.execute("DELETE FROM gat_bandish_entries WHERE id = ?", [params.id]);
    syncEngine.enqueue("DELETE", "gat_bandish_entries", params.id, {});
  },

  // ─── GAT / BANDISH MEDIA HANDLERS ──────────────────────────────────

  getGatBandishMedia: async () => {
    const rows = db.query("SELECT * FROM gat_bandish_media ORDER BY created_at DESC");
    const result = rows.map(r => ({
      ...r,
      likes: JSON.parse(r.likes || "{}")
    }));
    return rewriteLocalUrls(result);
  },

  saveGatBandishMedia: async (params: { media: any }) => {
    const normalizedParams = normalizeLocalUrls(params);
    const now = new Date().toISOString();
    const isEdit = !!normalizedParams.media.id;
    const id = normalizedParams.media.id || crypto.randomUUID();

    const row = {
      id,
      gat_bandish_id: normalizedParams.media.gat_bandish_id,
      type: normalizedParams.media.type,
      url: normalizedParams.media.url,
      youtube_id: normalizedParams.media.youtube_id || null,
      file_name: normalizedParams.media.file_name || null,
      title: normalizedParams.media.title || null,
      notes: normalizedParams.media.notes || null,
      file_size: normalizedParams.media.file_size || null,
      uploaded_by: normalizedParams.media.uploaded_by || null,
      uploaded_by_name: normalizedParams.media.uploaded_by_name || null,
      upload_type: normalizedParams.media.upload_type || null,
      parent_category_id: normalizedParams.media.parent_category_id || null,
      likes: JSON.stringify(normalizedParams.media.likes || {}),
      likes_count: normalizedParams.media.likes_count || 0,
      comments_count: normalizedParams.media.comments_count || 0,
      created_at: normalizedParams.media.created_at || now,
      updated_at: now
    };

    db.execute(
      `INSERT INTO gat_bandish_media (id, gat_bandish_id, type, url, youtube_id, file_name, title, notes, file_size, uploaded_by, uploaded_by_name, upload_type, parent_category_id, likes, likes_count, comments_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET 
         gat_bandish_id = excluded.gat_bandish_id,
         type = excluded.type,
         url = excluded.url,
         youtube_id = excluded.youtube_id,
         file_name = excluded.file_name,
         title = excluded.title,
         notes = excluded.notes,
         file_size = excluded.file_size,
         uploaded_by = excluded.uploaded_by,
         uploaded_by_name = excluded.uploaded_by_name,
         upload_type = excluded.upload_type,
         parent_category_id = excluded.parent_category_id,
         likes = excluded.likes,
         likes_count = excluded.likes_count,
         comments_count = excluded.comments_count,
         updated_at = excluded.updated_at`,
      Object.values(row)
    );

    const payload = {
      ...row,
      likes: normalizedParams.media.likes || {}
    };

    syncEngine.enqueue(isEdit ? "UPDATE" : "INSERT", "gat_bandish_media", id, payload);
    return rewriteLocalUrls({ ...normalizedParams.media, id });
  },

  deleteGatBandishMedia: async (params: { id: string }) => {
    db.execute("DELETE FROM gat_bandish_media WHERE id = ?", [params.id]);
    syncEngine.enqueue("DELETE", "gat_bandish_media", params.id, {});
  },

  saveFileOffline: async (params: { base64Data: string; fileName: string; type: string }) => {
    try {
      const fs = require("fs");
      const path = require("path");
      const os = require("os");

      const dbDir = path.join(os.homedir(), ".music_app_offline");
      const mediaDir = path.join(dbDir, "media_cache");
      if (!fs.existsSync(mediaDir)) {
        fs.mkdirSync(mediaDir, { recursive: true });
      }

      // Generate a unique filename using timestamp to avoid overwrites
      const uniqueFileName = `${Date.now()}_${params.fileName}`;
      const filePath = path.join(mediaDir, uniqueFileName);

      let cleanBase64 = params.base64Data;
      if (cleanBase64.includes(";base64,")) {
        cleanBase64 = cleanBase64.split(";base64,")[1];
      }
      const buffer = Buffer.from(cleanBase64, "base64");

      fs.writeFileSync(filePath, buffer);
      
      const fileUrl = `file:///${filePath.replace(/\\/g, "/")}`;
      console.log(`[IPC:saveFileOffline] Saved media file locally: ${fileUrl}`);

      // Enqueue the media upload sync task
      const mediaId = crypto.randomUUID();
      const payload = {
        localPath: filePath,
        fileName: uniqueFileName,
        fileType: params.type,
        fileUrl: fileUrl
      };

      syncEngine.enqueue("UPLOAD_MEDIA", "media_uploads", mediaId, payload);

      return { success: true, url: `http://localhost:${mediaServerPort}/${uniqueFileName}` };
    } catch (err: any) {
      console.error("[IPC:saveFileOffline] Error saving offline file:", err);
      return { success: false, error: err.message || String(err) };
    }
  }
};
