import { existsSync, mkdtempSync } from 'node:fs';
import { resolve, join, isAbsolute } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const candidates = Object.freeze({
  regression: ['scripts/regression-3109.test.mjs'],
  panel: ['scripts/ui-browser-e2e.mjs'],
  extension: ['scripts/extension-browser-e2e.mjs'],
  director: ['scripts/director-browser-pilot-e2e.mjs'],
  ipc: ['node_modules/vitest/vitest.mjs', 'packages/local-agent/test/local-agent.test.ts', 'scripts/audit-ui-ipc.mjs'],
});
function main(){
  const usage='Uso: node check.mjs [--repo caminho] [--plan] <regression|panel|extension|director|ipc>';
  const args=process.argv.slice(2);
  if(args.length===1&&args[0]==='--help'){console.log(usage);return 0;}
  let root=process.cwd(),mode,plan=false;
  while(args.length){
    const arg=args.shift();
    if(arg==='--repo'){const value=args.shift();if(!value||value.startsWith('--'))throw Error(usage);root=resolve(value);}
    else if(arg==='--plan')plan=true;
    else if(Object.hasOwn(candidates,arg)&&!mode)mode=arg;
    else throw Error(usage);
  }
  if(!mode||!existsSync(join(root,'package.json'))||!existsSync(join(root,'packages/local-agent')))throw Error('Selecione o checkout do Lord Analytics e um modo. '+usage);
  for(const path of candidates[mode]){
    if(!existsSync(join(root,path)))throw Error('Falta '+path+' neste checkout. Confira a branch ou instale as dependências oficiais.');
  }
  const commands=[];
  let env={...process.env};
  if(mode==='regression')commands.push(['--test',...candidates[mode]]);
  else if(mode==='ipc'){
    env={...env,LORD_IPC_EVIDENCE:'1',CI:'true'};
    commands.push([candidates.ipc[0],'run',candidates.ipc[1]],[candidates.ipc[2]]);
  }else{
    commands.push(['scripts/build-local-agent.mjs']);
    if(mode!=='panel')commands.push(['scripts/build-extension.mjs']);
    commands.push(candidates[mode]);
    const pw=process.env.LORD_PLAYWRIGHT_MODULE;
    if(!plan&&(!pw||!isAbsolute(pw)||!existsSync(pw)))throw Error('Defina LORD_PLAYWRIGHT_MODULE para o index.mjs do Playwright isolado, conforme a CI.');
    if(!plan)env.LORD_UI_ARTIFACTS=process.env.LORD_UI_ARTIFACTS||mkdtempSync(join(tmpdir(),'lord-evidence-'));
  }
  const major=Number(process.versions.node.split('.')[0]);
  const minor=Number(process.versions.node.split('.')[1]);
  if(!plan&&(major<22||major===22&&minor<13))throw Error('Use Node 22.13 ou mais recente; a CI fixa a versão do projeto.');
  for(const command of commands){
    console.log('> node '+command.join(' '));
    if(plan)continue;
    const result=spawnSync(process.execPath,command,{cwd:root,env,stdio:'inherit',shell:false});
    if(result.error)throw result.error;
    if(result.status!==0)return result.status??1;
  }
  if(plan)console.log('Plano: sem execução.');
  else if(env.LORD_UI_ARTIFACTS&&mode!=='regression'&&mode!=='ipc')console.log('Artefatos: '+env.LORD_UI_ARTIFACTS);
  return 0;
}
try{process.exitCode=main();}catch(error){console.error(error.message);process.exitCode=1;}
