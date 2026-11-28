/**
 * Deterministic, review-only MySQL schema evolution plan.
 * This module NEVER connects to a database or executes DDL. In-place changes
 * require a later, separately qualified migration executor and schema probe.
 */
import { createHash } from 'node:crypto';
import { validateProject } from './model.js';

const SQL_TYPES = Object.freeze({
  string: 'VARCHAR(255)', text: 'TEXT', integer: 'BIGINT UNSIGNED',
  decimal: 'DECIMAL(18,4)', boolean: 'TINYINT(1)', date: 'DATE', datetime: 'DATETIME(3)'
});
const q = identifier => '`' + identifier + '`'; // validateProject enforces ASCII SQL identifiers
const schemaFields = field => ({
  id: field.id, name: field.name, type: field.type, required: field.required,
  unique: field.unique, primary: field.primary,
  referenceModelId: field.referenceModelId, referenceFieldId: field.referenceFieldId
});
const fieldSignature = field => JSON.stringify(schemaFields(field));
const signature = project => JSON.stringify(project.models
  .map(model => ({id:model.id,table:model.table,fields:model.fields.map(schemaFields).sort((a,b)=>a.id.localeCompare(b.id))}))
  .sort((a,b)=>a.id.localeCompare(b.id)));
const hash = value => createHash('sha256').update(value).digest('hex');
const columnSql = field => {
  let sql = `${q(field.name)} ${SQL_TYPES[field.type]}`;
  if(field.required || field.primary) sql += ' NOT NULL';
  if(field.primary && field.type === 'integer') sql += ' AUTO_INCREMENT';
  if(field.unique && !field.primary) sql += ' UNIQUE';
  return sql;
};

/**
 * Compare two fully validated projects, matching stable model and field IDs.
 * A rename, type change, constraint change or deletion is ALWAYS blocked,
 * never silently treated as a safe add.
 *
 * Allowed SQL is a DRAFT only: newly created tables and nullable, unindexed,
 * non-reference columns. Even approved DDL requires backup, inspection and
 * separate manual execution before publishing the new project metadata.
 */
export function planSchemaMigration(previous, next) {
  validateProject(previous);
  validateProject(next);
  if(previous.id !== next.id) throw new Error('Cannot migrate between different project IDs');
  const before = hash(signature(previous));
  const after = hash(signature(next));
  const blocked = [];
  const changes = [];
  const statements = [];
  const oldModels = new Map(previous.models.map(m=>[m.id,m]));
  const newModels = new Map(next.models.map(m=>[m.id,m]));
  for(const model of previous.models) {
    if(!newModels.has(model.id)) blocked.push(`Model ${model.table} was removed; manual data-preservation plan required`);
  }
  // Existing tables first: only additive nullable columns without constraints.
  for(const model of next.models) {
    const old = oldModels.get(model.id);
    if(!old) continue;
    if(model.table !== old.table) {
      blocked.push(`Model ${old.table} was renamed to ${model.table}`);
      continue;
    }
    const prevFields = new Map(old.fields.map(f=>[f.id,f]));
    const nowFields = new Map(model.fields.map(f=>[f.id,f]));
    for(const field of old.fields) {
      const nextField = nowFields.get(field.id);
      if(!nextField) blocked.push(`Column ${old.table}.${field.name} was removed`);
      else if(fieldSignature(field)!==fieldSignature(nextField)) blocked.push(`Column ${old.table}.${field.name} was renamed or changed`);
    }
    for(const field of model.fields) if(!prevFields.has(field.id)) {
      if(field.required || field.primary || field.unique || field.referenceModelId || field.referenceFieldId) {
        blocked.push(`New column ${model.table}.${field.name} needs a reviewed backfill, key or constraint plan`);
      } else {
        changes.push({kind:'add_nullable_column',table:model.table,column:field.name});
        statements.push(`ALTER TABLE ${q(model.table)} ADD COLUMN ${columnSql(field)} NULL;`);
      }
    }
  }
  // New tables can be created without copying or deleting existing records.
  // The foreign keys are emitted after every CREATE TABLE, avoiding ordering bugs.
  for(const model of next.models) if(!oldModels.has(model.id)) {
    const cols = [...model.fields.map(f=>'  '+columnSql(f)),
      `  PRIMARY KEY (${q(model.fields.find(f=>f.primary).name)})`];
    changes.push({kind:'create_table',table:model.table});
    statements.push(`CREATE TABLE ${q(model.table)} (\n${cols.join(',\n')}\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);
  }
  for(const model of next.models) if(!oldModels.has(model.id)) {
    for(const field of model.fields) if(field.referenceModelId) {
      const target = newModels.get(field.referenceModelId);
      const targetField = target.fields.find(f=>f.id===field.referenceFieldId);
      const constraint=`fk_${model.table}_${field.name}`;
      if(constraint.length>64) blocked.push(`Foreign-key identifier exceeds MySQL limit: ${constraint}`);
      else statements.push(`ALTER TABLE ${q(model.table)} ADD CONSTRAINT ${q(constraint)} FOREIGN KEY (${q(field.name)}) REFERENCES ${q(target.table)} (${q(targetField.name)});`);
    }
  }
  const changed = before!==after;
  const safe = blocked.length===0;
  const sql = [
    '-- VAS REVIEW-ONLY DDL DRAFT. NEVER AUTO-APPLIED.',
    '-- Take a verified backup and inspect actual MySQL schema before execution.',
    '-- Confirm database migration separately before publishing new metadata.',
    ...(blocked.length?['-- BLOCKED: no migration SQL emitted until all breaking changes are resolved.']:statements)
  ].join('\n\n')+'\n';
  return {version:1,changed,safe,previousSchemaHash:before,nextSchemaHash:after,
    changes,blocked,sql,planId:hash(JSON.stringify({previousSchemaHash:before,nextSchemaHash:after,changes,blocked,statements}))};
}

export function verifySchemaPlan(previous, next, candidate) {
  const expected=planSchemaMigration(previous,next);
  if(!candidate || candidate.version!==1 || !expected.changed || !expected.safe ||
     candidate.planId!==expected.planId || candidate.previousSchemaHash!==expected.previousSchemaHash ||
     candidate.nextSchemaHash!==expected.nextSchemaHash) {
    throw new Error('Schema migration plan does not match the published and proposed data models');
  }
  return expected;
}

/** A schema change is never a publish-only operation. DDL may have been
 * drafted, but cannot be attested without a separate DB schema probe. */
export function requireSchemaCompatibility(previous,next,{dryRun=false}={}) {
  const plan=planSchemaMigration(previous,next);
  if(plan.changed&&!dryRun)throw new Error(
    `Schema changed (plan ${plan.planId}). Publication is blocked until an independently validated database migration mechanism is implemented. Generate the review-only plan first; --allow-schema-change does not bypass this safeguard.`);
  return plan;
}
