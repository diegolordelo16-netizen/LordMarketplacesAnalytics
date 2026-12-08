/** Lord Voz de Bordo: síntese de voz local e sob demanda; não usa o microfone. */
export function chooseBrazilianVoice(voices){
  const local=voices.filter(v=>v?.localService===true&&/^pt-br$/i.test(v.lang?.replace('_','-')??''));
  return local.find(v=>v.default)||local[0]||null;
}

const greeting='Bem-vindo, estou ligando os últimos conectores. Estou pronto para vasculhar e desenterrar oportunidades!';
const voiceProfileKey='lord-board-voice-profile';
const voiceProfiles=Object.freeze({
  standard:Object.freeze({rate:.91,pitch:.85,volume:.85}),
  onboard:Object.freeze({rate:.86,pitch:.73,volume:.85}),
});
function readVoiceProfile(){
  try{return globalThis.localStorage.getItem(voiceProfileKey)==='onboard'?'onboard':'standard';}
  catch{return 'standard';}
}
let voiceProfile=readVoiceProfile();

function configureSpeech(utterance,voice){
  Object.assign(utterance,voiceProfiles[voiceProfile],{voice,lang:'pt-BR'});
}

export function buildBoardBrief({extension,tasks,health,loading}={}){
  const lines=['Central de bordo do Lord Analytics. À disposição.'];
  if(loading){lines.push('Ainda estou consultando os sistemas. Volte em instantes para um briefing completo.');return lines.join(' ');}
  if(health==='Sem alertas locais')lines.push('O diagnóstico local não registrou alertas.');
  else if(health==='Atenção')lines.push('Há avisos de sistema que merecem atenção.');
  else if(health==='Crítico')lines.push('Atenção. O diagnóstico local indica um estado crítico.');
  else lines.push('Ainda não tenho o diagnóstico dos sistemas.');
  if(extension==='Conectada')lines.push('A extensão está conectada.');
  else if(extension==='Sem sinal')lines.push('A extensão está sem sinal. Confira a aba de coletas.');
  else lines.push('O estado da extensão ainda não está disponível.');
  if(/^\d{1,3}(?:\.\d{3})*$/.test(tasks??'')){
    const count=Number(tasks.replaceAll('.',''));
    lines.push(count===0?'Não há tarefas em execução.':count===1?'Há uma tarefa em execução.':`Há ${count} tarefas em execução.`);
  }
  return lines.join(' ');
}

function currentReport(root){
  const pulse=root.querySelector('.lord-pulse-grid');
  if(!pulse||pulse.getAttribute('aria-busy')==='true')return buildBoardBrief({loading:true});
  const values=new Map(Array.from(pulse.querySelectorAll('.lord-pulse-item')).map(el=>[
    el.querySelector('.l')?.textContent.trim(),el.querySelector('.v')?.textContent.trim()
  ]));
  return buildBoardBrief({health:values.get('Saúde do sistema'),extension:values.get('Extensão'),tasks:values.get('Tarefas em execução')});
}

function connectVoice(root){
  const synth=globalThis.speechSynthesis;
  let active=null, controls=null, timer=0;
  const resetButtons=()=>{
    if(!controls)return;
    controls.button.textContent='Ouvir briefing';
    controls.preview.textContent='Ouvir saudação';
    controls.button.removeAttribute('data-speaking');
    controls.preview.removeAttribute('data-speaking');
  };
  const stop=()=>{
    const prior=active;
    active=null;
    clearTimeout(timer);
    if(prior&&synth){synth.cancel();}
    resetButtons();
  };
  const mount=()=>{
    if(controls&&!controls.panel.isConnected){stop();controls=null;}
    if(controls)return;
    const actions=root.querySelector('.exec-hero-actions')||root.querySelector('.exec-hero-content');
    if(!actions)return;
    const panel=document.createElement('div');panel.className='lord-voice-controls';
    const button=document.createElement('button');button.type='button';button.className='btn exec-hero-button lord-voice-button';
    button.textContent='Ouvir briefing';
    const status=document.createElement('small');status.className='lord-voice-status';status.setAttribute('role','status');
    const transcript=document.createElement('p');transcript.className='lord-voice-transcript';transcript.hidden=true;
    const label=document.createElement('label');label.className='lord-voice-profile';label.textContent='Estilo de voz';
    const profile=document.createElement('select');profile.className='lord-voice-select';
    for(const [value,title] of [['standard','Padrão'],['onboard','Jarvis · Voz de bordo']]){
      const option=document.createElement('option');option.value=value;option.textContent=title;profile.append(option);
    }
    const preview=document.createElement('button');preview.type='button';preview.className='btn exec-hero-button lord-voice-preview';
    preview.textContent='Ouvir saudação';
    preview.title='Saudação de abertura; não é um diagnóstico de conectores.';
    preview.hidden=voiceProfile!=='onboard';
    profile.value=voiceProfile;
    profile.title='Perfil original; o timbre depende da voz em português instalada no dispositivo.';
    profile.addEventListener('change',()=>{
      voiceProfile=profile.value==='onboard'?'onboard':'standard';
      try{globalThis.localStorage.setItem(voiceProfileKey,voiceProfile);}catch{/* Preference remains active this session. */}
      if(voiceProfile==='standard'&&preview.hasAttribute('data-speaking'))stop();
      preview.hidden=voiceProfile!=='onboard';
      status.textContent='Estilo aplicado à próxima narração.';
    });
    label.append(profile);
    Object.assign(panel.dataset,{voiceBoard:'true'});panel.append(button,label,preview,status,transcript);actions.append(panel);
    controls={button,preview,panel};
    function narrate(trigger,isGreeting){
      if(active){stop();status.textContent='Narração interrompida.';return;}
      const text=isGreeting?greeting:currentReport(root);
      transcript.textContent=isGreeting?'Saudação: '+text:text;transcript.hidden=false;
      const voice=synth&&typeof globalThis.SpeechSynthesisUtterance==='function'?chooseBrazilianVoice(synth.getVoices()):null;
      if(!voice){
        status.textContent='Nenhuma voz local em português do Brasil disponível. O texto está disponível abaixo.';
        return;
      }
      if(synth.speaking||synth.pending){
        status.textContent='Já existe uma narração neste navegador. Tente de novo quando ela terminar.';
        return;
      }
      const utterance=new SpeechSynthesisUtterance(text);
      configureSpeech(utterance,voice);
      const complete=(failed=false)=>{
        if(active!==utterance)return;
        active=null;clearTimeout(timer);
        resetButtons();
        status.textContent=failed?'Não consegui reproduzir a voz. O texto continua disponível.':isGreeting?'Saudação concluída.':'Briefing concluído.';
      };
      utterance.onend=()=>complete();
      utterance.onerror=()=>complete(true);
      active=utterance;trigger.textContent=isGreeting?'Parar saudação':'Parar briefing';trigger.dataset.speaking='true';
      status.textContent='Narrando em português do Brasil.';
      timer=setTimeout(()=>{if(active===utterance){stop();status.textContent='Narração interrompida. O texto continua disponível.';}},30000);
      try{synth.speak(utterance);}catch{complete(true);}
    }
    button.addEventListener('click',()=>narrate(button,false));
    preview.addEventListener('click',()=>narrate(preview,true));
  };
  // Scope observation to replacement of dashboard views; no auto-play or background tasks.
  const watch=new MutationObserver(mount);
  watch.observe(root,{childList:true});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&active){const current=controls;stop();if(current)current.panel.querySelector('[role=status]').textContent='Narração interrompida.';}});
  addEventListener('pagehide',stop);
  mount();
}

if(typeof document!=='undefined'){
  const root=document.querySelector('#view');
  if(root)connectVoice(root);
}

const MODULE_COMMANDS = Object.freeze({
  'estoque':'inventory','financeiro':'finance','precificacao':'pricing','anuncios':'listings',
  'publicidade':'ads','campanhas':'ads','central de ia':'agents','agentes':'agents','ia':'agents',
  'coletas':'browserSync','extensao':'browserSync','oportunidades':'growthOpportunities',
  'saude do sistema':'systemHealth','tarefas':'tasks','conectores':'connectors',
  'comparativo':'compare','painel':'exec','cockpit':'exec','inicio':'exec',
});
export function resolveVoiceCommand(raw){
  if(typeof raw!=='string'||raw.length>140)return null;
  const command=raw.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/\p{M}/gu,'')
    .replace(/[^a-z0-9\s]/g,' ').replace(/\s+/g,' ').trim()
    .replace(/^(?:jarvis|lord analytics|lord)\s+/,'').replace(/\s+por favor$/,'');
  if(/^(?:atualiz(?:e|ar|a) (?:o )?(?:painel|cockpit)|atualizar central)$/.test(command))return {kind:'refresh'};
  if(/^(?:fale (?:o )?status|(?:ouvir|ler|diga o) briefing|(?:qual (?:e )?o )?status(?: do sistema)?)$/.test(command))return {kind:'brief'};
  const match=/^(?:abrir|abra|abre|mostrar|mostre|me mostra|ir para)\s+(?:(?:o|a|os|as)\s+)?(.+)$/.exec(command);
  if(match&&Object.hasOwn(MODULE_COMMANDS,match[1]))return {kind:'navigate',view:MODULE_COMMANDS[match[1]]};
  return null;
}

const recognizerOptions={langs:['pt-BR'],processLocally:true};
function connectCommands(root){
  const opener=document.querySelector('#lord-command-trigger');
  const dialog=document.querySelector('#lord-command-dialog');
  if(!opener||!dialog||typeof dialog.showModal!=='function')return;
  const form=dialog.querySelector('form'), input=form.elements.namedItem('command');
  const speak=dialog.querySelector('[data-command-listen]'), install=dialog.querySelector('[data-command-install]');
  const status=dialog.querySelector('[data-command-status]'), pageStatus=document.querySelector('#lord-command-page-status');
  const Recognition=globalThis.SpeechRecognition||globalThis.webkitSpeechRecognition;
  const supported=typeof Recognition==='function'&&'processLocally' in Recognition.prototype&&typeof Recognition.available==='function';
  let active=null,timer=0,session=0,busy=false,spokenReply=null;
  const reset=()=>{
    const prior=active;active=null;clearTimeout(timer);session++;
    if(prior)try{prior.abort();}catch{/* Recognition already ended. */}
    speak.textContent='Falar agora';
  };
  const tell=text=>{
    pageStatus.textContent=text;
    const synth=globalThis.speechSynthesis;
    if(!synth||synth.speaking||synth.pending||typeof SpeechSynthesisUtterance!=='function')return;
    const voice=chooseBrazilianVoice(synth.getVoices());
    if(!voice)return;
    const reply=new SpeechSynthesisUtterance(text);
    configureSpeech(reply,voice);
    spokenReply=reply;
    reply.onend=reply.onerror=()=>{if(spokenReply===reply)spokenReply=null;};
    try{synth.speak(reply);}catch{spokenReply=null;}
  };
  function execute(raw){
    const command=resolveVoiceCommand(raw);
    if(!command){status.textContent='Não reconheci um comando disponível. Experimente “abrir estoque” ou “atualizar o painel”.';return;}
    if(command.kind==='brief'){
      const listen=root.querySelector('.lord-voice-button');
      if(root.dataset.renderState==='ready'&&listen){
        dialog.close();listen.focus();
        if(!listen.hasAttribute('data-speaking'))listen.click();
      }else status.textContent='Abra o cockpit para ouvir o briefing.';
      return;
    }
    const target=command.kind==='refresh'
      ? root.querySelector('[data-pulse-refresh]')||document.querySelector('#nav-groups [data-view="exec"]')
      : document.querySelector('#nav-groups [data-view="'+command.view+'"]');
    if(!target||target.disabled){status.textContent='Essa tela ou ação não está disponível agora.';return;}
    const label=target.querySelector(':scope > span:last-child')?.textContent?.trim()||'painel';
    dialog.close();
    target.click(); // Same entry point and guards as keyboard/mouse actions.
    tell(command.kind==='refresh'?'Atualizando a central.':'Abrindo '+label+'.');
  }
  opener.addEventListener('click',()=>{
    status.textContent=supported?'Escolha “Falar agora” ou digite um comando.':'Reconhecimento local não disponível neste navegador. Use o campo de texto.';
    speak.disabled=!supported;install.hidden=true;input.value='';
    dialog.showModal();
  });
  dialog.querySelector('[data-command-close]').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',reset);
  const stopWhenHidden=()=>{if(!document.hidden)return;reset();if(dialog.open)status.textContent='Captação interrompida.';};
  document.addEventListener('visibilitychange',stopWhenHidden);
  addEventListener('pagehide',()=>{reset();if(spokenReply){spokenReply=null;globalThis.speechSynthesis?.cancel();}});
  form.addEventListener('submit',event=>{event.preventDefault();reset();execute(input.value);});
  install.addEventListener('click',async()=>{
    if(!supported||typeof Recognition.install!=='function'||busy)return;
    busy=true;const captured=session;install.disabled=true;speak.disabled=true;status.textContent='Preparando o pacote local de português do Brasil…';
    try{
      const installed=await Recognition.install(recognizerOptions);
      if(session===captured&&dialog.open)status.textContent=installed?'Pacote pronto. Clique em “Falar agora”.':'Não consegui preparar o pacote. Use o campo de texto.';
    }catch{if(session===captured&&dialog.open)status.textContent='Não consegui preparar o pacote. Use o campo de texto.';}
    finally{busy=false;install.disabled=false;speak.disabled=false;}
  });
  speak.addEventListener('click',async()=>{
    if(!supported||busy)return;
    if(active){reset();status.textContent='Captação interrompida.';return;}
    if(spokenReply||globalThis.speechSynthesis?.speaking||globalThis.speechSynthesis?.pending){
      status.textContent='Aguarde o fim da narração para usar o microfone.';return;
    }
    const captured=++session;busy=true;status.textContent='Verificando reconhecimento local…';
    try{
      const availability=await Recognition.available(recognizerOptions);
      if(session!==captured||!dialog.open||document.hidden)return;
      if(availability!=='available'){
        install.hidden=!['downloadable','downloading'].includes(availability)||typeof Recognition.install!=='function';
        status.textContent=availability==='unavailable'?'Português local indisponível neste navegador. Use o campo de texto.':'O pacote local precisa ser preparado. Nenhum áudio é enviado à nuvem.';
        return;
      }
      const rec=new Recognition();rec.lang='pt-BR';rec.processLocally=true;rec.continuous=false;rec.interimResults=false;rec.maxAlternatives=1;
      if(rec.processLocally!==true){status.textContent='O navegador não aceitou desligar o reconhecimento em nuvem. Use texto.';return;}
      active=rec;speak.textContent='Cancelar captação';
      rec.onstart=()=>{if(active===rec)status.textContent='Ouvindo um comando…';};
      rec.onresult=event=>{
        if(active!==rec||session!==captured||!dialog.open)return;
        const row=event.results[event.resultIndex];
        if(!row?.isFinal)return;
        const speech=row[0]?.transcript??'';
        reset();
        // Do not retain the audio or transcript. Only the allowlisted intent leaves this handler.
        execute(speech);
      };
      rec.onerror=event=>{
        if(active!==rec)return;
        reset();status.textContent=event.error==='not-allowed'?'Microfone não autorizado. Permita no navegador ou use texto.':'Não consegui reconhecer o comando. Tente de novo ou use texto.';
      };
      rec.onend=()=>{if(active===rec){reset();status.textContent='Nenhum comando foi reconhecido. Tente de novo ou use texto.';}};
      timer=setTimeout(()=>{if(active===rec){reset();status.textContent='Tempo esgotado. Clique para tentar novamente.';}},12000);
      rec.start();
    }catch{if(session===captured&&dialog.open){reset();status.textContent='Microfone ou pacote local indisponível. Use o campo de texto.';}}
    finally{busy=false;}
  });
}
if(typeof document!=='undefined'){
  const root=document.querySelector('#view');
  if(root)connectCommands(root);
}
