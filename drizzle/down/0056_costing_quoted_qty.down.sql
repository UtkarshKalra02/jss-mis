-- Down for 0056 — back to `good_finished_qty`.
--
-- EXACT AND LOSSLESS, which is unusual for a down file in this project. A
-- rename has no data in it: every row keeps its value, the CHECK follows the
-- name back, and nothing has to be guessed or reconstructed.
--
-- What does NOT come back is the meaning. Rolling this back restores a column
-- whose name says "what actually came out good" while every screen above it
-- still quotes a customer with it, which is the state DD16 existed to end.
-- Roll it back to get an old build running, not to settle what the field is.

ALTER TABLE "costing_sheet" RENAME COLUMN "quoted_qty" TO "good_finished_qty";
