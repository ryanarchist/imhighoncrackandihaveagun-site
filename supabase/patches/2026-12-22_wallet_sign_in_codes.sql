-- 2026-12-22: email sign-in codes for the Trap Pass wallet.
-- Two private tables, used only by the Vercel API with the service-role key.
-- Row level security is on with no policies, and anon/authenticated have no grants,
-- so the public site key cannot read or write them.

create table if not exists public.trap_pass_sign_in_codes (
  id bigint generated always as identity primary key,
  email_normalized text not null,
  code_hash text not null,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index if not exists trap_pass_sign_in_codes_email_created_idx
  on public.trap_pass_sign_in_codes (email_normalized, created_at desc);
create index if not exists trap_pass_sign_in_codes_created_idx
  on public.trap_pass_sign_in_codes (created_at desc);

create table if not exists public.trap_pass_wallet_sessions (
  token_hash text primary key,
  email_normalized text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists trap_pass_wallet_sessions_email_idx
  on public.trap_pass_wallet_sessions (email_normalized);

alter table public.trap_pass_sign_in_codes enable row level security;
alter table public.trap_pass_wallet_sessions enable row level security;
revoke all on public.trap_pass_sign_in_codes from anon, authenticated;
revoke all on public.trap_pass_wallet_sessions from anon, authenticated;
grant select, insert, update, delete on public.trap_pass_sign_in_codes to service_role;
grant select, insert, update, delete on public.trap_pass_wallet_sessions to service_role;
grant usage, select on sequence public.trap_pass_sign_in_codes_id_seq to service_role;

-- Count one failed guess atomically and return the row as it now stands.
create or replace function public.trap_pass_sign_in_attempt(p_id bigint)
returns integer
language sql
security definer
set search_path = public
as $$
  update public.trap_pass_sign_in_codes set attempts = attempts + 1
  where id = p_id
  returning attempts;
$$;
revoke all on function public.trap_pass_sign_in_attempt(bigint) from public, anon, authenticated;
grant execute on function public.trap_pass_sign_in_attempt(bigint) to service_role;
