/** Offline, review-only schema plan generation. No database access. */
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {validateProject,migrateProject} from '../src/lib/studio/model.js';
import {planSchemaMigration} from '../src/lib/studio/schema-plan.js';

const args=process.argv.slice(2);
if(args.length!==2 && args.length!==4 || args.length===4&&args[2]!=='--out'){
  console.error('Usage: node scripts/plan-schema-migration.mjs old.project.json new.project.json [--out plan.json]');
  process.exit(2);
}
try {
  const [previous,next]=await Promise.all(args.slice(0,2).map(async path=>
    validateProject(migrateProject(JSON.parse(await readFile(resolve(path),'utf8'))))));
  const plan=planSchemaMigration(previous,next);
  if(args[2]==='--out'){
    await writeFile(resolve(args[3]),JSON.stringify(plan,null,2)+'\n',{flag:'wx'});
    console.log(`Wrote review-only migration plan ${plan.planId}; ${plan.changes.length} additive changes; ${plan.blocked.length} blockers.`);
  } else console.log(JSON.stringify(plan,null,2));
  if(plan.blocked.length)process.exitCode=1;
}catch(error){console.error(`Schema planning failed: ${error.message}`);process.exitCode=1;}
