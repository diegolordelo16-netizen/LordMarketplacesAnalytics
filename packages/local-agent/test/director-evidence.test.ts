import {describe,it,expect} from 'vitest';
import {captureIngestSchema} from '@mi/shared';
import {crossCheckDirectorCapture} from '../src/ai/director-evidence';
const now=Date.parse('2026-12-03T12:00:00Z'),at=new Date(now).toISOString(),jobId='123e4567-e89b-42d3-a456-426614174099',accountId='fixture-shop',listingId='MLB123456789',url='https://vendedores.mercadolivre.com.br/anuncios',filterSignature='start_date=2026-11-01|end_date=2026-11-30';
const target={jobId,accountId,listingId,sku:'SKU-1',claimedAt:new Date(now-1000).toISOString(),windowValid:true};
const sample=()=>captureIngestSchema.parse({marketplace:'mercado_livre',accountId,pageKind:'seller_listings',url,sourceClass:'A_PRIMARY_UI',method:'content_script_dom',collectedAt:at,referenceAt:at,filterSignature,evidence:{filtersAndPeriod:filterSignature},listings:[{listingId,sku:'SKU-1',price:100,stockAvailable:15,orders:10,visits:200}],directorEvidence:{jobId,source:'STRUCTURED_DOM',accountId,url,filterSignature,observedAt:at,rows:[{listingId,sku:'SKU-1',fields:{price:{value:100,unit:'BRL'},stockAvailable:{value:14,unit:'COUNT'},orders:{value:10,unit:'BRL'}}}]}});
describe('Director field-level evidence',()=>{
 it('retains only independently matching fields and explains each rejection',()=>{
  const result=crossCheckDirectorCapture(sample(),target,now);
  expect(result.listing).toEqual({listingId,sku:'SKU-1',price:100});
  expect(result.report.inconclusive).toEqual({stockAvailable:'VALUE_DIVERGENCE',orders:'UNIT_MISMATCH',visits:'NO_INDEPENDENT_CONFIRMATION'});
 });
 it('rejects wrong account, SKU, listing, period and stale capture',()=>{
  const a=sample();a.directorEvidence!.accountId='another';expect(crossCheckDirectorCapture(a,target,now).report.reason).toBe('SCOPE_MISMATCH');
  const b=sample();b.directorEvidence!.rows[0]!.sku='another';expect(crossCheckDirectorCapture(b,target,now).report.reason).toBe('SKU_MISMATCH');
  const c=sample();c.directorEvidence!.rows[0]!.listingId='MLB222222222';expect(crossCheckDirectorCapture(c,target,now).report.reason).toBe('LISTING_MISSING_OR_AMBIGUOUS');
  const d=sample();d.directorEvidence!.filterSignature='other';expect(crossCheckDirectorCapture(d,target,now).report.reason).toBe('PERIOD_MISMATCH');
  const e=sample();e.directorEvidence!.observedAt=new Date(now-20000).toISOString();expect(crossCheckDirectorCapture(e,target,now).report.reason).toBe('CAPTURE_TIME_MISMATCH');
  expect(crossCheckDirectorCapture(sample(),{...target,windowValid:false},now).listing).toBeNull();
 });
 it('cannot use a model or missing evidence to populate values; duplicate rows are inconclusive',()=>{
  const a=sample();delete a.directorEvidence;expect(crossCheckDirectorCapture(a,target,now).listing).toBeNull();
  const b=sample();b.directorEvidence!.rows.push(b.directorEvidence!.rows[0]!);expect(crossCheckDirectorCapture(b,target,now).listing).toBeNull();
  expect(captureIngestSchema.safeParse({...sample(),directorEvidence:{...sample().directorEvidence,source:'QWEN'}}).success).toBe(false);
 });
});

it('official price never overrides conflicting DOM, wrong SKU or stale observations',()=>{
 const data=sample();
 const evidence={connector:'mercado_livre_official_api' as const,accountId,listingId,sku:'SKU-1',observedAt:at,fields:{price:{value:99,unit:'BRL' as const}}};
 const conflict=crossCheckDirectorCapture(data,target,now,{state:'OBSERVED',evidence});
 expect(conflict.listing).toBeNull();expect(conflict.report.inconclusive.price).toBe('OFFICIAL_VALUE_DIVERGENCE');
 const ok=crossCheckDirectorCapture(data,target,now,{state:'OBSERVED',evidence:{...evidence,fields:{price:{value:100,unit:'BRL'}}}});
 expect(ok.report.officialFields).toEqual(['price']);
 expect(crossCheckDirectorCapture(data,target,now,{state:'OBSERVED',evidence:{...evidence,sku:'wrong'}}).report.reason).toBe('OFFICIAL_SCOPE_MISMATCH');
 expect(crossCheckDirectorCapture(data,target,now,{state:'OBSERVED',evidence:{...evidence,observedAt:new Date(now-20000).toISOString()}}).report.reason).toBe('OFFICIAL_CAPTURE_TIME_MISMATCH');
 expect(crossCheckDirectorCapture(data,target,now,{state:'INCONCLUSIVE',reason:'HTTP_401',scopeInvalid:true}).listing).toBeNull();
});

it('does not promote DOM stock when the official warehouse scope is ambiguous',()=>{
 const data=sample();data.listings[0]!.stockAvailable=14;
 const result=crossCheckDirectorCapture(data,target,now,{state:'OBSERVED',evidence:{connector:'mercado_livre_official_api',accountId,listingId,sku:'SKU-1',observedAt:at,fields:{},fieldReasons:{stockAvailable:'STOCK_LOCATION_AMBIGUOUS_OR_UNAVAILABLE'}}});
 expect(result.listing?.stockAvailable).toBeUndefined();expect(result.report.inconclusive.stockAvailable).toBe('STOCK_LOCATION_AMBIGUOUS_OR_UNAVAILABLE');
});
