import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect,it,vi} from 'vitest';
import {LocalDatabase} from '../src/db/database';
import {LocalService} from '../src/service';
import {TaskScheduler} from '../src/scheduler/task-scheduler';
import {SecretStore} from '../src/security/secrets';
import {CaptureService} from '../src/capture/capture-service';
import {GeminiClient} from '../src/ai/gemini-client';
import {KnowledgeBase} from '../src/ai/knowledge-base';
import {AutoUpgradeEngine} from '../src/ai/auto-upgrade';

it('quotes only the connected shop through the authenticated local connector, without changing the listing',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'lord-profit-quote-')),db=new LocalDatabase({file:join(dir,'test.db')});
  try{
    db.migrate();
    const secrets=new SecretStore(db,join(dir,'secrets')),gemini=new GeminiClient(db,secrets);
    const service=new LocalService({db,secrets,tasks:new TaskScheduler(db),gemini,capture:new CaptureService(db),knowledge:new KnowledgeBase(db),autoUpgrade:new AutoUpgradeEngine(db,gemini,dir),version:'test'});
    let token:string|undefined;
    const call=(method:string,payload:unknown={})=>service.handle({id:'profit-test',protocolVersion:1,method,payload,token});
    const auth={email:'admin@local.test',password:'senha-forte-123'};
    expect((await call('auth.bootstrap',{...auth,displayName:'Admin'})).ok).toBe(true);
    token=((await call('auth.login',auth)).result as {token:string}).token;
    const time=new Date().toISOString();
    for(const id of ['a','b'])db.db.prepare('INSERT INTO accounts(id,marketplace,external_ref,display_name,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(id,'mercado_livre',id,id,time,time);
    const seller={id:123,site_id:'MLB'};
    const mock=vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(seller))
      .mockResolvedValueOnce(Response.json(seller))
      .mockResolvedValueOnce(Response.json({id:'MLB123456',seller_id:123,site_id:'MLB',currency_id:'BRL',status:'active',buying_mode:'buy_it_now',category_id:'MLB1234',listing_type_id:'gold_special',shipping:{mode:'me2',logistic_type:'drop_off'}}))
      .mockResolvedValueOnce(Response.json([{currency_id:'BRL',listing_type_id:'gold_special',sale_fee_amount:12.4,sale_fee_details:{fixed_fee:0}}]));
    vi.stubGlobal('fetch',mock);
    const connectorId='mercado_livre_official_api';
    expect((await call('connector.configure',{connectorId,provider:'MARKETPLACE_SERVICE',publicConfig:{accountId:'a',sellerId:'123'},secrets:{accessToken:'local-fixture-token'}})).ok).toBe(true);
    expect((await call('connector.test',{connectorId})).result).toMatchObject({ok:true});
    expect((await call('connector.setEnabled',{connectorId,enabled:true})).ok).toBe(true);
    const input={connectorId,accountId:'a',confirmedExternal:true,feeQuote:{itemId:'MLB123456',priceCents:7234}};
    expect((await call('connector.sync',{...input,accountId:'b'})).ok).toBe(false);
    expect((await call('connector.sync',{...input,confirmedExternal:false})).ok).toBe(false);
    expect(mock).toHaveBeenCalledTimes(1);
    const r=await call('connector.sync',input);
    expect(r.result).toMatchObject({ok:true,accountId:'a',quote:{saleFeeCents:1240,priceCents:7234,freightIncluded:false},runId:null});
    expect(JSON.stringify(r)).not.toContain('local-fixture-token');
    expect(mock.mock.calls.every(([,i])=>!i?.method||i.method==='GET')).toBe(true);
    expect(db.row('SELECT COUNT(*) n FROM listings')).toMatchObject({n:0});
  }finally{vi.unstubAllGlobals();db.close();rmSync(dir,{recursive:true,force:true});}
});
