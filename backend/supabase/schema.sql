-- BriefReady Supabase PostgreSQL Schema (Step 1)
-- Reference contract: contract/API.md and contract/sample-projects.json
--
-- Security model:
--   * Browser clients (anon, authenticated) have ZERO direct table or function access.
--   * The FastAPI backend connects using the server-only SUPABASE_SECRET_KEY (service_role),
--     verifies the user's Supabase Auth JWT, and enforces owner_id checks on every operation.
--   * RLS is enabled on all tables with explicit deny policies for anon and authenticated
--     as defense-in-depth, since service_role bypasses RLS.

-- Ensure gen_random_uuid() is available (built-in on PostgreSQL 13+, pgcrypto on older).
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Projects table
-- ---------------------------------------------------------------------------
create table if not exists public.projects (
    id uuid primary key default gen_random_uuid(),
    -- Cascade-delete projects when the owning Supabase Auth user is deleted.
    owner_id uuid not null references auth.users(id) on delete cascade,
    -- Project names must be trimmed and 1..120 characters (contract/API.md).
    name text not null
        constraint chk_projects_name_length check (char_length(btrim(name)) between 1 and 120)
        constraint chk_projects_name_trimmed check (name = btrim(name)),
    -- Client names are optional (nullable), but when present must be trimmed and 1..120 chars.
    client_name text null
        constraint chk_projects_client_name_length check (
            client_name is null or char_length(btrim(client_name)) between 1 and 120
        )
        constraint chk_projects_client_name_trimmed check (
            client_name is null or client_name = btrim(client_name)
        ),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    -- Null until the first brief version is saved; FK added after brief_versions exists.
    current_version_id uuid null
);

-- Index for GET /projects: owned projects ordered most recently updated first, ties by id.
create index if not exists idx_projects_owner_updated
    on public.projects (owner_id, updated_at desc, id asc);

-- ---------------------------------------------------------------------------
-- 2. Brief versions table (immutable snapshots)
-- ---------------------------------------------------------------------------
create table if not exists public.brief_versions (
    id uuid primary key default gen_random_uuid(),
    -- Deleting a project atomically cascades to all of its saved brief versions.
    project_id uuid not null references public.projects(id) on delete cascade,
    version_number integer not null
        constraint chk_brief_versions_positive_number check (version_number >= 1),
    created_at timestamptz not null default now(),
    -- Complete Brief object from contract/API.md.
    brief jsonb not null
        constraint chk_brief_versions_brief_object check (
            jsonb_typeof(brief) = 'object'
            and brief ?& array[
                'originalRequest',
                'replies',
                'points',
                'checklist',
                'questions',
                'contradictions'
            ]
        ),
    -- Complete 5-field ActionState object from contract/API.md.
    action_state jsonb not null
        constraint chk_brief_versions_action_state_object check (
            jsonb_typeof(action_state) = 'object'
            and action_state ?& array[
                'checkedIds',
                'checklistReviewIds',
                'previousItems',
                'questionReviewIds',
                'questionPreferences'
            ]
        ),
    constraint uq_brief_versions_project_version unique (project_id, version_number),
    -- Composite unique key used by projects.fk_projects_current_version so a project
    -- can never reference a version belonging to a different project.
    constraint uq_brief_versions_project_id_id unique (project_id, id)
);

-- Index for GET /projects/{projectId}/versions: newest version first.
create index if not exists idx_brief_versions_project_version
    on public.brief_versions (project_id, version_number desc);

-- ---------------------------------------------------------------------------
-- 3. Cross-table foreign key for current_version_id
-- ---------------------------------------------------------------------------
-- Using a composite FK (id, current_version_id) -> brief_versions(project_id, id)
-- with default MATCH SIMPLE allows current_version_id to be NULL before the first
-- save, while strictly guaranteeing that any non-null current_version_id belongs
-- to the exact same project. DEFERRABLE INITIALLY DEFERRED ensures project deletion
-- cascades cleanly without FK ordering conflicts.
alter table public.projects
    add constraint fk_projects_current_version
    foreign key (id, current_version_id)
    references public.brief_versions(project_id, id)
    deferrable initially deferred;

-- ---------------------------------------------------------------------------
-- 4. Row Level Security (RLS) & role privileges
-- ---------------------------------------------------------------------------
alter table public.projects enable row level security;
alter table public.brief_versions enable row level security;

-- Revoke all direct table privileges from browser-accessible roles.
revoke all on table public.projects from public, anon, authenticated;
revoke all on table public.brief_versions from public, anon, authenticated;

-- Defense-in-depth explicit deny policies for browser roles.
create policy deny_all_projects_for_browser_roles
    on public.projects
    as restrictive
    for all
    to anon, authenticated
    using (false)
    with check (false);

create policy deny_all_brief_versions_for_browser_roles
    on public.brief_versions
    as restrictive
    for all
    to anon, authenticated
    using (false)
    with check (false);

-- Grant table access exclusively to the backend service_role.
-- brief_versions are immutable snapshots, so UPDATE is intentionally omitted.
grant select, insert, update, delete on table public.projects to service_role;
grant select, insert, delete on table public.brief_versions to service_role;

-- ---------------------------------------------------------------------------
-- 5. Atomic version-saving function (callable by backend service_role only)
-- ---------------------------------------------------------------------------
-- Handles optimistic concurrency (baseVersionId), idempotent retries when the
-- submitted brief and action_state match the current saved version, sequential
-- version_number allocation, and current_version_id/updated_at updates inside
-- a single transaction with row-level locking on the parent project.
create or replace function public.save_brief_version(
    p_project_id uuid,
    p_owner_id uuid,
    p_base_version_id uuid,
    p_brief jsonb,
    p_action_state jsonb
)
returns table (
    status text,
    project_id uuid,
    project_name text,
    project_client_name text,
    project_created_at timestamptz,
    project_updated_at timestamptz,
    project_current_version_id uuid,
    version_id uuid,
    version_number integer,
    version_created_at timestamptz,
    version_brief jsonb,
    version_action_state jsonb
)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
    v_project public.projects%rowtype;
    v_current public.brief_versions%rowtype;
    v_new_version public.brief_versions%rowtype;
    v_next_version integer;
    v_now timestamptz;
begin
    -- Lock the project row for the duration of this transaction to serialize
    -- concurrent saves for the same project.
    select *
    into v_project
    from public.projects
    where id = p_project_id
      and owner_id = p_owner_id
    for update;

    if not found then
        return query select
            'not_found'::text,
            null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::uuid,
            null::uuid, null::integer, null::timestamptz, null::jsonb, null::jsonb;
        return;
    end if;

    if v_project.current_version_id is not null then
        select bv.*
        into v_current
        from public.brief_versions bv
        where bv.id = v_project.current_version_id
          and bv.project_id = p_project_id;

        -- Idempotency: if the submitted snapshot is identical to the current saved
        -- snapshot, return the current version without creating a duplicate (safe retries).
        if found and v_current.brief = p_brief and v_current.action_state = p_action_state then
            return query select
                'unchanged'::text,
                v_project.id, v_project.name, v_project.client_name,
                v_project.created_at, v_project.updated_at, v_project.current_version_id,
                v_current.id, v_current.version_number, v_current.created_at,
                v_current.brief, v_current.action_state;
            return;
        end if;

        -- Optimistic concurrency check: reject different snapshots on stale baseVersionId.
        if p_base_version_id is distinct from v_project.current_version_id then
            return query select
                'conflict'::text,
                v_project.id, v_project.name, v_project.client_name,
                v_project.created_at, v_project.updated_at, v_project.current_version_id,
                null::uuid, null::integer, null::timestamptz, null::jsonb, null::jsonb;
            return;
        end if;
    else
        -- No version exists yet; baseVersionId must be null.
        if p_base_version_id is not null then
            return query select
                'conflict'::text,
                v_project.id, v_project.name, v_project.client_name,
                v_project.created_at, v_project.updated_at, v_project.current_version_id,
                null::uuid, null::integer, null::timestamptz, null::jsonb, null::jsonb;
            return;
        end if;
    end if;

    select coalesce(max(bv.version_number), 0) + 1
    into v_next_version
    from public.brief_versions bv
    where bv.project_id = p_project_id;

    v_now := now();

    insert into public.brief_versions (
        project_id,
        version_number,
        created_at,
        brief,
        action_state
    )
    values (
        p_project_id,
        v_next_version,
        v_now,
        p_brief,
        p_action_state
    )
    returning * into v_new_version;

    update public.projects
    set current_version_id = v_new_version.id,
        updated_at = v_now
    where id = p_project_id
    returning * into v_project;

    return query select
        'created'::text,
        v_project.id, v_project.name, v_project.client_name,
        v_project.created_at, v_project.updated_at, v_project.current_version_id,
        v_new_version.id, v_new_version.version_number, v_new_version.created_at,
        v_new_version.brief, v_new_version.action_state;
end;
$$;

-- Restrict execution of save_brief_version strictly to the backend service_role.
revoke all on function public.save_brief_version(uuid, uuid, uuid, jsonb, jsonb)
    from public, anon, authenticated;
grant execute on function public.save_brief_version(uuid, uuid, uuid, jsonb, jsonb)
    to service_role;
