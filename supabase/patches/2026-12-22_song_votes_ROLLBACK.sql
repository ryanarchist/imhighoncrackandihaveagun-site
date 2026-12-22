-- Removes the homepage song vote. This deletes every recorded vote.
drop function if exists public.cast_song_vote(text, text, text, text, integer);
drop function if exists public.song_vote_status(text, text);
drop table if exists public.song_votes;
