/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the Millbook REST API, e.g. http://localhost:3000/api/v1. Unset: screens use Supabase directly. */
  readonly VITE_API_URL?: string;
}
