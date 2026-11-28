import test from 'node:test';
import assert from 'node:assert/strict';
import {createProject,createModel,createField,validateProject} from '../src/lib/studio/model.js';
import {planSchemaMigration,verifySchemaPlan,requireSchemaCompatibility} from '../src/lib/studio/schema-plan.js';

const fresh=()=>createProject();

test('schema comparison is deterministic, with no change for reordered models/fields or UI edits',()=>{
  const before=fresh(),after=structuredClone(before);
  after.pages[0].name='Different UI';after.models.reverse();after.models[0].fields.reverse();
  const plan=planSchemaMigration(before,after);
  assert.equal(plan.changed,false);assert.equal(plan.safe,true);
  assert.equal(plan.changes.length,0);assert.equal(plan.blocked.length,0);
  assert.deepEqual(plan,planSchemaMigration(before,after));
});

test('nullable simple column and new model generate only additive review-only DDL',()=>{
  const before=fresh(),after=structuredClone(before);
  after.models[0].fields.push(createField('notes','text','field_notes'));
  const model=createModel('Asset','assets','model_asset');
  model.fields.push({...createField('customer_id','integer','field_asset_customer'),required:true,
    referenceModelId:after.models[0].id,referenceFieldId:after.models[0].fields.find(f=>f.primary).id});
  after.models.push(model);
  const plan=planSchemaMigration(before,after);
  assert.equal(plan.changed,true);assert.equal(plan.safe,true);
  assert.equal(plan.changes.length,2);
  assert.match(plan.sql,/ALTER TABLE `customers` ADD COLUMN `notes` TEXT NULL;/);
  assert.match(plan.sql,/CREATE TABLE `assets`/);
  assert.match(plan.sql,/FOREIGN KEY \(`customer_id`\) REFERENCES `customers`/);
  assert.equal(verifySchemaPlan(before,after,plan).planId,plan.planId);
  assert.equal(/\b(?:DROP|DELETE|TRUNCATE)\b/i.test(plan.sql),false);
});

test('destructive, non-null, unique, foreign-key and type changes block publication',()=>{
  const baseline=fresh();
  const cases=[
    p=>p.models[0].fields[1].name='renamed',
    p=>p.models[0].fields[1].type='text',
    p=>p.models[0].fields.splice(1,1),
    p=>p.models[0].table='other_table',
    p=>p.models.splice(1,1),
    p=>p.models[0].fields.push({...createField('required_new','string'),required:true}),
    p=>p.models[0].fields.push({...createField('unique_new','string'),unique:true}),
    p=>p.models[1].fields.push({...createField('more_customer','integer'),referenceModelId:p.models[0].id,referenceFieldId:p.models[0].fields[0].id})
  ];
  for(const change of cases){
    const next=structuredClone(baseline);change(next);
    // A structurally invalid project is also a fail-closed outcome.
    try{validateProject(next);}catch(error){assert.match(error.message,/binding|relationship|Invalid|model|field/);continue;}
    const plan=planSchemaMigration(baseline,next);
    assert.equal(plan.safe,false,plan.sql);
    assert.ok(plan.blocked.length);
    assert.throws(()=>verifySchemaPlan(baseline,next,plan));
  }
});

test('stale, forged and cross-project plans are refused',()=>{
  const before=fresh(),next=structuredClone(before);next.models[0].fields.push(createField('notes','text','field_notes'));
  const plan=planSchemaMigration(before,next);
  assert.throws(()=>verifySchemaPlan(before,next,{...plan,planId:'0'.repeat(64)}));
  assert.throws(()=>verifySchemaPlan(before,next,{...plan,nextSchemaHash:'0'.repeat(64)}));
  const other=structuredClone(next);other.id='different';
  assert.throws(()=>planSchemaMigration(before,other),/project IDs/);
  other.id=next.id;other.models[0].fields.push(createField('other','string','field_other'));
  assert.throws(()=>verifySchemaPlan(before,other,plan));
});

test('publishing a different physical schema is rejected even after deprecated override',()=>{
  const before=fresh(),after=structuredClone(before);
  after.models[0].fields.push(createField('notes','text','field_notes'));
  assert.throws(()=>requireSchemaCompatibility(before,after),/Publication is blocked/);
  assert.equal(requireSchemaCompatibility(before,after,{dryRun:true}).changed,true);
  const unchanged=structuredClone(before);unchanged.pages[0].name='Updated UI';
  assert.equal(requireSchemaCompatibility(before,unchanged).changed,false);
});
