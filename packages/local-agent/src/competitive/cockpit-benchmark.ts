import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { LocalDatabase } from '../db/database';

export function mlBenchmarkUrl(raw:string){
  try{
    const u=new URL(raw);
    if(u.protocol!=='https:'||u.username||u.password||u.port)return;
    if(u.hostname==='produto.mercadolivre.com.br'&&!/^\/MLB-\d{5,17}-[^/]+_JM\/?$/i.test(u.pathname))return;
    if(u.hostname==='www.mercadolivre.com.br'&&!/\/(p\/MLB|up\/MLBU)\d{5,17}\/?$/i.test(u.pathname))return;
    if(!['produto.mercadolivre.com.br','www.mercadolivre.com.br'].includes(u.hostname))return;
    const attr=u.searchParams.get('attributes');u.search='';u.hash='';
    if(attr&&attr.length<300&&/^(?:[A-Z_]+:[A-Za-z\d+/=]+)(?:,[A-Z_]+:[A-Za-z\d+/=]+)*$/.test(attr))u.searchParams.set('attributes',attr);
    return u.href;
  }catch{return;}
}
// Mercado Livre can show different slugs and variant URLs for the same listing.
function listingKey(raw:string){
  const u=new URL(raw);
  const match=u.hostname==='produto.mercadolivre.com.br'
    ? u.pathname.match(/^\/MLB-(\d{5,17})-/i)
    : u.pathname.match(/\/(p\/MLB|up\/MLBU)(\d{5,17})\/?$/i);
  if(!match?.[1])throw Error('Vínculo do anúncio não confirmado.');
  return u.hostname==='produto.mercadolivre.com.br'?'ad:'+match[1]:match[1].toLowerCase()+':'+match[2];
}
export function normalizeBenchmarkGtin(raw:string){
  const s=raw.replace(/[\s-]+/g,'');
  if(!/^(?:\d{8}|\d{12,14})$/.test(s)||/^0+$/.test(s))return;
  const sum=[...s].reverse().reduce((n,x,i)=>n+Number(x)*(i%2?3:1),0);
  return sum%10===0?s:undefined;
}
const gtin=z.string().max(32).transform((raw,ctx)=>{
  const value=normalizeBenchmarkGtin(raw);
  if(value)return value;
  ctx.addIssue({code:'custom',message:'EAN/GTIN inválido. Confira os dígitos na embalagem ou no cadastro.'});
  return z.NEVER;
});
const brandKey=(x:string)=>x.normalize('NFD').replace(/\p{M}+/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const url=z.string().max(2048).transform(mlBenchmarkUrl).pipe(z.string());
const price=z.number().int().min(1).max(100000000).nullable();
const variantText=z.string().trim().min(1).max(120).nullable();
const offer=z.object({
  variant:z.object({model:variantText,color:variantText,size:variantText,finish:variantText,graphic:variantText.optional(),packageType:variantText.optional(),
    gtin:z.string().regex(/^(?:\d{8}|\d{12,14})$/).nullable()}).strict(),
  regularCents:price,pixCents:price,promotion:z.boolean(),variantSelectionUnclear:z.boolean(),
  stars:z.number().min(0).max(5).nullable(),reviews:z.number().int().min(0).max(100000000).nullable()
}).strict();
const detail=z.object({
  url, title:z.string().max(500), brand:z.string().trim().min(1).max(100).nullable(),
  description:z.string().max(4500).nullable(),
  words:z.number().int().nonnegative().max(100000).nullable(),
  photos:z.number().int().min(1).max(100).nullable(), clip:z.literal('observed').nullable(),
  fields:z.array(z.string().max(50)).max(12), photoHints:z.array(z.string().max(50)).max(8),
  seller:z.string().max(180).nullable(),
  soldBadge:z.string().max(100).nullable(), offer:offer.optional()
}).strict();
const result=z.object({
  observed:z.number().int().min(0).max(20),
  gtinSearch:z.object({code:gtin,status:z.enum(['read','unavailable','conflict']),observed:z.number().int().min(0).max(20)}).strict().optional(),
  titleUnavailable:z.boolean().optional(),
  brandMismatch:z.number().int().min(0).max(10), brandUnverified:z.number().int().min(0).max(10),
  candidates:z.array(z.object({
    url,title:z.string().min(2).max(500),position:z.number().int().min(1).max(20),
    origin:z.enum(['gtin','title']).optional(), soldLabel:z.string().max(100).nullable(), sponsored:z.boolean().nullable(),
    detail:detail.nullable()
  }).strict()).max(10),
  own:detail.nullable()
}).strict();
const scope=z.discriminatedUnion('action',[
  z.object({action:z.literal('request'),product:z.string().trim().min(2).max(100).regex(/[\p{L}\p{N}]/u),brand:z.string().trim().min(2).max(80).regex(/[\p{L}\p{N}]/u),ownUrl:url.optional(),gtin:gtin.optional()}).strict(),
  z.object({action:z.literal('latest')}).strict(),
  z.object({action:z.literal('claim')}).strict(),
  z.object({action:z.literal('finish'),id:z.string().uuid(),lease:z.string().uuid(),result:result.optional(),error:z.string().max(300).optional()}).strict()
]);
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
type Job={id:string;product:string;brand:string;own_url:string|null;requested_gtin:string|null;status:string;created_at:string;result_json:string|null;lease_hash:string|null;lease_until:string|null;error:string|null};
export function runCockpitBenchmark(db:LocalDatabase,userId:string,input:unknown,now=new Date().toISOString()){
  const i=scope.parse(input);
  if(i.action==='request'){
    const existing=db.row<Job>("SELECT id FROM cockpit_benchmark_jobs WHERE requested_by=? AND (status='queued' OR (status='running' AND lease_until>?)) LIMIT 1",userId,now);
    if(existing)throw Error('Já existe uma busca do Cockpit em andamento.');
    const id=randomUUID();
    db.db.prepare('INSERT INTO cockpit_benchmark_jobs(id,requested_by,product,brand,own_url,requested_gtin,status,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(id,userId,i.product,i.brand,i.ownUrl??null,i.gtin??null,'queued',now);
    return {id,status:'queued'};
  }
  if(i.action==='latest'){
    const j=db.row<Job>('SELECT * FROM cockpit_benchmark_jobs WHERE requested_by=? ORDER BY rowid DESC LIMIT 1',userId);
    return j?{id:j.id,product:j.product,brand:j.brand,ownUrl:j.own_url,...(j.requested_gtin?{gtin:j.requested_gtin}:{}),status:j.status,createdAt:j.created_at,
      result:j.result_json?JSON.parse(j.result_json):null,error:j.error}:null;
  }
  if(i.action==='claim'){
    // Do not automatically rerun collections after an abandoned worker.
    db.db.prepare("UPDATE cockpit_benchmark_jobs SET status='failed',error='A extensão interrompeu a busca. Tente novamente.' WHERE requested_by=? AND status='running' AND lease_until<=?").run(userId,now);
    const j=db.row<Job>("SELECT * FROM cockpit_benchmark_jobs WHERE requested_by=? AND status='queued' ORDER BY rowid LIMIT 1",userId);
    if(!j)return {claimed:false};
    const addBrand=!(' '+brandKey(j.product)+' ').includes(' '+brandKey(j.brand)+' ');
    const lease=randomUUID(),term=(j.product+(addBrand?' '+j.brand:'')).normalize('NFC').replace(/[^\p{L}\p{N} ]+/gu,' ').trim().replace(/\s+/g,'-');
    if(!term)throw Error('Informe palavras para a pesquisa.');
    db.db.prepare("UPDATE cockpit_benchmark_jobs SET status='running',lease_hash=?,lease_until=? WHERE id=?")
      .run(hash(lease),new Date(Date.parse(now)+180000).toISOString(),j.id);
    return {claimed:true,id:j.id,lease,product:j.product,brand:j.brand,ownUrl:j.own_url,
      searchUrl:'https://lista.mercadolivre.com.br/'+encodeURIComponent(term.toLowerCase()),
      ...(j.requested_gtin?{gtin:j.requested_gtin}:{})};
  }
  const j=db.row<Job>("SELECT * FROM cockpit_benchmark_jobs WHERE id=? AND requested_by=? AND status='running'",i.id,userId);
  if(!j||!j.lease_until||j.lease_until<now||j.lease_hash!==hash(i.lease))throw Error('Reserva de pesquisa inválida.');
  if(Boolean(i.result)===Boolean(i.error))throw Error('Informe um resultado ou um erro.');
  if(i.result){
    const {candidates,own,brandMismatch,brandUnverified,observed,gtinSearch}=i.result;
    const code=(v:string|null|undefined)=>v?normalizeBenchmarkGtin(v)?.padStart(14,'0'):undefined;
    if(candidates.length+brandMismatch+brandUnverified>Math.min(10,observed+(gtinSearch?.observed??0))||
      candidates.some(c=>!c.detail?.brand||brandKey(c.detail.brand)!==brandKey(j.brand)))throw Error('A marca solicitada precisa estar confirmada na ficha.');

    const ownGtin=code(own?.offer?.variant.gtin);
    const expected=code(j.requested_gtin)??(own?.brand&&brandKey(own.brand)===brandKey(j.brand)&&own.offer?.variantSelectionUnclear===false?ownGtin:undefined);
    if(gtinSearch&&(!expected||code(gtinSearch.code)!==expected||
      (gtinSearch.status==='conflict')!==Boolean(ownGtin&&expected!==ownGtin)||
      (gtinSearch.status!=='read'&&gtinSearch.observed!==0)))throw Error('Origem do EAN não confirmada.');
    if(candidates.some(c=>c.origin==='gtin'&&(!gtinSearch||gtinSearch.status!=='read'||!gtinSearch.observed||
      code(c.detail?.offer?.variant.gtin)!==expected||c.detail?.offer?.variantSelectionUnclear!==false)))throw Error('EAN da ficha não confirmado.');
    if(j.requested_gtin&&!gtinSearch)throw Error('A extensão não informou a busca pelo EAN. Atualize a extensão.');
    const keys=candidates.map(c=>listingKey(c.url)), ownKey=j.own_url?listingKey(j.own_url):null;
    if((own&&own.url!==j.own_url)||candidates.some(c=>c.detail&&c.detail.url!==c.url)||
      new Set(keys).size!==candidates.length||(ownKey&&keys.includes(ownKey))||
      new Set(candidates.map(c=>(c.origin??'title')+':'+c.position)).size!==candidates.length)throw Error('Vínculo do anúncio não confirmado.');
  }
  const state=i.result?'completed':'failed';
  db.db.prepare('UPDATE cockpit_benchmark_jobs SET status=?,result_json=?,error=?,lease_hash=NULL,lease_until=NULL WHERE id=?')
    .run(state,i.result?JSON.stringify(i.result):null,i.error??null,j.id);
  return {status:state};
}
