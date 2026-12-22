-- Rollback for 2026-12-21_claim_trap_pass_no_overwrite.sql.
-- This is the live definition read from Supabase on 2026-12-21 20:30 ET (md5 of pg_get_functiondef: 02e9f1da00b411987bc70b6c28c1b3b3).
-- Running it restores the old behaviour, where re-claiming with an existing email updated that holder.
create or replace function public.claim_trap_pass(
  p_email text,
  p_display_name text default null,
  p_discord_username text default null,
  p_wallet_address text default null,
  p_thread_keys text[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
    update public.trap_passes
       set display_name = coalesce(nullif(public.trap_house_clean_text(p_display_name, 80), ''), existing.display_name),
           discord_username = coalesce(nullif(public.trap_house_clean_text(p_discord_username, 80), ''), existing.discord_username),
           wallet_address = coalesce(nullif(public.trap_house_clean_text(p_wallet_address, 120), ''), existing.wallet_address),
           thread_keys = clean_threads
     where id = existing.id
     returning * into saved;

    return jsonb_build_object(
      'ok', true,
      'existed', true,
      'pass', public.trap_house_public_pass(saved)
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
$$;
