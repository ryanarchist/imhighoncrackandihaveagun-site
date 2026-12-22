-- 2026-12-22: homepage vote for the new soundtrack song.
-- One private table, used only by the Vercel API with the service-role key.
-- Voter tokens and network addresses are stored only as keyed hashes. No names, emails or raw IPs.

create table if not exists public.song_votes (
  poll_id text not null,
  voter_hash text not null,
  network_hash text not null,
  choice text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (poll_id, voter_hash)
);
create index if not exists song_votes_network_idx on public.song_votes (poll_id, network_hash);

alter table public.song_votes enable row level security;
revoke all on public.song_votes from public, anon, authenticated;
grant select, insert, update, delete on public.song_votes to service_role;

-- Records or changes one vote. A lock per poll+network keeps the new-ballot limit exact.
create or replace function public.cast_song_vote(
  p_poll text, p_voter text, p_network text, p_choice text, p_network_limit integer
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_poll || ':' || p_network, 0));
  update song_votes set choice = p_choice, updated_at = now()
    where poll_id = p_poll and voter_hash = p_voter;
  if found then return 'changed'; end if;
  if (select count(*) from song_votes where poll_id = p_poll and network_hash = p_network) >= p_network_limit then
    return 'network_limit';
  end if;
  insert into song_votes (poll_id, voter_hash, network_hash, choice)
    values (p_poll, p_voter, p_network, p_choice)
    on conflict (poll_id, voter_hash) do update set choice = excluded.choice, updated_at = now();
  return 'recorded';
end;
$$;

create or replace function public.song_vote_status(p_poll text, p_voter text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'choice', (select choice from song_votes where poll_id = p_poll and voter_hash = p_voter),
    'counts', coalesce((select jsonb_object_agg(choice, n) from
      (select choice, count(*) as n from song_votes where poll_id = p_poll group by choice) t), '{}'::jsonb)
  );
$$;

revoke all on function public.cast_song_vote(text, text, text, text, integer) from public, anon, authenticated;
revoke all on function public.song_vote_status(text, text) from public, anon, authenticated;
grant execute on function public.cast_song_vote(text, text, text, text, integer) to service_role;
grant execute on function public.song_vote_status(text, text) to service_role;
