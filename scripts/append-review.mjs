import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {appendBatch} from './review-history.mjs';
import {loadPrivateEnv,syncSupabase} from './supabase-sync.mjs';

const input = process.argv[2];
if(!input) throw new Error('Usage: node scripts/append-review.mjs <batch.json>');
const root = fileURLToPath(new URL('../',import.meta.url));
const batch = JSON.parse(await readFile(input,'utf8'));
console.log(JSON.stringify(await appendBatch(root,batch),null,2));
loadPrivateEnv(root);
const database=await syncSupabase({projectRoot:root,required:false});
console.log(database.configured ? `Supabase: ${database.inserted} added, ${database.existing} already stored` : 'Supabase: not connected yet; local archive preserved');
