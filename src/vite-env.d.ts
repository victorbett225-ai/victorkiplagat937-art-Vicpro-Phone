/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface Window {
  vicpro?: {
    platform: string;
    version: string;
    openTestAccount?: (publicId: string) => Promise<{ opened: boolean; reused: boolean }>;
    openExternalAuth?: (url: string) => Promise<boolean>;
    showMainWindow?: () => void;
    showSystemNotification?: (title: string, body: string) => Promise<boolean>;
    onAuthCallback?: (callback: (url: string) => void) => () => void;
  };
}
