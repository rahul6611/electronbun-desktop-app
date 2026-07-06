export const CREATE_TABLES = [
  // Users table
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    first_name TEXT,
    last_name TEXT,
    email_address TEXT,
    account_type TEXT,
    music_sub_style_types TEXT, -- JSON stringified array of styles
    preferences TEXT,           -- JSON stringified object
    hidden_system_defaults TEXT,-- JSON stringified object
    status TEXT,
    created_at TEXT,
    updated_at TEXT
  );`,

  // Student-instructor link cache (useful for resolving relations)
  `CREATE TABLE IF NOT EXISTS student_instructor_links (
    id TEXT PRIMARY KEY,
    student_id TEXT,
    instructor_id TEXT,
    joining_date TEXT,
    active_status INTEGER, -- 0 or 1
    created_at TEXT
  );`,

  // Shared items cache
  `CREATE TABLE IF NOT EXISTS shared_items (
    id TEXT PRIMARY KEY,
    student_id TEXT,
    instructor_id TEXT,
    item_type TEXT,
    item_id TEXT,
    edit_access_gat_bandish_ids TEXT, -- JSON array
    has_edit_access INTEGER,          -- 0 or 1
    created_at TEXT
  );`,

  // Music items table
  `CREATE TABLE IF NOT EXISTS music_items (
    id TEXT PRIMARY KEY,
    item_type TEXT,
    name TEXT,
    description TEXT,
    hero_image TEXT,
    detail_table TEXT,             -- JSON stringified array
    source_item_id TEXT,
    is_system_default INTEGER,     -- 0 or 1
    created_by TEXT,
    music_sub_style_types TEXT,    -- JSON array
    main_notation_id TEXT,
    created_at TEXT,
    updated_at TEXT
  );`,

  // Courses table
  `CREATE TABLE IF NOT EXISTS courses (
    id TEXT PRIMARY KEY,
    module_label TEXT,
    module_description TEXT,
    module_difficulty TEXT,
    module_image TEXT,
    module_content TEXT,           -- JSON stringified content items
    created_by TEXT,
    sort_order INTEGER,
    created_at TEXT,
    updated_at TEXT
  );`,

  // Lessons / assignments progress table
  `CREATE TABLE IF NOT EXISTS lessons (
    id TEXT PRIMARY KEY,
    student_id TEXT,
    module_id TEXT,
    assigned_by TEXT,
    completed INTEGER,             -- 0 or 1
    progress REAL,
    created_at TEXT,
    updated_at TEXT
  );`,

  // Uploads table
  `CREATE TABLE IF NOT EXISTS uploads (
    id TEXT PRIMARY KEY,
    music_item_id TEXT,
    upload_type_enum TEXT,
    url TEXT,
    title TEXT,
    notes TEXT,
    youtube_id TEXT,
    file_name TEXT,
    file_size INTEGER,
    uploaded_by TEXT,
    uploaded_by_name TEXT,
    likes_count INTEGER DEFAULT 0,
    comments_count INTEGER DEFAULT 0,
    created_at TEXT,
    updated_at TEXT
  );`,

  // Comments table
  `CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY,
    media_id TEXT,
    author_id TEXT,
    author_name TEXT,
    text_content TEXT,
    created_at TEXT,
    updated_at TEXT
  );`,

  // Likes table
  `CREATE TABLE IF NOT EXISTS likes (
    id TEXT PRIMARY KEY, -- Composite e.g. mediaId_userId
    media_id TEXT,
    user_id TEXT,
    created_at TEXT
  );`,

  // Community Posts table
  `CREATE TABLE IF NOT EXISTS community_posts (
    id TEXT PRIMARY KEY,
    author_id TEXT,
    author_name TEXT,
    author_role TEXT,
    post_type TEXT,
    title TEXT,
    text_content TEXT,
    media_type TEXT,
    media_url TEXT,
    youtube_id TEXT,
    file_name TEXT,
    file_size INTEGER,
    likes_count INTEGER DEFAULT 0,
    comments_count INTEGER DEFAULT 0,
    created_at TEXT,
    updated_at TEXT
  );`,

  // Notifications table
  `CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    title TEXT,
    message TEXT,
    read_status INTEGER DEFAULT 0, -- 0 or 1
    created_at TEXT,
    updated_at TEXT
  );`,

  // Local device settings
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );`,

  // Local session cache for offline authentication
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    session_data TEXT, -- JSON stringified auth session
    created_at TEXT
  );`,

  // Sync Queue table
  `CREATE TABLE IF NOT EXISTS sync_queue (
    id TEXT PRIMARY KEY,
    operation TEXT, -- INSERT / UPDATE / DELETE
    table_name TEXT,
    record_id TEXT,
    payload TEXT,   -- JSON stringified record data
    created_at TEXT,
    updated_at TEXT,
    synced INTEGER DEFAULT 0,
    retry_count INTEGER DEFAULT 0,
    last_error TEXT
  );`,

  // Sync metadata table (stores last_pulled_at for each table)
  `CREATE TABLE IF NOT EXISTS metadata (
    key TEXT PRIMARY KEY,
    value TEXT
  );`,

  // Exercise collections table
  `CREATE TABLE IF NOT EXISTS exercise_collections (
    id TEXT PRIMARY KEY,
    title TEXT,
    description TEXT,
    additional_notes TEXT,
    exercise_count INTEGER DEFAULT 0,
    exercises TEXT,
    pattern_type TEXT,
    creation_mode TEXT,
    beats_per_cycle TEXT,
    beats_breakdown TEXT,
    has_stroke INTEGER DEFAULT 0,
    pattern_input TEXT,
    levels TEXT,
    images TEXT,
    hero_image TEXT,
    category TEXT,
    created_by TEXT,
    edit_access_student_ids TEXT,
    created_at TEXT,
    updated_at TEXT
  );`,

  // Gat/Bandish entries table
  `CREATE TABLE IF NOT EXISTS gat_bandish_entries (
    id TEXT PRIMARY KEY,
    music_item_id TEXT,
    type TEXT,
    name TEXT,
    taal TEXT,
    laya TEXT,
    prasang TEXT,
    audio_url TEXT,
    audio_file_name TEXT,
    created_at TEXT,
    updated_at TEXT,
    FOREIGN KEY(music_item_id) REFERENCES music_items(id) ON DELETE CASCADE
  );`,

  // Gat/Bandish media table
  `CREATE TABLE IF NOT EXISTS gat_bandish_media (
    id TEXT PRIMARY KEY,
    gat_bandish_id TEXT,
    type TEXT,
    url TEXT,
    youtube_id TEXT,
    file_name TEXT,
    title TEXT,
    notes TEXT,
    file_size INTEGER,
    uploaded_by TEXT,
    uploaded_by_name TEXT,
    upload_type TEXT,
    parent_category_id TEXT,
    likes TEXT, -- JSON stringified record
    likes_count INTEGER DEFAULT 0,
    comments_count INTEGER DEFAULT 0,
    created_at TEXT,
    updated_at TEXT,
    FOREIGN KEY(gat_bandish_id) REFERENCES gat_bandish_entries(id) ON DELETE CASCADE
  );`
];

export const CREATE_INDEXES = [
  `CREATE INDEX IF NOT EXISTS idx_sync_queue_synced ON sync_queue (synced);`,
  `CREATE INDEX IF NOT EXISTS idx_music_items_created_by ON music_items (created_by);`,
  `CREATE INDEX IF NOT EXISTS idx_comments_media_id ON comments (media_id);`,
  `CREATE INDEX IF NOT EXISTS idx_likes_media_id ON likes (media_id);`,
  `CREATE INDEX IF NOT EXISTS idx_lessons_student_id ON lessons (student_id);`,
  `CREATE INDEX IF NOT EXISTS idx_community_posts_author_id ON community_posts (author_id);`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications (user_id);`,
  `CREATE INDEX IF NOT EXISTS idx_student_instructor_links_student ON student_instructor_links (student_id);`,
  `CREATE INDEX IF NOT EXISTS idx_shared_items_student ON shared_items (student_id);`,
  `CREATE INDEX IF NOT EXISTS idx_exercise_collections_created_by ON exercise_collections (created_by);`,
  `CREATE INDEX IF NOT EXISTS idx_gat_bandish_entries_music_item_id ON gat_bandish_entries (music_item_id);`,
  `CREATE INDEX IF NOT EXISTS idx_gat_bandish_media_gat_bandish_id ON gat_bandish_media (gat_bandish_id);`
];
