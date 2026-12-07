begin;

create table if not exists public.review_snapshots (
  review_id text not null check (review_id in ('gik','aimos','daewoong','orlic','allinkbeauty','ravelin')),
  revision_id text not null check (revision_id = 'initial' or revision_id ~ '^[0-9]{8}t[0-9]{6}z$'),
  reviewed_at timestamptz,
  repository text not null,
  commit_sha text not null check (commit_sha ~ '^[a-f0-9]{40}$'),
  payload jsonb not null,
  raw_json text not null,
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  stored_at timestamptz not null default now(),
  primary key (review_id, revision_id),
  check ((revision_id = 'initial' and reviewed_at is null) or (revision_id <> 'initial' and reviewed_at is not null)),
  check (payload->>'id' = review_id and payload->>'commit' = commit_sha and payload->>'repository' = repository),
  check (raw_json::jsonb = payload),
  check (encode(sha256(convert_to(raw_json, 'UTF8')), 'hex') = content_hash)
);
create index if not exists review_snapshots_latest on public.review_snapshots (review_id, reviewed_at desc nulls last);
alter table public.review_snapshots enable row level security;
revoke all on public.review_snapshots from public, anon, authenticated, service_role;

create or replace function public.reject_review_snapshot_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Published review snapshots are immutable';
end;
$$;
drop trigger if exists review_snapshots_immutable on public.review_snapshots;
create trigger review_snapshots_immutable before update or delete or truncate
on public.review_snapshots for each statement execute function public.reject_review_snapshot_change();
revoke all on function public.reject_review_snapshot_change() from public, anon, authenticated, service_role;

-- The only application write entry point. A request is atomic and safe to retry.
create or replace function public.ingest_review_snapshots(p_snapshots jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item jsonb;
  existing public.review_snapshots%rowtype;
  body jsonb;
  raw text;
  inserted_count integer := 0;
  skipped_count integer := 0;
  affected integer;
begin
  if jsonb_typeof(p_snapshots) <> 'array' or jsonb_array_length(p_snapshots) > 200 then
    raise exception 'Expected at most 200 snapshots per request';
  end if;
  for item in select value from jsonb_array_elements(p_snapshots) loop
    raw := item->>'raw_json';
    body := raw::jsonb;
    if raw is null or body->>'id' is distinct from item->>'review_id'
      or body->>'commit' is distinct from item->>'commit_sha'
      or body->>'repository' is distinct from item->>'repository'
      or (item->>'revision_id' <> 'initial' and (
        body->>'revisionId' is distinct from item->>'revision_id'
        or (body->>'reviewedAt')::timestamptz is distinct from (item->>'reviewed_at')::timestamptz)) then
      raise exception 'Snapshot metadata mismatch';
    end if;
    insert into public.review_snapshots
      (review_id,revision_id,reviewed_at,repository,commit_sha,payload,raw_json,content_hash)
    values (item->>'review_id',item->>'revision_id',(item->>'reviewed_at')::timestamptz,
      item->>'repository',item->>'commit_sha',body,raw,item->>'content_hash')
    on conflict (review_id,revision_id) do nothing;
    get diagnostics affected = row_count;
    if affected = 1 then
      inserted_count := inserted_count + 1;
    else
      select * into strict existing from public.review_snapshots
        where review_id = item->>'review_id' and revision_id = item->>'revision_id';
      if existing.raw_json is distinct from raw or existing.content_hash is distinct from item->>'content_hash'
        or existing.reviewed_at is distinct from (item->>'reviewed_at')::timestamptz then
        raise exception 'Existing snapshot differs; refusing overwrite';
      end if;
      skipped_count := skipped_count + 1;
    end if;
  end loop;
  return jsonb_build_object('inserted',inserted_count,'existing',skipped_count);
end;
$$;
revoke all on function public.ingest_review_snapshots(jsonb) from public, anon, authenticated;
grant execute on function public.ingest_review_snapshots(jsonb) to service_role;

comment on table public.review_snapshots is 'Immutable student GitHub review archive; application access through service-only ingestion RPC.';
commit;
