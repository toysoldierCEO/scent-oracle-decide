/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ODARA_BACKEND?: string;
  readonly VITE_ODARA_QA_PROJECT?: string;
  readonly VITE_ODARA_QA_URL?: string;
  readonly VITE_ODARA_QA_ANON_KEY?: string;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}
