-- Notes are removed: a highlight is a saved passage, with no note of the reader's own, and books have no notes.
-- Deletes note entries, clears the note text, page and chapter that only notes used, drops included notes
-- from conversations, and clears book notes. The columns stay, unused, so older rows, clients and
-- add_library_book don't break.

delete from public.notebook_entries where type = 'note';

update public.notebook_entries set content = '', page_number = null, chapter = null
  where content <> '' or page_number is not null or chapter is not null;

update public.notebook_conversations set context_entry_ids = '{}' where cardinality(context_entry_ids) > 0;

update public.user_books set notes = '' where notes <> '';

-- Only conversations and highlights remain. The checks that named 'note' were created without names, so they are
-- found by their definitions.
do $$
declare constraint_name text;
begin
  for constraint_name in
    select conname from pg_constraint
    where conrelid = 'public.notebook_entries'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%''note''%'
  loop
    execute format('alter table public.notebook_entries drop constraint %I', constraint_name);
  end loop;
end $$;

alter table public.notebook_entries drop constraint if exists notebook_entries_type_check;
alter table public.notebook_entries add constraint notebook_entries_type_check check (type in ('conversation', 'highlight'));
