import { loadExpansionPrivateBanks } from "./validate-v2-expansion-private.mjs";

// Candidate operator API. Caller must use a verified disposable/staging connection,
// with explicit authorization. No CLI or deployment workflow registers this yet.
export async function importExpansionDrafts(client, directory, pins, options) {
  const reject = () => {
    throw new Error("Expansion draft import rejected; no content logged.");
  };
  if (
    !options ||
    !["test", "staging"].includes(options.environment) ||
    process.env.APP_ENV !== options.environment ||
    !["dry-run", "apply"].includes(options.mode) ||
    (options.mode === "apply" && options.confirm !== "IMPORT_EXPANSION_DRAFTS_ONLY") ||
    typeof options.expectedDatabase !== "string" ||
    !options.expectedDatabase ||
    !Array.isArray(pins)
  ) {
    reject();
  }
  const { drafts } = loadExpansionPrivateBanks(directory);
  if (pins.length !== drafts.length) reject();
  const ids = new Set();
  const results = [];
  try {
    await client.query("begin isolation level serializable");
    await client.query("set local lock_timeout = '5s'");
    await client.query("set local statement_timeout = '60s'");
    const identity = await client.query("select current_database() as name");
    if (identity.rows[0]?.name !== options.expectedDatabase) reject();
    for (const { bank, digest } of drafts) {
      const candidates = pins.filter(
        (pin) => pin.moduleVersionId === bank.moduleVersionId && pin.contentDigest === digest,
      );
      const pin = candidates[0];
      if (
        candidates.length !== 1 ||
        !pin ||
        pin.courseSlug !== bank.courseSlug ||
        ids.has(pin.moduleVersionId)
      ) {
        reject();
      }
      ids.add(pin.moduleVersionId);
      const mapping = await client.query(
        `select m.id as module_id, sk.slug as course_slug
         from learning_module_versions mv
         join learning_modules m on m.id=mv.module_id
         join learning_paths p on p.id=m.learning_path_id
         join skills sk on sk.id=p.skill_id
         where mv.id=$1 and mv.state='published' and mv.reviewed_at is not null
           and mv.published_at<=clock_timestamp() for share of mv`,
        [pin.moduleVersionId],
      );
      if (
        mapping.rowCount !== 1 ||
        mapping.rows[0].course_slug !== bank.courseSlug ||
        mapping.rows[0].module_id !== pin.canonicalModuleId
      ) {
        reject();
      }
      const objectives = await client.query(
        `select distinct o.id::text as id
         from lesson_versions le join level_versions lv on lv.lesson_version_id=le.id
         join learning_objectives o on o.level_version_id=lv.id
         where le.module_version_id=$1 and le.state='published'
           and lv.state='published' and o.assessable`,
        [pin.moduleVersionId],
      );
      const valid = new Set(objectives.rows.map((row) => row.id));
      if (bank.objectiveIds.some((id) => !valid.has(id))) reject();
      const existing = await client.query(
        "select id from v2x_banks where module_version_id=$1 and content_digest=$2",
        [pin.moduleVersionId, digest],
      );
      // Refuse accidental duplicate import; a separate read-only reconciliation
      // is required to resume a previously committed batch.
      if (existing.rowCount !== 0) reject();
      const inserted = await client.query(
        `insert into v2x_banks(module_version_id,content_digest,policy_version)
         values($1,$2,$3) returning id`,
        [pin.moduleVersionId, digest, bank.policyVersion],
      );
      const bankId = inserted.rows[0]?.id;
      if (!bankId) reject();
      // Objective tasks first; pending written tasks never precede a daily lock.
      const ordered = [...bank.slots].sort(
        (a, b) =>
          Number(a.variants[0].item.type === "written") -
          Number(b.variants[0].item.type === "written"),
      );
      let variants = 0;
      for (const [ordinal, slot] of ordered.entries()) {
        const item = slot.variants[0].item;
        await client.query(
          `insert into v2x_slots(bank_id,slot_id,ordinal,response_type,max_points)
           values($1,$2,$3,$4,$5)`,
          [bankId, slot.slotId, ordinal, item.type, item.points],
        );
        for (const [n, entry] of slot.variants.entries()) {
          const { item: definition, evaluation, evaluatorVersion, hint } = entry;
          await client.query(
            `insert into v2x_variants(bank_id,slot_id,variant_id,variant_no,
               response_type,max_points,public_payload) values($1,$2,$3,$4,$5,$6,$7::jsonb)`,
            [
              bankId,
              slot.slotId,
              definition.versionId,
              n,
              definition.type,
              definition.points,
              JSON.stringify(definition),
            ],
          );
          await client.query(
            `insert into v2x_evaluators(bank_id,slot_id,variant_id,evaluator_version,
               private_payload,hint) values($1,$2,$3,$4,$5::jsonb,$6)`,
            [
              bankId,
              slot.slotId,
              definition.versionId,
              evaluatorVersion,
              JSON.stringify({
                evaluation,
                explanation: entry.explanation,
                distractorRationales: entry.distractorRationales,
              }),
              hint,
            ],
          );
          variants++;
        }
      }
      await client.query("update v2x_banks set state='frozen' where id=$1", [bankId]);
      results.push({ bankId, digest, primarySlots: ordered.length, variants });
    }
    await client.query(options.mode === "apply" ? "commit" : "rollback");
    return {
      committed: options.mode === "apply",
      publicationAllowed: false,
      banks: results,
    };
  } catch {
    await client.query("rollback").catch(() => undefined);
    reject();
  }
}
