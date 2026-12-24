-- Codistan staging read-only expansion diagnosis. No PII, no private payloads.
select json_build_object(
  'learning_modules', (select count(*)::int from learning_modules),
  'published_module_versions', (select count(*)::int from learning_module_versions where state = 'published'),
  'published_skills', (select count(*)::int from skills where status = 'published'),
  'published_skill_versions_en', (
    select count(*)::int from skill_versions
     where locale = 'en' and status = 'published'
       and reviewed_at is not null and published_at <= clock_timestamp()
  ),
  'v2x_banks', (select count(*)::int from v2x_banks),
  'v2x_banks_frozen', (select count(*)::int from v2x_banks where state = 'frozen'),
  'v2x_slots', (select count(*)::int from v2x_slots),
  'v2x_variants', (select count(*)::int from v2x_variants),
  'v2x_approvals', (select count(*)::int from v2x_approvals),
  'v2x_releases', (select count(*)::int from v2x_releases),
  'v2x_releases_active', (select count(*)::int from v2x_releases where withdrawn_at is null),
  'v2x_grants', (select count(*)::int from v2x_grants),
  'v2x_grants_active', (
    select count(*)::int from v2x_grants
     where revoked_at is null and expires_at > clock_timestamp()
  ),
  'v2x_reviewer_grants', (select count(*)::int from v2x_reviewer_grants),
  'modules_with_frozen_bank', (
    select count(distinct mv.module_id)::int
      from v2x_banks b
      join learning_module_versions mv on mv.id = b.module_version_id
     where b.state = 'frozen'
  ),
  'courses_with_six_frozen_banks', (
    select count(*)::int from (
      select p.id
        from learning_paths p
        join learning_modules m on m.learning_path_id = p.id
        join learning_module_versions mv on mv.module_id = m.id and mv.state = 'published'
        join v2x_banks b on b.module_version_id = mv.id and b.state = 'frozen'
       where p.status = 'published'
       group by p.id
      having count(distinct m.id) = 6
    ) s
  ),
  'waiver_publishers', (
    select count(*)::int from admin_role_assignments
     where reason = 'PM multi-role waiver Codistan staging 2026-12-21'
       and role = 'publisher' and revoked_at is null
  ),
  'waiver_reviewers', (
    select count(*)::int from admin_role_assignments
     where reason = 'PM multi-role waiver Codistan staging 2026-12-21'
       and role = 'content_reviewer' and revoked_at is null
  ),
  'qa_subject_ready', exists (
    select 1 from user_email_identities e
    join admin_role_assignments r on r.user_id = e.user_id
     where e.email_normalized = 'skillup+v2-subject@codistan.org'
       and r.role = 'content_reviewer' and r.revoked_at is null
  ),
  'qa_a11y_ready', exists (
    select 1 from user_email_identities e
    join admin_role_assignments r on r.user_id = e.user_id
     where e.email_normalized = 'skillup+v2-a11y@codistan.org'
       and r.role = 'content_reviewer' and r.revoked_at is null
  ),
  'qa_publisher_ready', exists (
    select 1 from user_email_identities e
    join admin_role_assignments r on r.user_id = e.user_id
     where e.email_normalized = 'skillup+v2-publisher@codistan.org'
       and r.role = 'publisher' and r.revoked_at is null
  ),
  'qa_learner_phone', exists (
    select 1 from user_phone_identities where phone_normalized = '+923990000004'
  ),
  'qa_negative_phone', exists (
    select 1 from user_phone_identities where phone_normalized = '+923990000006'
  ),
  'qa_reviewer_phone', exists (
    select 1 from user_phone_identities where phone_normalized = '+923990000005'
  ),
  'mpin_user', exists (
    select 1 from user_phone_identities where phone_normalized = '+923123456789'
  ),
  'mpin_premium', exists (
    select 1
      from user_phone_identities ph
      join entitlements e on e.user_id = ph.user_id
     where ph.phone_normalized = '+923123456789'
       and e.status in ('active', 'grace')
       and e.revoked_at is null
       and e.starts_at <= clock_timestamp()
       and coalesce(e.grace_ends_at, e.ends_at) > clock_timestamp()
  ),
  'qa_learner_premium', exists (
    select 1
      from user_phone_identities ph
      join entitlements e on e.user_id = ph.user_id
     where ph.phone_normalized = '+923990000004'
       and e.status in ('active', 'grace')
       and e.revoked_at is null
       and coalesce(e.grace_ends_at, e.ends_at) > clock_timestamp()
  ),
  'sha256_ok', encode(sha256(convert_to('codistan-diagnose', 'UTF8')), 'hex') ~ '^[0-9a-f]{64}$'
);
