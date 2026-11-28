// Tests exercise the dev-token auth path; neutralize any local .env auth
// config so a developer's real Supabase settings can't leak into the suite.
process.env.SUPABASE_JWKS_URL = "";
process.env.SUPABASE_JWT_SECRET = "";
