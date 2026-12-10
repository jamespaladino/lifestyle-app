-- A colour for each highlight, chosen from five. Unset shows as yellow.
alter table public.notebook_entries
  add column color text check (color in ('yellow', 'green', 'blue', 'pink', 'purple'));
