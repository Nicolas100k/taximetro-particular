(()=>{
'use strict';
const $=id=>document.getElementById(id);
const money=n=>(Number(n)||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const pad=n=>String(Math.floor(Math.max(0,n))).padStart(2,'0');
const clock=s=>{s=Math.floor(Math.max(0,s));return `${pad(s/3600)}:${pad(s%3600/60)}:${pad(s%60)}`};
const short=s=>`${pad(s/60)}:${pad(s%60)}`;
const STORAGE={pix:'taxi_pix_config',history:'taxi_history',settings:'taxi_settings'};
const S={mode:'ready',watch:null,last:null,km:0,wait:0,seconds:0,tick:0,tripStartedAt:0,start:null,end:null,rate:3,waitRate:0,speed:0,payload:'',history:[],waitAlerted:false,gpsAlerted:false};
let timer=null, lastRender=0;
function toast(msg){$('toast').textContent=msg;$('toast').classList.add('show');clearTimeout(toast._t);toast._t=setTimeout(()=>$('toast').classList.remove('show'),4200)}
function status(a,b){$('status').textContent=a;$('substatus').textContent=b}
function fare(){return Math.round((S.km*S.rate+(S.wait/60)*S.waitRate)*100)/100}
function elapsed(){if(S.mode==='running'&&S.tripStartedAt)return S.seconds+Math.max(0,(Date.now()-S.tripStartedAt)/1000);return S.seconds}
function render(){
 $('fare').textContent=money(fare());$('distance').textContent=S.km.toFixed(2).replace('.',',')+' km';$('duration').textContent=clock(elapsed());$('waittime').textContent=short(S.wait);$('waitfare').textContent=money(S.wait/60*S.waitRate);$('speed').textContent=S.mode==='running'?S.speed.toFixed(1).replace('.',',')+' km/h':'-- km/h';
 $('start').disabled=['running','paused','finished'].includes(S.mode);$('pause').disabled=!['running','paused'].includes(S.mode);$('finish').disabled=!['running','paused'].includes(S.mode);$('kmrate').disabled=$('waitrate').disabled=['running','paused'].includes(S.mode);
}
function showHistory(){
 $('hcount').textContent=S.history.length;$('htotal').textContent=money(S.history.reduce((a,x)=>a+(Number(x.amount)||0),0));
 const host=$('history');host.innerHTML='';
 if(!S.history.length){host.innerHTML='<div class="empty">Nenhuma corrida registrada.</div>';return}
 S.history.slice(0,100).forEach(x=>{const d=document.createElement('div');d.className='history-item';const a=document.createElement('span'),b=document.createElement('strong');a.textContent=`${x.date} · ${(Number(x.km)||0).toFixed(2).replace('.',',')} km`;b.textContent=money(x.amount);d.append(a,b);host.append(d)});
}
function stopGPS(){if(S.watch!==null&&navigator.geolocation){navigator.geolocation.clearWatch(S.watch);S.watch=null}}
function gpsError(err){
 $('gpsstate').textContent='GPS indisponível';
 const msg=err&&err.code===1?'Permissão de localização negada. Confira os ajustes do Safari.':err&&err.code===3?'O GPS demorou para responder. Tente novamente em local aberto.':'Não foi possível obter a posição. Verifique o sinal e tente novamente.';
 $('notice').textContent=msg;
 if($('alertGps').checked&&!S.gpsAlerted){S.gpsAlerted=true;toast(msg)}
}
function acceptPosition(pos){
 if(S.mode!=='running')return;
 const c=pos.coords,t=pos.timestamp||Date.now(),acc=Number(c.accuracy)||999;
 $('gpsstate').textContent=acc<=35?'Conectado ✓':`Sinal fraco (${Math.round(acc)} m)`;
 if(acc>60)return;
 S.gpsAlerted=false;
 if(!S.last){S.last={lat:c.latitude,lon:c.longitude,t};$('notice').textContent='GPS recebendo posição. Acompanhe a distância durante o trajeto.';render();return}
 const p=S.last,dt=(t-p.t)/1000;
 if(dt<0.5||dt>25){S.last={lat:c.latitude,lon:c.longitude,t};return}
 const rad=x=>x*Math.PI/180,dl=rad(c.latitude-p.lat),dn=rad(c.longitude-p.lon);
 const a=Math.sin(dl/2)**2+Math.cos(rad(p.lat))*Math.cos(rad(c.latitude))*Math.sin(dn/2)**2;
 const d=6371000*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
 const measured=d/dt, reported=c.speed==null?measured:Number(c.speed);
 const v=Math.max(0,Math.min(reported,55));
 S.speed=v*3.6;
 // Ignore large GPS jumps and implausible speeds; smooth low-speed jitter.
 if(d<100&&measured<45){
   if(S.speed>3.6&&d>2.5){S.km+=d/1000;S.waitAlerted=false}
   else if(S.speed<=3.6){S.wait+=dt;if($('alertWait').checked&&!S.waitAlerted){S.waitAlerted=true;toast('Tempo de espera em andamento.')} }
 }else if(d>=100||measured>=45){$('gpsstate').textContent='Sinal instável'}
 S.last={lat:c.latitude,lon:c.longitude,t};render();
}
function startWatch(){
 if(!navigator.geolocation){gpsError({code:2});return}
 $('gpsstate').textContent='Buscando sinal';
 S.watch=navigator.geolocation.watchPosition(acceptPosition,gpsError,{enableHighAccuracy:true,maximumAge:1000,timeout:25000});
}
function startTrip(){
 const a=Number($('kmrate').value),b=Number($('waitrate').value);
 if(!Number.isFinite(a)||a<0||!Number.isFinite(b)||b<0){toast('Informe tarifas válidas.');return}
 if(!navigator.geolocation||!window.isSecureContext){toast('O GPS exige Safari compatível e endereço HTTPS.');return}
 S.rate=a;S.waitRate=b;S.mode='running';S.start=S.start||new Date();S.last=null;S.tripStartedAt=Date.now();S.gpsAlerted=false;
 $('starttime').textContent=S.start.toLocaleTimeString('pt-BR');$('endtime').textContent='--:--:--';$('notice').textContent='Solicitando sinal GPS. Mantenha o Safari aberto durante o uso.';
 status('EM CORRIDA','Aguardando posição GPS');startWatch();
 clearInterval(timer);timer=setInterval(()=>{if(S.mode==='running')render()},500);
 render();
}
function pauseTrip(){
 if(S.mode==='running'){S.seconds=elapsed();S.tripStartedAt=0;S.mode='paused';stopGPS();clearInterval(timer);$('gpsstate').textContent='Pausado';status('PAUSADA','Tempo e cobrança interrompidos');$('pause').textContent='▶ RETOMAR'}
 else if(S.mode==='paused'){$('pause').textContent='Ⅱ PAUSAR';S.mode='running';S.tripStartedAt=Date.now();S.last=null;status('EM CORRIDA','Retomando GPS');startWatch();timer=setInterval(()=>{if(S.mode==='running')render()},500)}
 render();
}
function crc16(str){let crc=0xFFFF;for(let i=0;i<str.length;i++){crc^=str.charCodeAt(i)<<8;for(let j=0;j<8;j++)crc=crc&0x8000?(crc<<1)^0x1021:crc<<1;crc&=0xFFFF}return crc.toString(16).toUpperCase().padStart(4,'0')}
function field(id,v){return id+String(v.length).padStart(2,'0')+v}
function clean(s,max=25){return String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9 $%*+\-./:]/g,'').trim().slice(0,max)}
function makePayload(p,amount){
 const merchant=field('00','br.gov.bcb.pix')+field('01',p.key);
 let body='000201'+field('26',merchant)+'52040000'+'5303986'+field('54',Number(amount).toFixed(2))+'5802BR'+field('59',clean(p.name,25))+field('60',clean(p.city,15))+'62070503***'+'6304';
 return body+crc16(body);
}
function savePix(){
 const key=$('pixkey').value.trim(),name=$('pixname').value.trim(),city=$('pixcity').value.trim();
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
 if(!key||!name||!city){$('pixsaved').textContent='Preencha chave, nome e cidade.';return}
 if(!uuid.test(key)){ $('pixsaved').textContent='A chave aleatória deve estar no formato UUID de 36 caracteres.';return}
 try{localStorage.setItem(STORAGE.pix,JSON.stringify({key,name:clean(name,25),city:clean(city,15)}));$('pixkey').value='';$('pixsaved').textContent='✓ PIX salvo neste navegador.';toast('Dados PIX salvos com segurança local.')}
 catch(e){$('pixsaved').textContent='Não foi possível salvar. Verifique o armazenamento do Safari.'}
}
function loadPix(){
 try{const p=JSON.parse(localStorage.getItem(STORAGE.pix)||'null');if(p){$('pixname').value=p.name||'';$('pixcity').value=p.city||'';$('pixsaved').textContent='✓ PIX cadastrado neste aparelho. Digite uma nova chave para substituir.'}}catch(e){}
}
function finishTrip(){
 if(!['running','paused'].includes(S.mode))return;
 if(S.mode==='running')S.seconds=elapsed();
 S.tripStartedAt=0;S.mode='finished';S.end=new Date();stopGPS();clearInterval(timer);
 $('endtime').textContent=S.end.toLocaleTimeString('pt-BR');status('FINALIZADA','Corrida concluída');
 const amount=fare();
 $('r-distance').textContent=S.km.toFixed(2).replace('.',',')+' km';$('r-duration').textContent=clock(S.seconds);$('r-wait').textContent=short(S.wait);$('r-kmrate').textContent=money(S.rate)+'/km';$('r-waitfare').textContent=money(S.wait/60*S.waitRate);$('r-total').textContent=money(amount);
 $('receipt').classList.remove('hidden');
 S.history.unshift({date:S.end.toLocaleString('pt-BR'),km:S.km,amount});S.history=S.history.slice(0,100);
 try{localStorage.setItem(STORAGE.history,JSON.stringify(S.history))}catch(e){}showHistory();
 let p=null;try{p=JSON.parse(localStorage.getItem(STORAGE.pix)||'null')}catch(e){}
 $('qr').innerHTML='';S.payload='';
 if(p&&amount>0){S.payload=makePayload(p,amount);$('qrmsg').textContent='Confira o nome do recebedor e o valor no aplicativo do banco.';if(window.QRCode){new QRCode($('qr'),{text:S.payload,width:220,height:220,colorDark:'#000000',colorLight:'#ffffff',correctLevel:QRCode.CorrectLevel.M});$('copy').disabled=false}else{$('qr').textContent='Biblioteca QR indisponível. Verifique a conexão com a internet.';$('copy').disabled=true}}
 else{$('qr').textContent='Cadastre seu PIX';$('qrmsg').textContent='Cadastre a chave PIX nas Configurações antes da próxima corrida.';$('copy').disabled=true}
 render();$('receipt').scrollIntoView({behavior:'smooth',block:'start'});
}
function newTrip(){
 stopGPS();clearInterval(timer);
 Object.assign(S,{mode:'ready',last:null,km:0,wait:0,seconds:0,tick:0,tripStartedAt:0,start:null,end:null,speed:0,payload:'',waitAlerted:false,gpsAlerted:false});
 $('receipt').classList.add('hidden');$('starttime').textContent=$('endtime').textContent='--:--:--';$('gpsstate').textContent='Desconectado';$('pause').textContent='Ⅱ PAUSAR';status('PRONTO','Aguardando início');$('notice').textContent='Pronto para uma nova corrida.';render();window.scrollTo({top:0,behavior:'smooth'});
}
function switchView(id){
 document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id===id));
 document.querySelectorAll('.navbtn').forEach(b=>b.classList.toggle('active',b.dataset.view===id));
 closeMenu();if(id==='historyView')showHistory();
}
function openMenu(){$('drawer').classList.add('open');$('backdrop').classList.add('open')}
function closeMenu(){$('drawer').classList.remove('open');$('backdrop').classList.remove('open')}
$('menuBtn').onclick=openMenu;$('backdrop').onclick=closeMenu;
document.querySelectorAll('.navbtn').forEach(b=>b.addEventListener('click',()=>switchView(b.dataset.view)));
$('start').onclick=startTrip;$('pause').onclick=pauseTrip;$('finish').onclick=()=>{if(confirm('Deseja finalizar esta corrida?'))finishTrip()};
$('newtrip').onclick=newTrip;$('savepix').onclick=savePix;
$('clearhistory').onclick=()=>{if(confirm('Apagar todo o histórico deste aparelho?')){S.history=[];localStorage.removeItem(STORAGE.history);showHistory();toast('Histórico apagado.')}};
$('copy').onclick=async()=>{if(!S.payload)return;try{await navigator.clipboard.writeText(S.payload);toast('PIX copia e cola copiado. Confirme o pagamento no banco.')}catch(e){toast('Não foi possível copiar neste navegador.')}};
$('share').onclick=()=>{const text=`RESUMO DA CORRIDA\nDistância: ${S.km.toFixed(2)} km\nDuração: ${clock(S.seconds)}\nTempo parado: ${short(S.wait)}\nTotal: ${money(fare())}`;if(navigator.share)navigator.share({title:'Corrida particular',text}).catch(()=>{});else toast(text.replace(/\n/g,' · '))};
$('notifyBtn').onclick=async()=>{
 if(!('Notification'in window)){$('notifyStatus').textContent='Este Safari não oferece suporte a notificações nesta configuração. No iPhone, instale o app na Tela de Início para verificar o suporte.';return}
 if(!window.isSecureContext){$('notifyStatus').textContent='Notificações exigem HTTPS.';return}
 try{const p=await Notification.requestPermission();$('notifyStatus').textContent=p==='granted'?'Permissão concedida. Os avisos locais do aplicativo continuam dependendo de a página estar ativa.':p==='denied'?'Permissão negada nas configurações do navegador.':'Permissão não concedida.'}catch(e){$('notifyStatus').textContent='Não foi possível solicitar permissão neste navegador.'}
};
document.addEventListener('visibilitychange',()=>{
 if(document.visibilityState==='visible'&&S.mode==='running'){
   // Recalcula o relógio pelo relógio do aparelho; Safari pode suspender timers em segundo plano.
   render();
   if(S.watch===null){S.last=null;startWatch();toast('Aplicativo retomado. Reconectando ao GPS.')}
 }
});
window.addEventListener('pageshow',()=>{if(S.mode==='running'){render();if(S.watch===null){S.last=null;startWatch()}}});
try{S.history=JSON.parse(localStorage.getItem(STORAGE.history)||'[]');if(!Array.isArray(S.history))S.history=[]}catch(e){S.history=[]}
try{const cfg=JSON.parse(localStorage.getItem(STORAGE.settings)||'{}');if(cfg.rate!=null)$('kmrate').value=cfg.rate;if(cfg.waitRate!=null)$('waitrate').value=cfg.waitRate}catch(e){}
$('kmrate').addEventListener('change',()=>{try{localStorage.setItem(STORAGE.settings,JSON.stringify({rate:Number($('kmrate').value),waitRate:Number($('waitrate').value)}))}catch(e){}});
$('waitrate').addEventListener('change',()=>{try{localStorage.setItem(STORAGE.settings,JSON.stringify({rate:Number($('kmrate').value),waitRate:Number($('waitrate').value)}))}catch(e){}});
loadPix();showHistory();render();
if('serviceWorker'in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register('./sw.js').catch(()=>{});
})();
