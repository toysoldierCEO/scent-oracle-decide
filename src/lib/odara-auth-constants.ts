import { resolveOdaraBackendConfig } from './odara-backend-config';

const PRODUCTION_URL = 'https://yysmhqxmnhfugwnojfag.supabase.co';
const PRODUCTION_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inl5c21ocXhtbmhmdWd3bm9qZmFnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzA5MjcxMzQsImV4cCI6MjA4NjUwMzEzNH0.X229W2_Ti5uDmlq8OJsaauOBxpaazUlPh1ywhTEsl2o';

export const ODARA_BACKEND_CONFIG = resolveOdaraBackendConfig(import.meta.env, { url: PRODUCTION_URL, anonKey: PRODUCTION_ANON_KEY });
export const ODARA_SUPABASE_URL = ODARA_BACKEND_CONFIG.url;
export const ODARA_SUPABASE_ANON_KEY = ODARA_BACKEND_CONFIG.anonKey;
export const ODARA_SUPABASE_PROJECT_REF = ODARA_BACKEND_CONFIG.projectRef;
export const ODARA_AUTH_STORAGE_KEY = ODARA_BACKEND_CONFIG.authStorageKey;
