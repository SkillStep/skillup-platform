-- Admin-managed campaign definitions for dynamic tracking URL generation
-- and campaign-scoped ops reporting filters.

create table if not exists admin_campaign_definitions (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  landing_page_url text not null,
  attributes jsonb not null default '[]'::jsonb,
  generated_url text not null,
  status text not null default 'active',
  created_by uuid references users (id) on delete set null,
  updated_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admin_campaign_definitions_name_nonempty check (char_length(trim(name)) >= 2),
  constraint admin_campaign_definitions_landing_nonempty check (char_length(trim(landing_page_url)) >= 1),
  constraint admin_campaign_definitions_generated_nonempty check (char_length(trim(generated_url)) >= 1),
  constraint admin_campaign_definitions_status_allowed check (status in ('active', 'archived')),
  constraint admin_campaign_definitions_attributes_array check (jsonb_typeof(attributes) = 'array')
);

create unique index if not exists admin_campaign_definitions_active_name_uidx
  on admin_campaign_definitions (lower(trim(name)))
  where status = 'active';

create index if not exists admin_campaign_definitions_status_updated_idx
  on admin_campaign_definitions (status, updated_at desc);
