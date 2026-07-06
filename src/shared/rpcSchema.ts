export interface SyncStatus {
  isOnline: boolean;
  lastSyncedAt: string | null;
  pendingChangesCount: number;
  status: "idle" | "syncing" | "error";
  lastError?: string;
}

export interface AppRPCSchema {
  bun: {
    requests: {
      // Auth requests
      signIn: {
        params: { email: string; password: string };
        response: { success: boolean; user?: any; error?: string };
      };
      signUp: {
        params: { email: string; password: string; metadata: any };
        response: { success: boolean; user?: any; error?: string };
      };
      signOut: {
        params: undefined;
        response: { success: boolean; error?: string };
      };
      getCurrentUser: {
        params: undefined;
        response: { user: any | null };
      };

      // Sync requests
      syncNow: {
        params: undefined;
        response: { success: boolean; error?: string };
      };
      getSyncStatus: {
        params: undefined;
        response: SyncStatus;
      };

      // Database / Repository requests
      getUserData: {
        params: { userId: string };
        response: any;
      };
      saveUserData: {
        params: { userId: string; data: any };
        response: any;
      };
      getAllUsers: {
        params: undefined;
        response: any[];
      };
      getMusicItems: {
        params: undefined;
        response: any[];
      };
      saveMusicItem: {
        params: { item: any };
        response: any;
      };
      deleteMusicItem: {
        params: { id: string };
        response: void;
      };
      getCourses: {
        params: undefined;
        response: any[];
      };
      getLessons: {
        params: { studentId: string };
        response: any[];
      };
      saveLesson: {
        params: { lesson: any };
        response: any;
      };
      getUploads: {
        params: undefined;
        response: any[];
      };
      saveUpload: {
        params: { upload: any };
        response: any;
      };
      getComments: {
        params: { mediaId: string };
        response: any[];
      };
      saveComment: {
        params: { comment: any };
        response: any;
      };
      toggleLike: {
        params: { mediaId: string; userId: string };
        response: { likesCount: number; liked: boolean };
      };
      getCommunityPosts: {
        params: undefined;
        response: any[];
      };
      saveCommunityPost: {
        params: { post: any };
        response: any;
      };
      getNotifications: {
        params: { userId: string };
        response: any[];
      };
      markNotificationRead: {
        params: { id: string };
        response: void;
      };
      getSettings: {
        params: { userId: string };
        response: any;
      };
      saveSettings: {
        params: { userId: string; settings: any };
        response: void;
      };
      getSharedItems: {
        params: undefined;
        response: any[];
      };
      saveSharedItem: {
        params: { payload: any };
        response: any;
      };
      deleteSharedItem: {
        params: { id: string };
        response: void;
      };
      getStudentInstructorLinks: {
        params: undefined;
        response: any[];
      };
      saveStudentInstructorLink: {
        params: { payload: any };
        response: any;
      };
      deleteStudentInstructorLink: {
        params: { id: string };
        response: void;
      };
      getExerciseCollections: {
        params: undefined;
        response: any[];
      };
      saveExerciseCollection: {
        params: { payload: any };
        response: any;
      };
      deleteExerciseCollection: {
        params: { id: string };
        response: void;
      };
      getGatBandishEntries: {
        params: undefined;
        response: any[];
      };
      saveGatBandishEntry: {
        params: { entry: any };
        response: any;
      };
      deleteGatBandishEntry: {
        params: { id: string };
        response: void;
      };
      getGatBandishMedia: {
        params: undefined;
        response: any[];
      };
      saveGatBandishMedia: {
        params: { media: any };
        response: any;
      };
      deleteGatBandishMedia: {
        params: { id: string };
        response: void;
      };
      saveFileOffline: {
        params: { base64Data: string; fileName: string; type: string };
        response: { success: boolean; url?: string; error?: string };
      };
    };
    messages: {};
  };
  webview: {
    requests: {};
    messages: {
      syncStatusChanged: SyncStatus;
      sessionChanged: { user: any | null };
      localDatabaseChanged: { table: string };
    };
  };
}
