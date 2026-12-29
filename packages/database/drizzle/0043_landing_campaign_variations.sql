-- Marketing-managed landing campaign variations.
-- Each published parameter swaps only the top banner on the SkillUp landing template.

create table if not exists landing_campaign_variations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  parameter text not null,
  package text not null default '1',
  status text not null default 'draft',
  alt_text text not null default 'SkillUp Premium campaign banner',
  desktop_fallback_path text,
  mobile_fallback_path text,
  desktop_mime text,
  mobile_mime text,
  desktop_width integer,
  desktop_height integer,
  mobile_width integer,
  mobile_height integer,
  desktop_banner bytea,
  mobile_banner bytea,
  created_by uuid references users (id) on delete set null,
  updated_by uuid references users (id) on delete set null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint landing_campaign_variations_name_nonempty check (char_length(trim(name)) >= 2),
  constraint landing_campaign_variations_parameter_format check (parameter ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  constraint landing_campaign_variations_package_nonempty check (char_length(trim(package)) >= 1),
  constraint landing_campaign_variations_status_allowed check (status in ('draft', 'published', 'unpublished'))
);

create unique index if not exists landing_campaign_variations_parameter_uidx
  on landing_campaign_variations (parameter);

create index if not exists landing_campaign_variations_status_updated_idx
  on landing_campaign_variations (status, updated_at desc);

insert into landing_campaign_variations (
  name, parameter, package, status, alt_text,
  desktop_fallback_path, mobile_fallback_path,
  desktop_width, desktop_height, mobile_width, mobile_height, published_at
) values
  ('Default Premium', 'default', 'default', 'published', 'SkillUp Premium: Learn AI Skills through games for better earning.',
   '/landing/skillup-premium-banner-v2.jpg', '/landing/skillup-premium-banner-mobile-v3.jpg',
   1600, 639, 864, 1152, now()),
  ('TikTok Scotty', 'scotty', '2', 'published', 'SkillUp Premium TikTok campaign banner',
   '/landing/tiktok-campaign-banner-web-scotty.png', '/landing/tiktok-campaign-banner-mobile-scotty.png',
   1983, 793, 962, 1282, now()),
  ('3 AI tools', '3aitools', '3', 'published', 'SkillUp Premium TikTok campaign banner — 3 AI tools',
   '/landing/tiktok-campaign-banner-web-aitools.png', '/landing/tiktok-campaign-banner-mobile-aitools.png',
   1983, 793, 768, 1024, now()),
  ('Ranchers vouchers', 'ranchersvouchers', '4', 'published', 'SkillUp Premium TikTok campaign banner — Ranchers voucher',
   '/landing/tiktok-campaign-banner-web-ranchers.png', '/landing/tiktok-campaign-banner-mobile-ranchers.png',
   1983, 793, 1086, 1448, now()),
  ('Ranchers', 'ranchers', '1', 'published', 'SkillUp Premium TikTok campaign banner — Ranchers voucher',
   '/landing/tiktok-campaign-banner-web-ranchers.png', '/landing/tiktok-campaign-banner-mobile-ranchers.png',
   1983, 793, 1086, 1448, now()),
  ('Interview', 'interview', '5', 'published', 'SkillUp Premium TikTok campaign banner — Interview',
   '/landing/tiktok-campaign-banner-web-interview.png', '/landing/tiktok-campaign-banner-mobile-interview.png',
   1983, 793, 1086, 1448, now()),
  ('Fiverr order', 'fiverorder', '6', 'published', 'SkillUp Premium TikTok campaign banner — Fiverr order',
   '/landing/tiktok-campaign-banner-web-fiverr.png', '/landing/tiktok-campaign-banner-mobile-fiverr.png',
   1983, 793, 768, 1024, now()),
  ('English Seekho', 'englishseekho', '7', 'published', 'SkillUp Premium TikTok campaign banner — English Seekho',
   '/landing/tiktok-campaign-banner-web-englishseekho.png', '/landing/tiktok-campaign-banner-mobile-englishseekho.png',
   1280, 511, 960, 1280, now())
on conflict (parameter) do nothing;
