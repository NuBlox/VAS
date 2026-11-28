# MySQL Schema Migration Safety — Initial Commercial Hardening

**Status:** First safety gate, not a finished database migration service. VAS remains localhost-only.

## What works

`npm run schema:plan -- old.project.json new.project.json --out review-plan.json` produces a **read-only** JSON plan containing a stable SHA-256 identity, previous/proposed model fingerprints, a bounded additive DDL draft, specific blocked changes and an operator-facing risk summary. It never opens a database connection or runs SQL. `--out` refuses to overwrite an existing plan.

The planner uses stable model and field IDs, rather than array order or human display names, so UI changes, field order and model order do not become database migrations. Its conservative supported draft changes are **new tables** and **nullable, non-key, unindexed, non-referencing columns**. New-table foreign keys are emitted after CREATE TABLE statements. It blocks rename, deletion, primary-key/unique/required/foreign-key/type alterations, and constraints added to existing tables. If any blocking change is detected, it emits **no partial DDL**.

Publishing metadata with a changed physical schema is **blocked**, even with the legacy `--allow-schema-change` flag. A dry run remains possible for inspection, but is not a database migration or proof of database compatibility. Publication of UI/workflow-only updates to an unchanged physical schema still works.

## Review workflow (no automatic application)

1. Export the currently published project and proposed VAS project into separate JSON files.
2. Run `npm run schema:plan -- ./old.project.json ./new.project.json --out ./review-plan.json` and inspect `blocked`, `changes`, `planId`, `previousSchemaHash`, `nextSchemaHash` and `sql`.
3. **Do not** apply the DDL just because a plan reports `safe: true`. First compare the actual MySQL schema, inspect existing data and take/test a backup. MySQL DDL may commit implicitly; it is not rolled back with an ordinary application transaction.
4. For changed schemas, stop here: VAS cannot yet verify the applied schema against the reviewed plan, record a durable migration ledger or safely coordinate schema change and project release. Those are prerequisites for lifting the publication guard.
5. If only UI/workflow settings changed, `npm run runtime:publish -- ./new.project.json --dry-run` followed by a normal reviewed publication remains supported.

## Commercial release backlog

- Add schema introspection and comparison against the *live* database (including indexes, constraints and charset).
- Add a migration ledger with versioned checksums, explicit operator approval, locking and repeatable preflight.
- Add a separate additive executor with tested backup/restore and failure recovery.
- Define two-phase expand/contract migrations and compatibility checks for non-additive changes.
- Exercise MySQL DDL failure injection, partial application, concurrent deployment and retry in CI.
- Test restoring actual backups, not just creating files; obtain independent data-recovery assurance.

Tracked by [commercial data lifecycle issue #33](https://github.com/NuBlox/VAS/issues/33). The existence of this planner **does not** meet issue #33's commercial release gate.
