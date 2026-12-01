import {z} from 'zod';
import type {LocalDatabase} from '../db/database';
import {selectWindows,type Observation} from './ads-intelligence';
import {reconciledPriceProfit} from './pricing-analytics';
export const portfolioPolicySchema=z.object({
 enabled:z.boolean(),days:z.number().int().min(7).max(90),groupBy:z.enum(['product','sku','listing']),
 minOrders:z.number().int().min(1).max(1000000000),minGrowthPct:z.number().finite().min(-100).max(1000),
 minMarginPct:z.number().finite().min(0).max(100),maxGroups:z.number().int().min(1).max(5000),
}).strict();
export type PortfolioPolicy=z.infer<typeof portfolioPolicySchema>;
export const defaultPortfolio=():PortfolioPolicy=>({enabled:false,days:30,groupBy:'product',minOrders:10,minGrowthPct:10,minMarginPct:15,maxGroups:500});
export const portfolioKey=(accountId:string)=>'lord_control:portfolio_matrix:'+JSON.stringify(accountId);
export function readPortfolio(db:LocalDatabase,accountId:string){
 const r=db.row<{value_json:string}>('SELECT value_json FROM settings WHERE key=?',portfolioKey(accountId));
 return r?z.object({revision:z.string().uuid(),policy:portfolioPolicySchema}).strict().parse(JSON.parse(r.value_json)):{revision:null,policy:defaultPortfolio()};
}
type Data=Record<string,unknown>;
type Listing={id:string;title:string|null;external_id:string;sku_id:string|null;sku_code:string|null;product_id:string|null;product_name:string|null;status:string};
type Finance=ReturnType<typeof reconciledPriceProfit>;
type Entry={listing:Listing;current?:Observation;previous?:Observation;profit:Finance};
const count=(v:unknown):number|null=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:null;
const cents=(v:unknown):number|null=>typeof v==='number'&&Number.isFinite(v)&&v>=0?count(Math.round(v*100)):null;
const sum=(values:(number|null)[])=>{if(values.some(v=>v===null))return null;const n=values.reduce<number>((s,v)=>s+(v??0),0);return Number.isSafeInteger(n)?n:null;};
export function classifyPortfolio(entries:Entry[],p:PortfolioPolicy){
 const currentOrders=sum(entries.map(e=>count(e.current?.metrics.orders))),previousOrders=sum(entries.map(e=>count(e.previous?.metrics.orders)));
 const currentGmvCents=sum(entries.map(e=>cents(e.current?.metrics.gmv))),previousGmvCents=sum(entries.map(e=>cents(e.previous?.metrics.gmv)));
 const currentNetCents=sum(entries.map(e=>cents(e.current?.metrics.netRevenue))),profitCents=sum(entries.map(e=>e.profit?.profitCents??null));
 const signatures=new Set(entries.flatMap(e=>[e.current?.signature,e.previous?.signature]));
 const comparable=entries.length>0&&entries.every(e=>e.current&&e.previous)&&signatures.size===1;
 const growthPct=comparable&&currentOrders!==null&&previousOrders!==null&&previousOrders>0?(currentOrders-previousOrders)/previousOrders*100:null;
 const marginPct=comparable&&currentNetCents!==null&&currentNetCents>0&&profitCents!==null?profitCents/currentNetCents*100:null;
 const reasons=[!comparable?'MISSING_OR_INCOMPATIBLE_WINDOWS':null,currentOrders===null||previousOrders===null||currentOrders<p.minOrders||previousOrders<p.minOrders?'ORDER_SAMPLE_TOO_SMALL':null,profitCents===null||marginPct===null?'PROFIT_NOT_RECONCILED':null].filter(Boolean);
 const classification=reasons.length||growthPct===null||marginPct===null?'INSUFFICIENT_EVIDENCE':marginPct<0?'LOSS_REVIEW':growthPct>=p.minGrowthPct?(marginPct>=p.minMarginPct?'GROWTH_AND_MARGIN':'GROWTH_LOW_MARGIN'):(marginPct>=p.minMarginPct?'MARGIN_LOW_GROWTH':'LOW_GROWTH_LOW_MARGIN');
 return {classification,reasons,currentOrders,previousOrders,currentGmvCents,previousGmvCents,currentNetCents,profitCents,growthPct,marginPct,comparable,listingCount:entries.length,observedListings:entries.filter(e=>e.current&&e.previous).length,reconciledListings:entries.filter(e=>e.profit!==null).length,evidence:entries.map(e=>({listingId:e.listing.id,status:e.listing.status,currentId:e.current?.id??null,previousId:e.previous?.id??null,financeId:e.profit?.recordId??null,financeSource:e.profit?.sourceClass??null})),causalProof:false};
}
export function portfolioMatrix(db:LocalDatabase,accountId:string,p:PortfolioPolicy,w:{previousStart:string;currentStart:string;end:string},now=new Date()){
 const empty={rows:[],totalGroups:0,availableGroups:0,truncated:false,remoteWritesEnabled:false,coverageVerified:false};
 if(!p.enabled)return empty;
 const dayBefore=(d:string)=>new Date(Date.parse(d+'T00:00:00Z')-1).toISOString().slice(0,10);
 const a={from:w.currentStart,to:dayBefore(w.end)},b={from:w.previousStart,to:dayBefore(w.currentStart)};
 const start=a.from+'T00:00:00.000Z',end=a.to+'T23:59:59.999Z';
 const listingRows=db.rows<Listing>(`SELECT l.id,l.title,l.external_id,l.status,s.id sku_id,s.sku_code,cp.id product_id,cp.name product_name
 FROM listings l LEFT JOIN skus s ON s.id=l.sku_id AND s.account_id=l.account_id
 LEFT JOIN catalog_products cp ON cp.id=s.catalog_product_id AND cp.account_id=l.account_id
 WHERE l.account_id=? ORDER BY l.id LIMIT 10001`,accountId);
 if(listingRows.length>10000)throw Error('mais de 10000 anúncios no catálogo; relatório não truncado silenciosamente');
 const raw=db.rows<Data>(`SELECT s.*,l.title,l.external_id FROM listing_snapshots s JOIN listings l ON l.id=s.listing_id AND l.account_id=s.account_id
 WHERE s.account_id=? AND s.source_class='A_PRIMARY_UI' AND s.captured_at>? AND s.captured_at<=? ORDER BY s.captured_at DESC,s.id DESC LIMIT 50001`,accountId,b.to+'T23:59:59.999Z',now.toISOString());
 if(raw.length>50000)throw Error('mais de 50000 capturas; reduza a janela');
 const {current,previous}=selectWindows(raw,a,b,'listing');
 const finance=new Map<string,Data[]>();
 const costs=db.rows<Data>('SELECT * FROM realized_profit_snapshots WHERE account_id=? AND period_start<=? AND period_end>=? AND listing_id IS NOT NULL LIMIT 50001',accountId,end,start);
 if(costs.length>50000)throw Error('mais de 50000 registros financeiros; reduza a janela');
 for(const row of costs){const key=String(row.listing_id),group=finance.get(key)??[];group.push(row);finance.set(key,group);}
 const groups=new Map<string,{label:string;kind:string;entries:Entry[]}>();
 for(const l of listingRows){
  const kind=p.groupBy==='product'&&l.product_id?'product':p.groupBy!=='listing'&&l.sku_id?'sku':'listing';
  const key=kind+':'+(kind==='product'?l.product_id:kind==='sku'?l.sku_id:l.id);
  const label=(kind==='product'?l.product_name:kind==='sku'?l.sku_code:l.title)??l.external_id;
  const c=current.get(l.id),prev=previous.get(l.id),profit=c?reconciledPriceProfit(finance.get(l.id)??[],c.metrics,{accountId,listingId:l.id,start,end}):null;
  const g=groups.get(key)??{label,kind,entries:[]};g.entries.push({listing:l,current:c,previous:prev,profit});groups.set(key,g);
 }
 const rows=[...groups.entries()].map(([id,g])=>({id,label:g.label,kind:g.kind,...classifyPortfolio(g.entries,p)})).sort((a,b)=>(b.currentGmvCents??-1)-(a.currentGmvCents??-1)||a.id.localeCompare(b.id));
 return {rows:rows.slice(0,p.maxGroups),totalGroups:rows.length,availableGroups:Math.min(rows.length,p.maxGroups),truncated:rows.length>p.maxGroups,remoteWritesEnabled:false,coverageVerified:false};
}
