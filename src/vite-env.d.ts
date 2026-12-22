/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}


declare global {
  interface Window {
    vicpro?: {
      platform: string;
      version: string;
      openTestAccount?: (publicId: string) => Promise<{ opened: boolean; reused: boolean }>;
    };
  }
}
