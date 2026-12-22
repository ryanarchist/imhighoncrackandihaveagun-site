-- 2026-12-22 (apply AFTER the sign-in code site update is live).
-- Email lookups now need a sign-in code, so the public site key can no longer
-- turn an email address into a holder record:
--  * lookup_trap_pass_public answers "not found" for email queries
--    (pass ID lookups are unchanged).
--  * claim_trap_pass still creates new passes, but for an email that already has
--    a pass it returns existed = true without the pass. The site then emails a code.
-- Rollback: 2026-12-22_public_rpcs_no_email_lookup_ROLLBACK.sql

create or replace function public.lookup_trap_pass_public(p_query text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  clean_query text := public.trap_house_clean_text(p_query, 220);
  found_pass public.trap_passes;
begin
  if clean_query = '' or position('@' in clean_query) > 0 then
    return jsonb_build_object('ok', true, 'found', false, 'pass', null);
  end if;

  select * into found_pass
  from public.trap_passes
  where trap_pass_id = public.trap_house_normalize_pass_id(clean_query)
  limit 1;

  if not found then
    return jsonb_build_object('ok', true, 'found', false, 'pass', null);
  end if;

  return jsonb_build_object(
    'ok', true,
    'found', true,
    'pass', public.trap_house_public_pass(found_pass)
  );
end;
$function$;

create or replace function public.claim_trap_pass(p_email text, p_display_name text default null::text, p_discord_username text default null::text, p_wallet_address text default null::text, p_thread_keys text[] default null::text[])
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  clean_email text := public.trap_house_normalize_email(p_email);
  existing public.trap_passes;
  saved public.trap_passes;
  serial integer;
  wave integer := 3;
  clean_threads text[] := public.trap_house_clean_thread_keys(p_thread_keys);
begin
  if not public.trap_house_is_email(clean_email) then
    raise exception 'valid_email_required' using errcode = '22023';
  end if;

  select * into existing
  from public.trap_passes
  where email_normalized = clean_email
  limit 1;

  if found then
    -- 2026-12-21: a public claim never edits an existing holder.
    -- 2026-12-22: and never returns that holder's pass. The owner signs in with an email code.
    return jsonb_build_object(
      'ok', true,
      'existed', true,
      'pass', null
    );
  end if;

  serial := public.trap_house_next_serial(wave);

  insert into public.trap_passes (
    trap_pass_id,
    wave_number,
    wave_name,
    serial_number,
    email,
    display_name,
    discord_username,
    wallet_address,
    discord_role,
    status,
    missions_completed,
    unlock_level,
    thread_keys
  )
  values (
    'W' || wave || '-' || lpad(serial::text, 5, '0'),
    wave,
    'All Hands On Deck',
    serial,
    clean_email,
    coalesce(nullif(public.trap_house_clean_text(p_display_name, 80), ''), 'New Arrival'),
    nullif(public.trap_house_clean_text(p_discord_username, 80), ''),
    nullif(public.trap_house_clean_text(p_wallet_address, 120), ''),
    'All Hands On Deck',
    'active',
    0,
    1,
    clean_threads
  )
  returning * into saved;

  return jsonb_build_object(
    'ok', true,
    'existed', false,
    'pass', public.trap_house_public_pass(saved)
  );
end;
$function$;
