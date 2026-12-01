import {describe,it,expect} from 'vitest';
import {validateOrderRows,previewOrderImport,orderImportInputSchema} from '../src/growth/order-import';
const a='a'.repeat(64),b='b'.repeat(64),c='c'.repeat(64);
const args={accountId:'a',module:'repeatPurchase',expectedRevision:'00000000-0000-4000-8000-000000000001',from:'2025-01-01',to:'2025-02-01'};
const parse=(text:string)=>orderImportInputSchema.parse({...args,file:{type:'csv',text}});
describe('Growth order import',()=>{
 it('parses CSV text and preserves opaque tokens',()=>{
 const r=previewOrderImport(parse('orderToken;buyerToken;orderedOn\n'+a+';'+b+';2025-01-02\n'+c+';'+b+';2025-01-03'),100,90);
 expect(r).toMatchObject({status:'READY',rowCount:2,distinctBuyers:1,firstDate:'2025-01-02',lastDate:'2025-01-03',orders:[{orderToken:a,buyerToken:b,orderedOn:'2025-01-02'},{orderToken:c,buyerToken:b,orderedOn:'2025-01-03'}]});
 });
 it('rejects whole file, gives safe errors and detects duplicates',()=>{
 const r=previewOrderImport(parse('orderToken,buyerToken,orderedOn\n'+a+','+b+',2025-01-02\n'+a+',secret@example.test,2025-02-01'),100,90);
 expect(r).toMatchObject({status:'INVALID',orders:[],errorCount:3,errors:[{record:2,code:'INVALID_BUYER_TOKEN'},{record:2,code:'OUTSIDE_WINDOW'},{record:2,code:'DUPLICATE_ORDER'}]});
 expect(JSON.stringify(r)).not.toContain('secret@example.test');
 expect(previewOrderImport(parse('orderToken,buyerToken,orderedOn,email\n'+a+','+b+',2025-01-02,x'),100,90).errors[0]?.code).toBe('INVALID_HEADERS');
 });
 it('rejects numeric XLSX cells, excess rows, invalid archives and history',()=>{
 expect(validateOrderRows([{orderToken:123,buyerToken:b,orderedOn:456}],args.from,args.to,10).errorCount).toBe(2);
 const i=parse('orderToken,buyerToken,orderedOn\n'+a+','+b+',2025-01-02');
 expect(previewOrderImport(i,0,90).errors[0]?.code).toBe('ORDER_LIMIT');
 expect(previewOrderImport(i,100,5).errors[0]?.code).toBe('INVALID_WINDOW');
 expect(previewOrderImport(orderImportInputSchema.parse({...args,file:{type:'xlsx',base64:'invalid'}}),100,90).errors[0]?.code).toBe('INVALID_FILE');
 });
});
