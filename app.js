(()=>{
'use strict';
const $=id=>document.getElementById(id), money=n=>n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const pad=n=>String(Math.floor(n)).padStart(2,'0');
const clock=s=>{s=Math.max(0,Math.floor(s));return `${pad(s/3600)}:${pad(s%3600/60)}:${pad(s%60)}`};
const short=s=>`${pad(s/60)}:${pad(s%60)}`;
const S={mode:'ready',watch:null,last:null,km:0,wait:0,seconds:0,tick:0,start:null,end:null,rate:3,waitRate:0,speed:0,payload:'',history:[]};let timer=null;
function fare(){return S.km*S.rate+S.wait/60*S.waitRate}
function elapsed(){return S.seconds+(S.mode==='running'?(Date.now()-S.tick)/1000:0)}
function status(a,b){$('status').textContent=a;$('substatus').textContent=b}
function render(){
 $('fare').textContent=money(fare());$('distance').textContent=S.km.toFixed(2).replace('.',',')+' km';$('duration').textContent=clock(elapsed());$('waittime').textContent=short(S.wait);$('waitfare').textContent=money(S.wait/60*S.waitRate);$('speed').textContent=S.mode==='running'?S.speed.toFixed(1)+' km/h':'-- km/h';
 $('start').disabled=['running','paused','finished'].includes(S.mode);$('pause').disabled=!['running','paused'].includes(S.mode);$('finish').disabled=!['running','paused'].includes(S.mode);$('kmrate').disabled=$('waitrate').disabled=['running','paused'].includes(S.mode);
}
function stopGPS(){if(S.watch!==null){navigator.geolocation.clearWatch(S.watch);S.watch=null}}
function startGPS(){
 S.mode='running';S.start=S.start||new Date();S.last=null;S.tick=Date.now();$('starttime').textContent=S.start.toLocaleTimeString('pt-BR');$('endtime').textContent='--:--:--';$('gpsstate').textContent='Buscando sinal';status('EM CORRIDA','GPS ativo — calculando tarifa');
 timer=setInterval(()=>{if(S.mode==='running'){let now=Date.now(),dt=Math.min(3,(now-S.tick)/1000);S.seconds+=dt;S.tick=now;render()}},1000);
 S.watch=navigator.geolocation.watchPosition(pos=>{
  if(S.mode!=='running')return;let c=pos.coords,t=pos.timestamp||Date.now(),acc=c.accuracy||999;$('gpsstate').textContent=acc<=35?'Conectado ✓':`Sinal fraco (${Math.round(acc)} m)`;if(acc>50)return;
  if(!S.last){S.last={lat:c.latitude,lon:c.longitude,t};return}
  let p=S.last,dt=(t-p.t)/1000;if(dt<.4||dt>20){S.last={lat:c.latitude,lon:c.longitude,t};return}
  const rad=x=>x*Math.PI/180,dl=rad(c.latitude-p.lat),dn=rad(c.longitude-p.lon),a=Math.sin(dl/2)**2+Math.cos(rad(p.lat))*Math.cos(rad(c.latitude))*Math.sin(dn/2)**2,d=6371000*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a)),v=c.speed==null?d/dt:c.speed;
  S.speed=Math.max(0,v*3.6);if(S.speed>3.6&&d<100)S.km+=d/1000;else if(S.speed<=3.6)S.wait+=dt;S.last={lat:c.latitude,lon:c.longitude,t};render();
 },err=>{$('gpsstate').textContent='Erro GPS';$('notice').textContent=err.code===1?'Permissão negada. Ative a localização nas configurações do iPhone.':'GPS indisponível. Confira sinal e permissões.'},{enableHighAccuracy:true,maximumAge:1000,timeout:20000});
 render();
}
function crc16(str){let crc=0xFFFF;for(let i=0;i<str.length;i++){crc^=str.charCodeAt(i)<<8;for(let j=0;j<8;j++)crc=crc&0x8000?(crc<<1)^0x1021:crc<<1;crc&=0xFFFF}return crc.toString(16).toUpperCase().padStart(4,'0')}
function field(id,v){return id+String(v.length).padStart(2,'0')+v}
function clean(s){return s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9 $%*+\-./:]/g,'').slice(0,25)}
function makePayload(p,amount){
 const merchant=field('00','br.gov.bcb.pix')+field('01',p.key);
 let body='000201'+field('26',merchant)+'52040000'+'5303986'+field('54',amount.toFixed(2))+'5802BR'+field('59',clean(p.name))+field('60',clean(p.city))+'62070503***'+'6304';
 return body+crc16(body);
}
function savePix(){
 const key=$('pixkey').value.trim(),name=$('pixname').value.trim(),city=$('pixcity').value.trim();
 if(!key||!name||!city){$('pixsaved').textContent='Preencha chave, nome e cidade.';return}
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)){if(key.length!==36){$('pixsaved').textContent='Confira a chave aleatória: normalmente tem 36 caracteres.';return}}
 try{localStorage.setItem('taxi_pix_config',JSON.stringify({key,name,city}));$('pixkey').value='';$('pixsaved').textContent='✓ PIX salvo neste navegador.'}catch(e){$('pixsaved').textContent='Não foi possível salvar. Verifique o navegador.'}
}
function showHistory(){ $('hcount').textContent=S.history.length;$('htotal').textContent=money(S.history.reduce((a,x)=>a+x.amount,0));$('history').innerHTML=S.history.length?S.history.slice(0,12).map(x=>{let d=document.createElement('div');d.className='history-item';let a=document.createElement('span'),b=document.createElement('strong');a.textContent=x.date+' · '+x.km.toFixed(2)+' km';b.textContent=money(x.amount);d.append(a,b);return d.outerHTML}).join(''):'Nenhuma corrida registrada.'}
function finish(){
 if(S.mode==='running')S.seconds+=Math.max(0,(Date.now()-S.tick)/1000);S.mode='finished';S.end=new Date();stopGPS();clearInterval(timer);$('endtime').textContent=S.end.toLocaleTimeString('pt-BR');status('FINALIZADA','Corrida concluída');
 const amount=fare();$('r-distance').textContent=S.km.toFixed(2)+' km';$('r-duration').textContent=clock(S.seconds);$('r-wait').textContent=short(S.wait);$('r-kmrate').textContent=money(S.rate)+'/km';$('r-waitfare').textContent=money(S.wait/60*S.waitRate);$('r-total').textContent=money(amount);
 $('receipt').classList.remove('hidden');
 const entry={date:S.end.toLocaleString('pt-BR'),km:S.km,amount};S.history.unshift(entry);S.history=S.history.slice(0,100);try{localStorage.setItem('taxi_history',JSON.stringify(S.history))}catch(e){}showHistory();
 let p=null;try{p=JSON.parse(localStorage.getItem('taxi_pix_config')||'null')}catch(e){}
 $('qr').innerHTML='';S.payload='';
 if(p&&amount>0){S.payload=makePayload(p,amount);$('qrmsg').textContent='Confira o nome do recebedor e o valor no aplicativo do banco.';if(window.QRCode)new QRCode($('qr'),{text:S.payload,width:220,height:220,colorDark:'#000',colorLight:'#fff',correctLevel:QRCode.CorrectLevel.M});else $('qr').textContent='Biblioteca QR indisponível. Atualize a página com internet.';$('copy').disabled=false}
 else{$('qr').textContent='Cadastre seu PIX';$('qrmsg').textContent='Salve chave, nome e cidade antes da próxima corrida.';$('copy').disabled=true}
 render();
}
$('savepix').onclick=savePix;
$('start').onclick=()=>{let a=Number($('kmrate').value),b=Number($('waitrate').value);if(!Number.isFinite(a)||a<0||!Number.isFinite(b)||b<0){$('notice').textContent='Informe tarifas válidas.';return}if(!navigator.geolocation||!window.isSecureContext){$('notice').textContent='GPS exige navegador compatível e endereço HTTPS.';return}S.rate=a;S.waitRate=b;startGPS()};
$('pause').onclick=()=>{if(S.mode==='running'){S.seconds+=Math.max(0,(Date.now()-S.tick)/1000);S.mode='paused';stopGPS();clearInterval(timer);$('gpsstate').textContent='Pausado';status('PAUSADA','Tempo e cobrança interrompidos');$('pause').textContent='▶ RETOMAR'}else if(S.mode==='paused'){$('pause').textContent='Ⅱ PAUSAR';startGPS()}render()};
$('finish').onclick=()=>{if(confirm('Deseja finalizar esta corrida?'))finish()};
$('newtrip').onclick=()=>{stopGPS();clearInterval(timer);Object.assign(S,{mode:'ready',last:null,km:0,wait:0,seconds:0,tick:0,start:null,end:null,speed:0,payload:''});$('receipt').classList.add('hidden');$('starttime').textContent=$('endtime').textContent='--:--:--';$('gpsstate').textContent='Desconectado';$('pause').textContent='Ⅱ PAUSAR';status('PRONTO','Aguardando corrida');$('notice').textContent='Pronto para uma nova corrida.';render()};
$('copy').onclick=async()=>{if(!S.payload)return;try{await navigator.clipboard.writeText(S.payload);$('notice').textContent='PIX copia e cola copiado. Confirme o pagamento no banco.'}catch(e){$('notice').textContent='Cópia indisponível neste navegador.'}};
$('share').onclick=()=>{let text=`RESUMO DA CORRIDA\nDistância: ${S.km.toFixed(2)} km\nDuração: ${clock(S.seconds)}\nTempo parado: ${short(S.wait)}\nTotal: ${money(fare())}`;if(navigator.share)navigator.share({title:'Corrida particular',text}).catch(()=>{});else $('notice').textContent=text};
$('clearhistory').onclick=()=>{if(confirm('Apagar histórico deste aparelho?')){S.history=[];localStorage.removeItem('taxi_history');showHistory()}};
try{let p=JSON.parse(localStorage.getItem('taxi_pix_config')||'null');if(p){$('pixname').value=p.name;$('pixcity').value=p.city;$('pixsaved').textContent='✓ PIX já cadastrado neste navegador. Digite nova chave para substituir.'}}catch(e){}
try{S.history=JSON.parse(localStorage.getItem('taxi_history')||'[]')}catch(e){}showHistory();render();
if('serviceWorker' in navigator && location.protocol.startsWith('http'))navigator.serviceWorker.register('./sw.js').catch(()=>{});
})();