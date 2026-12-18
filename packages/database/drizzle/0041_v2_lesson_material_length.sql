-- Proposed additive widening for lesson teaching text; no publishing or data mutation.
ALTER TABLE level_versions DROP CONSTRAINT level_versions_instructions_length;
--> statement-breakpoint
ALTER TABLE level_versions ADD CONSTRAINT level_versions_instructions_length CHECK (char_length(instructions) BETWEEN 20 AND 4000);
