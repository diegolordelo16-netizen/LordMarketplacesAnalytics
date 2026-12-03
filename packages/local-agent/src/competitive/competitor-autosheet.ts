import { randomUUID } from 'node:crypto';
import type { LocalDatabase } from '../db/database';
import { buildCompetitiveAuditReport, renderCompetitiveAuditReportCsv, type AuditCount, type AuditEvidence, type AuditMarketplace, type AuditScope, type AuditSnapshot } from './competitive-audit-report';

const markets=new Set(['mercado_livre','shopee','tiktok_shop']);
const market=(s:string):s is AuditMarketplace=>markets.has(s);
const mlProduct=new Set(['www.mercadolivre.com.br','produto.mercadolivre.com.br','mercadolivre.com.br']);
function identity(raw:string|null,mp:AuditMarketplace,external:string|null):{id:string;scope:AuditScope}|undefined{
  if (!raw||!external) return;
  try {
    const u=new URL(raw);
    if(u.protocol!=='https:'||u.port||u.username||u.password)return;
    if(mp==='mercado_livre'&&mlProduct.has(u.hostname)){
      const cat=u.pathname.match(/\/(?:p|up)\/(MLBU?\d{5,17})\/?$/i);
      const ad=u.pathname.match(/^\/MLB-(\d{5,17})(?:-[^/]+)?\/?$/i);
      const id=cat?cat[1]!.toUpperCase():ad&&u.hostname==='produto.mercadolivre.com.br'?'MLB'+ad[1]:undefined;
      if(id&&id===external.replace(/^MLB-/i,'MLB').toUpperCase())return {id,scope:cat?'catalog_product':'seller_offer'};
    }
    if(mp==='shopee'&&['shopee.com.br','www.shopee.com.br'].includes(u.hostname)){
      const ad=u.pathname.match(/(?:-i\.([0-9]{1,17})\.([0-9]{1,17})|^\/product\/([0-9]{1,17})\/([0-9]{1,17}))\/?$/);
      if(ad&&(ad[1]??ad[3])+'.'+(ad[2]??ad[4])===external)return {id:external,scope:'seller_offer'};
    }
  } catch { /* malformed legacy link, not usable evidence */ }
}
function minimum(n:number|null,label:string|null):AuditCount|undefined{
  const m=label?.trim().match(/^(?:\+\s*|mais de\s+)(\d[\d.]*)(?:\s*(mil))?\s+(?:vendidos?|vendidas?|comprados?|compradas?)(?:\s+(no mês passado))?$/i);
  if(!m||n===null||!Number.isSafeInteger(n)||n<0||Number(m[1]!.replaceAll('.',''))*(m[2]?1000:1)!==n)return;
  // A calendar month is not the last 30 days. With no durable bounds in this schema, leave the period unspecified.
  if(m[3])return;
  return {count:n,certainty:'lower_bound',window:{period:'undisclosed'}};
}
type OwnRow={marketplace:string; external_id:string|null; url:string|null; title:string; updated_at:string};
type ObservedRow={marketplace:string; external_id:string|null; url:string|null; title:string; source_url:string; observed_at:string;
  observed_order:number; sponsored:number|null; sold_lower_bound:number|null; sold_evidence:string|null; rating:number|null; reviews:number|null; price_cents:number|null};

export function saveCompetitorAutosheet(db:LocalDatabase,i:{jobId:string;accountId:string;ownProductId:string;marketplaces:string[];
  observationWatermark:number;startedAt:string;finishedAt:string;remaining:number;leaseHash:string}):{id:string;status:string}|null{
  const own=db.row<OwnRow>(`SELECT p.marketplace,COALESCE(l.external_id,p.external_id) AS external_id,COALESCE(l.url,p.url) AS url,
    p.title,p.updated_at FROM own_products p LEFT JOIN listings l ON l.id=p.listing_id AND l.account_id=p.account_id AND l.marketplace=p.marketplace
    WHERE p.id=? AND p.account_id=? AND (p.listing_id IS NULL OR l.id IS NOT NULL) AND p.research_only=0`,i.ownProductId,i.accountId);
  if(!own||!market(own.marketplace)||!own.url)return null;
  const ownId=identity(own.url,own.marketplace,own.external_id);
  if(!ownId||ownId.scope!=='seller_offer')return null;
  const requested=i.marketplaces.filter(market);
  if(!requested.length)return null;
  const coverage:{marketplace:AuditMarketplace;status:'partial';observed:number;note:string}[]=[];
  const candidates:AuditSnapshot[]=[];
  for(const mp of requested){
    const rows=db.rows<ObservedRow>(`SELECT o.marketplace,c.external_id,c.url,o.title,o.source_url,o.observed_at,o.observed_order,
      o.sponsored,o.sold_lower_bound,o.sold_evidence,o.rating,o.reviews,o.price_cents
      FROM competitor_public_search_observations o JOIN competitor_candidates c ON c.id=o.candidate_id
      AND c.own_product_id=o.own_product_id AND c.marketplace=o.marketplace
      WHERE o.account_id=? AND o.own_product_id=? AND o.marketplace=? AND o.rowid>? AND o.observed_at>=? AND o.observed_at<=?
      ORDER BY o.observed_at DESC,o.observed_order,o.id LIMIT 60`,i.accountId,i.ownProductId,mp,i.observationWatermark,i.startedAt,i.finishedAt);
    let retained=0;
    const seen=new Set<string>();
    for(const row of rows){
      const key=identity(row.url,mp,row.external_id);
      if(!key||!row.url||seen.has(key.id)||(mp===own.marketplace&&key.id===ownId.id))continue;
      seen.add(key.id);
      retained++;
      const source:AuditEvidence={url:row.source_url,observedAt:row.observed_at,scope:key.scope,access:'public_page'};
      const found=minimum(row.sold_lower_bound,row.sold_evidence);
      candidates.push({marketplace:mp,...key,url:row.url,title:row.title,observedAt:row.observed_at,
        position:{source,value:{order:row.observed_order,sponsorship:row.sponsored===1?'sponsored':row.sponsored===0?'organic':'unknown'}},
        ...(found?{sales:{source,value:found}}:{}),
        ...(row.rating===null?{}:{stars:{source,value:row.rating}}),
        ...(row.reviews===null?{}:{reviews:{source,value:{count:row.reviews,certainty:'exact_displayed',window:{period:'undisclosed'}}}}),
        ...(row.price_cents===null?{}:{displayedPriceCents:{source,value:row.price_cents}})});
      if(retained===20)break;
    }
    coverage.push({marketplace:mp,status:'partial',observed:retained,
      note:'Cartões públicos encontrados durante a janela da tarefa; não é catálogo completo nem recibo exclusivo da coleta. Variantes, lojista e condições da oferta não foram confirmados pelo coletor legado.'});
  }
  if(!candidates.length)return null;
  const report=buildCompetitiveAuditReport({coverage,listings:[{own:{marketplace:own.marketplace,...ownId,url:own.url,title:own.title,
    observedAt:own.updated_at},candidates}]});
  if(!report.listings.length)return null;
  const id=randomUUID();
  db.db.prepare('INSERT INTO competitor_autosheets(id,job_id,cycle_remaining,lease_hash,finished_at,report_status,csv) VALUES (?,?,?,?,?,?,?)')
    .run(id,i.jobId,i.remaining,i.leaseHash,i.finishedAt,report.status,renderCompetitiveAuditReportCsv(report));
  return {id,status:report.status};
}

export function replayCompetitorAutosheet(db:LocalDatabase,jobId:string,userId:string,leaseHash:string){
  return db.row<{id:string;cycle_remaining:number;report_status:string}>(`SELECT r.id,r.cycle_remaining,r.report_status
    FROM competitor_autosheets r JOIN competitor_autonomous_jobs j ON j.id=r.job_id
    JOIN accounts a ON a.id=j.account_id AND a.is_active=1 WHERE r.job_id=? AND r.lease_hash=? AND j.requested_by=?`,jobId,leaseHash,userId);
}
export function readCompetitorAutosheet(db:LocalDatabase,id:string,accountId:string,userId:string){
  return db.row<{id:string;report_status:string;finished_at:string;csv:string}>(`SELECT r.id,r.report_status,r.finished_at,r.csv
    FROM competitor_autosheets r JOIN competitor_autonomous_jobs j ON j.id=r.job_id
    JOIN accounts a ON a.id=j.account_id AND a.is_active=1 WHERE r.id=? AND j.account_id=? AND j.requested_by=?`,id,accountId,userId);
}
