-- ---------------------------------------------------------------------------
-- 0074 — a fabrication option knows which stage it happens at
--
-- 0073 let a job-work process say WHICH lamination. This is what makes that
-- choosable without nonsense: without a mapping, a picker offering every
-- option against every stage would happily record "stage LAMINATION, kind
-- Binding", and nothing in the database could object.
--
-- MANY-TO-ONE, WHICH IS THE WHOLE POINT. Three laminations happen at the one
-- LAMINATION stage; four pastings at the one PASTING stage. 0019's comment
-- says stage and fabrication "are not one-to-one and cannot be forced to be" —
-- and that stands. What it argued against was hanging a detail column off the
-- design's ROUTE, which had one row per stage and so could not hold three
-- laminations. A stage on the OPTION is the other direction: each option
-- happens at one stage, and a stage may host several options. That direction
-- fits in a column, and it is the direction the factory actually runs.
--
-- NULLABLE, because two options genuinely have no stage. Varnish and Binding
-- are on the paper job card and not in the stage list at all — 0019 noted that
-- about Varnish and nothing has changed. A guessed stage would be worse than
-- none: it would put varnishing on a floor position that does not exist. They
-- are left null and recorded in BACKLOG rather than invented here.
--
-- SAFE BEFORE THE DEPLOY: one nullable column and an UPDATE over fourteen
-- rows of configuration. Running code selects by name and cannot see it.
-- ---------------------------------------------------------------------------

ALTER TABLE "fabrication_option"
  ADD COLUMN IF NOT EXISTS "stage_code" text REFERENCES "stage"("code");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "fabrication_option_stage_idx"
  ON "fabrication_option" ("stage_code")
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint

UPDATE fabrication_option o
   SET stage_code = m.stage_code
  FROM (VALUES
    ('PAPER_CUTTING',      'PAPER_CUTTING'),
    -- All three laminations happen at the one lamination stage.
    ('N_LAMINATION',       'LAMINATION'),
    ('THERMAL',            'LAMINATION'),
    ('SILVER_LAMINATION',  'LAMINATION'),
    ('UV',                 'UV'),
    ('HYBRID_UV',          'HYBRID_UV'),
    ('FOILING',            'FOILING'),
    ('EMBOSSING',          'EMBOSSING'),
    -- The die is what DIE_CUT runs with.
    ('DIE',                'DIE_CUT'),
    -- All four pastings happen at the one pasting stage.
    ('BOX_PASTING_PLASMA', 'PASTING'),
    ('BOX_PASTING_MANUAL', 'PASTING'),
    ('LOCK_PASTING',       'PASTING'),
    ('SIDE_PASTING',       'PASTING')
    -- VARNISH and BINDING are deliberately absent: no such stage exists.
  ) AS m(code, stage_code)
 WHERE o.code = m.code
   AND o.deleted_at IS NULL;
