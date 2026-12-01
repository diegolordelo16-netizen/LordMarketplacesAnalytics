import {z} from 'zod';
import {parseCsvText,parseXlsxBase64,type ImportedRow} from '../importers/tabular';
const day=86400000;
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const t=Date.parse(s+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s;});
const token=z.string().regex(/^[a-f0-9]{64}$/);
const file=z.discriminatedUnion('type',[z.object({type:z.literal('csv'),text:z.string().min(1).max(2097152)}).strict(),z.object({type:z.literal('xlsx'),base64:z.string().min(1).max(2796220)}).strict()]);
export const orderImportInputSchema=z.object({accountId:z.string().min(1).max(200),module:z.enum(['repeatPurchase','cohorts']),expectedRevision:z.string().uuid(),from:date,to:date,file}).strict().refine(i=>i.from<i.to,'intervalo UTC inválido');
export type OrderImportInput=z.infer<typeof orderImportInputSchema>;
type Order={orderToken:string;buyerToken:string;orderedOn:string};
type RowError={record:number|null,code:string};
type Result={status:'READY'|'INVALID',rowCount:number,errorCount:number,errors:RowError[],orders:Order[],distinctBuyers:number|null,firstDate:string|null,lastDate:string|null};
const invalid=(rowCount:number,errors:RowError[],errorCount=errors.length):Result=>({status:'INVALID',rowCount,errorCount,errors,orders:[],distinctBuyers:null,firstDate:null,lastDate:null});
const headers=['orderToken','buyerToken','orderedOn'];
export function validateOrderRows(rows:ImportedRow[],from:string,to:string,maxOrders:number):Result{
 if(rows.length>maxOrders)return invalid(rows.length,[{record:null,code:'ORDER_LIMIT'}]);
 if(rows.length===0||rows.some(row=>Object.keys(row).length!==3||headers.some(k=>!Object.hasOwn(row,k))))return invalid(rows.length,[{record:null,code:'INVALID_HEADERS'}]);
 const seen=new Set<string>(),buyers=new Set<string>(),orders:Order[]=[],errors:RowError[]=[];
 let errorCount=0;
 const add=(record:number,code:string)=>{errorCount++;if(errors.length<100)errors.push({record,code});};
 for(const [idx,row] of rows.entries()){
  const record=idx+1;
  const a=token.safeParse(typeof row.orderToken==='string'?row.orderToken.trim():row.orderToken),b=token.safeParse(typeof row.buyerToken==='string'?row.buyerToken.trim():row.buyerToken),d=date.safeParse(typeof row.orderedOn==='string'?row.orderedOn.trim():row.orderedOn);
  if(!a.success)add(record,'INVALID_ORDER_TOKEN');
  if(!b.success)add(record,'INVALID_BUYER_TOKEN');
  if(!d.success)add(record,'INVALID_DATE');
  else if(d.data<from||d.data>=to)add(record,'OUTSIDE_WINDOW');
  if(a.success){if(seen.has(a.data))add(record,'DUPLICATE_ORDER');seen.add(a.data);}
  if(a.success&&b.success&&d.success){orders.push({orderToken:a.data,buyerToken:b.data,orderedOn:d.data});buyers.add(b.data);}
 }
 if(errorCount)return invalid(rows.length,errors,errorCount);
 const dates=orders.map(o=>o.orderedOn).sort();
 return {status:'READY',rowCount:rows.length,errorCount:0,errors:[],orders,distinctBuyers:buyers.size,firstDate:dates[0]??null,lastDate:dates.at(-1)??null};
}
export function previewOrderImport(i:OrderImportInput,maxOrders:number,maxHistoryDays:number,now=new Date()):Result{
 if(i.to>now.toISOString().slice(0,10)||(Date.parse(i.to)-Date.parse(i.from))/day>maxHistoryDays)return invalid(0,[{record:null,code:'INVALID_WINDOW'}]);
 let rows:ImportedRow[];
 try{rows=i.file.type==='csv'?parseCsvText(i.file.text):parseXlsxBase64(i.file.base64);}catch{return invalid(0,[{record:null,code:'INVALID_FILE'}]);}
 return validateOrderRows(rows,i.from,i.to,maxOrders);
}
