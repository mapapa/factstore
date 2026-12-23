/** FactStore local corpus validation runner (Node.js 24). No Python required.
 * Run from the FactStore project root with: node ./factstore-validation-kit/validate-corpus.mjs "C:\\...\\Harrowgate_Document_Set" [--ingest]
 * Reads files on this machine; no external service is called without --ingest.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join, extname } from 'node:path';
import { createHash } from 'node:crypto';

const args=process.argv.slice(2);
const corpus=args.find(a=>!a.startsWith('--'));
const ingest=args.includes('--ingest');
const validateParse=args.includes('--parse')||ingest;
const allowDuplicates=args.includes('--allow-duplicates');
const expectedIndex=args.indexOf('--expected');
const expected=expectedIndex===-1?25:Number(args[expectedIndex+1]);
const API=process.env.FACTSTORE_API_URL||process.env.HARROWGATE_API_URL||'http://127.0.0.1:8000';
const MAX=15*1024*1024;
const formats=new Set(['.pdf','.docx','.xlsx']);
let parser;
if(validateParse){
 try{parser=await import('../apps/api/src/parsers.ts')}
 catch(e){console.error('Cannot load TypeScript parser. From project root run: node --import tsx validate-corpus.mjs <folder> --parse',e);process.exit(2)}
}
const now=new Date();
if(!corpus||!Number.isSafeInteger(expected)||expected<1){
 console.error('Usage: node ./validate-corpus.mjs "C:\\Users\\ma_pa\\dev\\Harrowgate_Document_Set" [--expected 25] [--parse] [--ingest] [--allow-duplicates]');
 process.exit(2);
}
function message(error){return error instanceof Error?error.message:String(error)}
function sha(buf){return createHash('sha256').update(buf).digest('hex')}
async function walk(directory){
 const items=await readdir(directory,{withFileTypes:true});const files=[];
 for(const item of items){
  // Skip links to avoid traversing outside the requested root.
  if(item.isSymbolicLink())continue;
  const full=join(directory,item.name);
  if(item.isDirectory())files.push(...await walk(full));
  else if(item.isFile())files.push(full);
 }
 return files;
}
let all;
try{all=(await walk(resolve(corpus))).sort((a,b)=>a.localeCompare(b))}
catch(e){console.error('Cannot access local Windows path from this machine:',message(e));process.exit(2)}
const supported=all.filter(f=>formats.has(extname(f).toLowerCase()));
const unsupported=all.filter(f=>!formats.has(extname(f).toLowerCase()));
const report={
 schemaVersion:1,createdAt:now.toISOString(),root:resolve(corpus),mode:ingest?'ingest':validateParse?'parse':'inventory',
 summary:{files:all.length,supported:supported.length,unsupported:unsupported.length,expected,oversized:0,duplicates:0,passed:0,failed:0,uploadSucceeded:0,uploadFailed:0,unexpectedCheckpoint:0,graphIssues:0,parsedSections:0,extractedClaims:0,zeroClaims:0},
 items:[],unsupported:unsupported.map(f=>f.slice(resolve(corpus).length+1)),
 limitations:['This validates file accessibility, type, size and hash uniqueness; not factual correctness or ground-truth contradiction recall.',
  'For ingestion, each document is uploaded into the configured local API. This modifies the knowledge database.',
  'For production approval, human review and independent approval must be tested separately.'],
};
let csrf='',cookie='';
async function call(endpoint,options={}){
 const headers=new Headers(options.headers||{});
 if(options.method && options.method!=='GET')headers.set('X-CSRF-Token',csrf);
 const result=await fetch(API+'/api'+endpoint,{...options,headers,signal:AbortSignal.timeout(120000)});
 const payload=await result.json().catch(()=>({error:'Response not JSON'}));
 return {status:result.status,payload,headers:result.headers};
}
if(ingest){
 try{
  const health=await call('/health');
  if(health.status!==200||health.payload?.knowledge!=='arcadedb'||health.payload?.checkpoints!=='postgresql')throw Error('API is not the expected ArcadeDB/PostgreSQL v1.0 implementation');
  const login=await call('/demo/login?role=contributor',{method:'POST'});
  if(login.status!==200)throw Error('Demo login failed; enable HARROWGATE_DEMO=yes on a local API instance');
  csrf=login.payload.csrf;cookie=(login.headers.get('set-cookie')||'').split(';')[0];
  if(!csrf||!cookie)throw Error('Login returned no session cookie or CSRF token');
 }catch(e){console.error('API preflight failed:',message(e));process.exit(2)}
}
const fingerprints=new Map();
for(let i=0;i<supported.length;i++){
 const full=supported[i],rel=full.slice(resolve(corpus).length+1);
 const ext=extname(full).toLowerCase();
 const row={index:i+1,path:rel,type:ext,bytes:0,sha256:'',status:'pending',stage:'inventory',error:null,warnings:[],documentId:null,domain:null,sections:null,claims:null,facts:null,findings:null,workflowStage:null,graphContains:null,graphAsserts:null};
 report.items.push(row);
 try{
  const buf=await readFile(full);
  row.bytes=buf.byteLength;row.sha256=sha(buf);
  if(row.bytes===0)throw Error('Empty file');
  if(row.bytes>MAX){report.summary.oversized++;throw Error('Over 15MB upload limit')}
  if(fingerprints.has(row.sha256)){
   report.summary.duplicates++;
   if(!allowDuplicates)throw Error(`Duplicate bytes of ${fingerprints.get(row.sha256)}`);
  }else fingerprints.set(row.sha256,rel);
  row.status='pass';row.stage='inventory';
  if(validateParse){
   row.stage='parse';const sections=await parser.parse(full,buf);
   if(!sections.length)throw Error('Parser produced zero sections, e.g. scanned PDF without OCR');
   const claimList=sections.flatMap(section=>parser.extractClaims(section.text));
   row.sections=sections.length;row.claims=claimList.length;row.domain=parser.route(full.split(/[\\/]/).at(-1));
   report.summary.parsedSections+=sections.length;report.summary.extractedClaims+=claimList.length;
   if(!claimList.length){row.warnings.push('No deterministic pattern-based claims found: not necessarily invalid, requires manual extraction coverage review');report.summary.zeroClaims++}
   row.stage='parsed';
  }
  if(ingest){
   row.stage='upload';
   const body=new FormData();
   body.append('department','operations');body.append('classification','internal');
   const type=ext==='.pdf'?'application/pdf':ext==='.docx'?'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
   body.append('file',new Blob([buf],{type}),full.split(/[\\/]/).at(-1));
   const result=await call('/documents',{method:'POST',headers:{cookie},body});
   if(result.status!==201)throw Error(`Upload HTTP ${result.status}: ${JSON.stringify(result.payload).slice(0,350)}`);
   row.documentId=result.payload.document?.id;
   row.domain=result.payload.document?.domain;
   if(row.sections!==result.payload.sections)throw Error('Uploader section count differs from independent parser count');
   row.sections=result.payload.sections;
   row.workflowStage=result.payload.workflow?.stage;
   if(!row.documentId||row.workflowStage!=='review_pending'){
    report.summary.unexpectedCheckpoint++;
    throw Error('Upload did not return document ID with review_pending checkpoint');
   }
   const detail=await call('/documents/'+encodeURIComponent(row.documentId),{headers:{cookie}});
   if(detail.status!==200)throw Error(`Cannot retrieve uploaded document HTTP ${detail.status}`);
   row.facts=detail.payload.facts?.length??null;
   if(detail.payload.chunks?.length!==row.sections)throw Error('Retrieved section count differs from upload result');
   const workflow=await call('/workflows/'+encodeURIComponent(row.documentId),{headers:{cookie}});
   if(workflow.status!==200||!workflow.payload.graphNext?.includes('humanReview')){
    report.summary.unexpectedCheckpoint++;
    throw Error(`Checkpoint not waiting for humanReview (${workflow.status})`);
   }
   row.stage='checkpoint verified';
   report.summary.uploadSucceeded++;
  }
 }catch(e){row.status='fail';row.error=message(e);report.summary.failed++;
  if(ingest&&row.stage!=='inventory'&&row.stage!=='parsed'&&row.stage!=='parse'){report.summary.uploadFailed++}
 }
 console.log(`[${i+1}/${supported.length}] ${row.status.toUpperCase()} ${rel}${row.error?' : '+row.error:''}`);
}
if(ingest&&report.summary.uploadSucceeded){
 try{
  const findingsResult=await call('/findings',{headers:{cookie}});
  if(findingsResult.status===200&&Array.isArray(findingsResult.payload)){
   for(const row of report.items)if(row.documentId)row.findings=findingsResult.payload.filter(f=>f.documentB===row.documentId).length;
  }else report.limitations.push('Could not retrieve discrepancy findings for per-document counts');
  const graph=await call('/graph',{headers:{cookie}});
  const native=graph.payload;
  if(graph.status!==200||!Array.isArray(native.nodes)||!Array.isArray(native.edges))throw Error('Graph endpoint unavailable or wrong response schema');
  const nodes=new Set(native.nodes.map(n=>n.id));
  for(const row of report.items){
   if(!row.documentId||row.status!=='pass')continue;
   row.graphContains=native.edges.filter(e=>e.fromId===row.documentId&&e.type==='CONTAINS').length;
   row.graphAsserts=native.edges.filter(e=>e.type==='ASSERTS'&&nodes.has(e.fromId)&&nodes.has(e.toId)&&native.edges.some(x=>x.fromId===row.documentId&&x.toId===e.fromId&&x.type==='CONTAINS')).length;
   if(row.graphContains!==row.sections || (row.facts !== null && row.graphAsserts!==row.facts)){
    report.summary.graphIssues++;
    row.status='fail';row.error=`Graph mismatch: contains=${row.graphContains} sections=${row.sections}, asserts=${row.graphAsserts} facts=${row.facts}`;
    report.summary.failed++;
   }
  }
 }catch(e){report.summary.graphIssues++;report.limitations.push(`Graph verification failed: ${message(e)}`)}
}
report.summary.passed=report.items.filter(r=>r.status==='pass').length;
const base=resolve('factstore-validation-report');const json=base+'.json';
await writeFile(json,JSON.stringify(report,null,2));
const csvFields=['index','path','type','bytes','sha256','status','stage','error','warnings','documentId','domain','sections','claims','facts','findings','workflowStage','graphContains','graphAsserts'];
const quote=v=>'"'+String(v??'').replaceAll('"','""')+'"';
const csv=[csvFields.join(','),...report.items.map(item=>csvFields.map(k=>quote(item[k])).join(','))].join('\r\n');
await writeFile(base+'.csv',csv,'utf8');
console.log('\nSUMMARY:',JSON.stringify(report.summary,null,2));
console.log('Wrote:',json,'and',base+'.csv');
if(supported.length!==expected)console.error(`EXPECTED ${expected} supported documents, found ${supported.length}`);
if(supported.length!==expected||report.summary.failed>0||report.summary.graphIssues>0||report.summary.unexpectedCheckpoint>0)process.exitCode=1;
