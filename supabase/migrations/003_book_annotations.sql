alter table public.highlights
  add column kind text not null default 'highlight' check (kind in ('highlight', 'note')),
  add column note text check (note is null or (kind = 'highlight' and length(trim(note)) between 1 and 10000));
