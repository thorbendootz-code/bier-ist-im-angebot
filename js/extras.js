/* Bier Radar – Erweiterungen: Verkostung, Zuhause, Mehr, Bier-Infos, Region, Teilen */
{
// ---------- Speicher (lokal + Claude-Datenbank) ----------
const ME_DEF={tastings:[],list:[],wishes:{},stock:[],empties:{crates20:0,crates24:0,glass:0,swing:0,cans:0,remind:true},purchases:[],blinds:[]};
const ME={};
for(const k in ME_DEF){ try{ const v=JSON.parse(localStorage.getItem("bier.me."+k)); ME[k]= v==null ? structuredClone(ME_DEF[k]) : v; }catch(e){ ME[k]=structuredClone(ME_DEF[k]); } }
window.ME=ME;
function meSave(k){ const t=Date.now();
  try{ localStorage.setItem("bier.me."+k,JSON.stringify(ME[k])); localStorage.setItem("bier.me.t."+k,String(t)); }catch(e){ toast("Speicher voll – ältere Fotos löschen"); }
  if(typeof db!=="undefined" && db) { try{ db.doc("me/"+k).set({v:ME[k],t}).catch(()=>{}); }catch(e){} }
  refreshBadges();
}
window.meSave=meSave;
function snapData(s){ if(!s) return null; if(typeof s.data==="function") return s.data(); return s; }
async function meSync(){
  for(const k in ME_DEF){
    try{ const d=snapData(await db.doc("me/"+k).get()); const lt=+(localStorage.getItem("bier.me.t."+k)||0);
      if(d && d.v!==undefined && (d.t||0)>lt){ ME[k]=d.v; try{ localStorage.setItem("bier.me."+k,JSON.stringify(d.v)); localStorage.setItem("bier.me.t."+k,String(d.t)); }catch(e){} }
      else if(lt && (!d || (d.t||0)<lt)) db.doc("me/"+k).set({v:ME[k],t:lt}).catch(()=>{});
    }catch(e){}
  }
  renderCurrent();
}
let syncTries=0; const syncT=setInterval(()=>{ if(typeof db!=="undefined" && db){ clearInterval(syncT); meSync(); } else if(++syncTries>40) clearInterval(syncT); },500);

// ---------- Daten ----------
const INFO={}, REG=[], EVENTS=[], DELIV=[];
const loadJSON=u=>fetch(u,{cache:"no-cache"}).then(r=>r.ok?r.json():null).catch(()=>null);
Promise.all([loadJSON("data/beers-info.json"),loadJSON("data/regional.json"),loadJSON("data/events.json"),loadJSON("data/delivery.json")]).then(([b,r,e,d])=>{
  if(b) for(const x of b.beers||[]) INFO[x.id]=x;
  if(r) REG.push(...(r.breweries||[]));
  if(e) EVENTS.push(...(e.events||[]).sort((a,b)=>String(a.date).localeCompare(String(b.date))));
  if(d) DELIV.push(...(d.services||[]));
  renderRegion(); renderOffers(); renderCurrent(); deepLink();
});

// ---------- Hilfen ----------
const nf=(n,d=2)=>Number(n).toLocaleString("de-DE",{minimumFractionDigits:d,maximumFractionDigits:d});
const kmTxt=d=>String(Math.round(d*10)/10).replace(".",",")+" km";
function beerName(id){ const b=beerById(id); return b?b.n:(INFO[id]?.name||id); }
function brandImg(id,kind){ const f=id+"-"+kind; return (typeof BRAND_IMG!=="undefined"&&BRAND_IMG.has(f))?"img/b/"+f+".jpg":(kind==="kasten"?"img/p/kasten-braun.jpg":"img/p/flasche-braun.jpg"); }
function starsHtml(n,big){ let s=""; for(let i=1;i<=5;i++) s+=`<span class="${i<=Math.round(n)?"":"off"}">★</span>`; return `<span class="stars${big?" big":""}">${s}</span>`; }
function packInfo(o){
  const s=(o.size||"")+" "+(o.beer||""); let n=1,v=0.5;
  const m=s.match(/(\d+)\s*[×x]\s*(0[,.]\d+)/), plus=s.match(/(\d+)\s*\+\s*(\d+)/), single=s.match(/(0[,.]\d+)\s*-?\s*l/);
  if(m){ n=+m[1]; v=parseFloat(m[2].replace(",",".")); }
  else if(plus){ n=+plus[1]+ +plus[2]; v=single?parseFloat(single[1].replace(",",".")):0.5; }
  else if(/kasten|kiste/i.test(s)){ n=20; v=0.5; }
  else if(/sixpack|6er/i.test(s)){ n=6; v=0.33; }
  else if(single){ v=parseFloat(single[1].replace(",",".")); }
  const crates=/2\s*kästen/i.test(s)?2:1; if(crates===2) n*=2;
  const can=/dose/i.test(s), crate=n>=16;
  const pfand = can ? n*0.25 : crate ? crates*1.5+n*0.08 : n*0.08;
  return {n,v,liters:+(n*v).toFixed(2),pfand:+pfand.toFixed(2),can,crate,crates};
}
window.packInfo=packInfo;
function offerKey(o){ return (o.beerId||norm(o.beer))+"|"+(o.marketId||norm(o.market||""))+"|"+(o.size||""); }
function allOffers(){ return ((offersDoc&&offersDoc.items)||[]).filter(o=>!expired(o)); }
function bestOfferFor(id){ return allOffers().filter(o=>o.beerId===id&&marketOn(o)).sort((a,b)=>perLiter(a)-perLiter(b))[0]||null; }
function perLiter(o){ const p=packInfo(o); return o.pricePerLiter||(p.liters?o.price/p.liters:99); }
function openG(html){ $("#gsheetBody").innerHTML=html; $("#scrim").classList.add("on"); $("#gsheet").classList.add("on"); $("#gsheet").scrollTop=0; haptic(); }
function closeG(){ $("#gsheet").classList.remove("on"); if(!$("#sheet").classList.contains("on")&&!$("#detail").classList.contains("on")) $("#scrim").classList.remove("on"); }
window.openG=openG; window.closeG=closeG;
$("#scrim").addEventListener("click",closeG);
function homeLatLon(){ try{ return home(); }catch(e){ return {lat:52.5353,lon:10.8869}; } }

// ---------- Preisverlauf (pro Gerät, plus Claude-Datenbank) ----------
let HIST={}; try{ HIST=JSON.parse(localStorage.getItem("bier.hist"))||{}; }catch(e){}
function recordHistory(){
  if(!offersDoc||!offersDoc.items) return; const wk=offersDoc.week||"?";
  for(const o of offersDoc.items){ if(!o.beerId) continue; const k=o.beerId; const ppl=perLiter(o); if(!isFinite(ppl)||ppl>50) continue;
    HIST[k]=HIST[k]||{}; HIST[k][wk]=Math.min(HIST[k][wk]??99,+ppl.toFixed(2)); }
  try{ localStorage.setItem("bier.hist",JSON.stringify(HIST)); }catch(e){}
}
async function loadDbHistory(){
  if(typeof db==="undefined"||!db) return;
  try{ const res=await db.collection("offers").get(); const docs=res&&(res.docs||res); if(!docs||!docs.forEach) return;
    docs.forEach(s=>{ const d=snapData(s); if(!d||!d.items) return; const wk=d.week||"?";
      for(const o of d.items){ if(!o.beerId) continue; const ppl=perLiter(o); if(!isFinite(ppl)||ppl>50) continue; HIST[o.beerId]=HIST[o.beerId]||{}; HIST[o.beerId][wk]=Math.min(HIST[o.beerId][wk]??99,+ppl.toFixed(2)); } });
  }catch(e){}
}
setTimeout(()=>{ recordHistory(); loadDbHistory(); },4000);
function sparkSVG(pts){ if(pts.length<2) return ""; const W=300,H=60,mn=Math.min(...pts),mx=Math.max(...pts),r=mx-mn||1;
  const xy=pts.map((p,i)=>[i/(pts.length-1)*(W-12)+6, H-8-(p-mn)/r*(H-16)]);
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><polyline points="${xy.map(a=>a.join(",")).join(" ")}" fill="none" stroke="#E8A317" stroke-width="2.5" stroke-linejoin="round"/>${xy.map(a=>`<circle cx="${a[0]}" cy="${a[1]}" r="3" fill="#E8A317"/>`).join("")}</svg>`; }

// ---------- Region ----------
const REG_KM=75;
function regionalNear(){ const h=homeLatLon(); return REG.map(b=>({...b,d:kmBetween(h.lat,h.lon,b.lat,b.lon)})).filter(b=>b.d<=REG_KM).sort((a,b)=>a.d-b.d); }
function regionalFor(id){ const i=INFO[id]; if(!i||!i.brewery) return null; const key=norm(i.brewery).replace(/brauerei|privatbrauerei|brauhaus|hofbrauhaus|gmbh|ag|co|kg/g,"");
  return regionalNear().find(b=>{ const k=norm(b.brewery).replace(/brauerei|privatbrauerei|brauhaus|hofbrauhaus|gmbh|ag|co|kg/g,""); return k.length>3&&key.length>3&&(k.includes(key)||key.includes(k)); })||null; }
let regAll=false;
function renderRegion(){
  const el=$("#regionBox"); if(!el) return; const list=regionalNear(); if(!list.length){ el.innerHTML=""; return; }
  const show=regAll?list:list.slice(0,5);
  el.innerHTML=`<div class="ghead"><span>Aus deiner Region</span><button id="regMore">${list.length>5?(regAll?"Weniger":"Alle "+list.length):""}</button></div><div class="group">`+
    show.map((b,i)=>`<button class="row" data-reg="${REG.indexOf(REG.find(x=>x.brewery===b.brewery))}" style="--inset:62px"><div class="ava" style="background:linear-gradient(160deg,#34C759,#1E8E3E)"><svg viewBox="0 0 24 24" width="56%" height="56%"><path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z" fill="#fff"/></svg></div><div class="tx"><div class="a">${esc(b.brewery)}</div><div class="b">${esc(b.city)} · ${kmTxt(b.d)}${b.beers&&b.beers.length?" · "+esc(b.beers.slice(0,2).join(", ")):""}</div></div><span class="ibtn">›</span></button>`).join("")+
    `</div><div class="gfoot">Brauereien im Umkreis von ${REG_KM} km um ${esc(S.place||"deinen Ort")}. Ändere den Ort unter Mehr → Umkreis.</div>`;
}
document.addEventListener("click",e=>{
  if(e.target.closest("#regMore")){ regAll=!regAll; renderRegion(); return; }
  const r=e.target.closest("[data-reg]"); if(r){ openBrewery(REG[+r.dataset.reg]); }
});
function openBrewery(b){ if(!b) return; const h=homeLatLon(), d=kmBetween(h.lat,h.lon,b.lat,b.lon);
  const url=typeof b.website==="string"&&b.website.startsWith("https://")?b.website:null;
  openG(`<div class="dhead"><div class="ava" style="background:linear-gradient(160deg,#34C759,#1E8E3E);width:56px;height:56px;border-radius:16px"><svg viewBox="0 0 24 24" width="56%" height="56%"><path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z" fill="#fff"/></svg></div><div><div class="n">${esc(b.brewery)}</div><div class="d">${esc(b.city)}, ${esc(b.state||"")} · ${kmTxt(d)}</div></div></div>
   <div class="kv">${[["Biere",(b.beers||[]).join(", ")],["Stil",b.style],["Gegründet",b.founded]].filter(x=>x[1]).map(([a,v])=>`<div class="row"><span style="color:var(--label2)">${esc(a)}</span><span>${esc(v)}</span></div>`).join("")}</div>
   <div class="btnrow"><button class="btn" id="regAdd">Biere merken</button><a class="btn ghost" style="text-decoration:none" target="_blank" rel="noopener" href="https://maps.apple.com/?daddr=${b.lat},${b.lon}&q=${encodeURIComponent(b.brewery)}">Route</a></div>
   ${url?`<a class="btn ghost" style="text-decoration:none;margin-top:8px" target="_blank" rel="noopener" href="${esc(url)}">Website der Brauerei</a>`:""}
   <button class="btn ghost" style="margin-top:8px" data-close>Fertig</button>`);
  $("#regAdd").onclick=()=>{ for(const n of b.beers||[]) if(!S.custom.includes(n)) S.custom.push(n); save(); renderBeers(); toast("🍺 "+(b.beers||[]).length+" Biere gemerkt – sie werden montags mitgesucht"); closeG(); };
}
document.addEventListener("click",e=>{ if(e.target.closest("[data-close]")) closeG(); });

// ---------- Bier-Infos ----------
function openBeerInfo(id){
  const b=beerById(id), i=INFO[id]||{}; const name=b?b.n:id;
  const tast=ME.tastings.filter(t=>t.beerId===id); const avg=tast.length?tast.reduce((a,t)=>a+t.stars,0)/tast.length:0;
  const best=bestOfferFor(id); const reg=regionalFor(id);
  const facts=[["Alkohol",i.abv!=null?nf(i.abv,1)+" % vol":null],["Stammwürze",i.wort!=null?nf(i.wort,1)+" °P":null],["Bitterkeit",i.ibu!=null?i.ibu+" IBU":null],["Kalorien",i.kcal500!=null?"≈ "+i.kcal500+" kcal / 0,5 l":null],["Trinktemperatur",i.temp],["Glas",i.glass],["Zutaten",i.ingredients],["Brauerei",i.brewery?(i.brewery+(i.city?", "+i.city:"")):null],["Gegründet",i.founded]].filter(x=>x[1]!=null&&x[1]!=="");
  const prof=i.profile||{}; const labels={herb:"Herb",malzig:"Malzig",hopfig:"Hopfig",fruchtig:"Fruchtig",suess:"Süß",spritzig:"Spritzig"};
  const src=typeof i.source==="string"&&i.source.startsWith("https://")?i.source:null;
  openG(`<div class="packbig" style="height:220px"><img src="${brandImg(id,"flasche")}" alt=""></div>
    <div style="text-align:center"><div class="n" style="font-size:24px;font-weight:700;letter-spacing:-.02em">${esc(name)}</div>
    <div class="d" style="color:var(--label2);margin-top:2px">${esc([i.style,i.abv!=null?nf(i.abv,1)+" %":null].filter(Boolean).join(" · "))}</div>
    ${reg?`<span class="chipreg">📍 Regional · ${kmTxt(reg.d)}</span>`:""}${tast.length?`<div style="margin-top:6px">${starsHtml(avg)} <span style="color:var(--label2);font-size:13px">${tast.length}× verkostet</span></div>`:""}</div>
    ${best?`<button class="banner" style="width:100%;text-align:left;margin-top:14px" data-offer="${esc(offerKey(best))}"><span class="em">🏷️</span><span>Gerade im Angebot: <b>${esc(eur(best.price))}</b> bei ${esc(best.market)} – ${esc(best.size||"")}</span></button>`:""}
    ${i.desc?`<p style="font-size:16px;line-height:1.5;margin:14px 2px">${esc(i.desc)}</p>`:""}
    ${Object.keys(prof).length?`<div class="ghead" style="margin-top:10px">Geschmack</div><div class="bars">${Object.entries(labels).map(([k,l])=>`<div class="bar"><span>${l}</span><i><b style="width:${(+prof[k]||0)*20}%"></b></i><span>${+prof[k]||"–"}</span></div>`).join("")}</div>`:""}
    ${facts.length?`<div class="ghead">Steckbrief</div><div class="kv">${facts.map(([a,v])=>`<div class="row"><span style="color:var(--label2)">${esc(a)}</span><span>${esc(v)}</span></div>`).join("")}</div>`:""}
    ${i.food&&i.food.length?`<div class="ghead">Passt zu</div><div>${i.food.map(f=>`<span class="pill2">🍽️ ${esc(f)}</span>`).join("")}</div>`:""}
    ${i.history?`<div class="ghead">Hintergrund</div><p style="margin:0 2px;line-height:1.5">${esc(i.history)}</p>`:""}
    ${(i.similar||[]).filter(x=>x!==id&&beerById(x)).length?`<div class="ghead">Ähnliche Biere</div><div>${i.similar.filter(x=>x!==id&&beerById(x)).map(x=>`<button class="pill2" data-binfo="${esc(x)}">${esc(beerName(x))}</button>`).join("")}</div>`:""}
    ${i.af&&beerById(i.af)&&i.af!==id?`<div class="ghead">Alkoholfrei</div><button class="pill2" data-binfo="${esc(i.af)}">🚗 ${esc(beerName(i.af))}</button>`:""}
    <div class="btnrow" style="margin-top:18px"><button class="btn" data-taste="${esc(id)}">Verkosten</button><button class="btn ghost" data-wish="${esc(id)}">${ME.wishes[id]?"Wunschpreis "+eur(ME.wishes[id]):"Wunschpreis"}</button></div>
    <button class="btn ghost" style="margin-top:8px" data-toggle="${esc(id)}">${S.beers.includes(id)?"✓ In meinen Bieren":"Zu meinen Bieren"}</button>
    ${src?`<p class="src">Quelle: <a href="${esc(src)}" target="_blank" rel="noopener" class="link">${esc(new URL(src).hostname)}</a> · Angaben ohne Gewähr</p>`:`<p class="src">Angaben ohne Gewähr</p>`}
    <button class="btn ghost" style="margin-top:8px" data-close>Fertig</button>`);
}
window.openBeerInfo=openBeerInfo;
document.addEventListener("click",e=>{
  const bi=e.target.closest("[data-binfo]"); if(bi){ openBeerInfo(bi.dataset.binfo); return; }
  const tg=e.target.closest("[data-toggle]"); if(tg){ const id=tg.dataset.toggle; S.beers=S.beers.includes(id)?S.beers.filter(x=>x!==id):[...S.beers,id]; save(); renderBeers(); renderOffers(); tg.textContent=S.beers.includes(id)?"✓ In meinen Bieren":"Zu meinen Bieren"; return; }
  const of=e.target.closest("[data-offer]"); if(of){ const o=allOffers().find(x=>offerKey(x)===of.dataset.offer); if(o){ closeG(); setTimeout(()=>openDetail(o),200); } return; }
  const ws=e.target.closest("[data-wish]"); if(ws){ openWish(ws.dataset.wish); return; }
  const ta=e.target.closest("[data-taste]"); if(ta){ openTastingForm(ta.dataset.taste); return; }
});

// ---------- Wunschpreis ----------
function openWish(id){ const cur=ME.wishes[id]; const best=bestOfferFor(id);
  openG(`<div class="n" style="font-size:22px;font-weight:700;text-align:center;margin-bottom:4px">🎯 Wunschpreis</div><p style="text-align:center;color:var(--label2);margin:0 0 14px">${esc(beerName(id))} – du wirst benachrichtigt, wenn ein Angebot darunter liegt.</p>
  <div class="formrow"><label>Höchstpreis pro Kasten bzw. Packung (€)</label><input class="inp" id="wishIn" type="number" inputmode="decimal" step="0.10" min="0" value="${cur??(best?Math.floor(best.price):"")}"></div>
  ${best?`<p class="gfoot" style="margin:0">Aktuell bestes Angebot: ${esc(eur(best.price))} bei ${esc(best.market)} (${esc(best.size||"")})</p>`:""}
  <div class="btnrow"><button class="btn" id="wishSave">Speichern</button><button class="btn ghost" id="wishDel">${cur?"Entfernen":"Abbrechen"}</button></div>`);
  $("#wishSave").onclick=()=>{ const v=parseFloat(String($("#wishIn").value).replace(",",".")); if(!(v>0)){ toast("Bitte einen Preis eingeben"); return; } ME.wishes[id]=+v.toFixed(2); if(!S.beers.includes(id)){ S.beers.push(id); save(); } meSave("wishes"); renderOffers(); toast("🎯 Wunschpreis "+eur(v)+" gespeichert"); closeG(); };
  $("#wishDel").onclick=()=>{ if(cur){ delete ME.wishes[id]; meSave("wishes"); renderOffers(); toast("Wunschpreis entfernt"); } closeG(); };
}
function wishHit(o){ const w=o.beerId&&ME.wishes[o.beerId]; return w&&o.price<=w?w:null; }
window.wishHit=wishHit;

// ---------- Karten-Abzeichen & Detail-Erweiterung ----------
window.cardBadges=function(o){ let s=""; const w=wishHit(o); if(w) s+=`<span class="chipwish">🎯 Wunschpreis</span>`; const r=o.beerId&&regionalFor(o.beerId); if(r) s+=`<span class="chipreg">📍 Regional</span>`; return s; };
window.detailHook=function(o){
  const el=$("#detailExtra"); if(!el) return; const p=packInfo(o); const ppl=perLiter(o);
  const h=o.beerId&&HIST[o.beerId]?Object.entries(HIST[o.beerId]).sort((a,b)=>a[0].localeCompare(b[0])):[];
  const minH=h.length?Math.min(...h.map(x=>x[1])):null;
  const del=deliveryFor(o); const tast=o.beerId?ME.tastings.filter(t=>t.beerId===o.beerId):[]; const avg=tast.length?tast.reduce((a,t)=>a+t.stars,0)/tast.length:0;
  const inList=ME.list.some(x=>x.k===offerKey(o));
  el.innerHTML=`<div class="kv" style="margin-top:12px">
     <div class="row"><span style="color:var(--label2)">Pro Liter</span><span>${isFinite(ppl)&&ppl<50?esc(eur(ppl)):"–"}</span></div>
     <div class="row"><span style="color:var(--label2)">Pfand (geschätzt)</span><span>${esc(eur(p.pfand))}</span></div>
     <div class="row"><span style="color:var(--label2)">Kasse inkl. Pfand</span><span>${esc(eur(o.price+p.pfand))}</span></div>
     ${h.length>1?`<div class="row"><span style="color:var(--label2)">Tiefster Literpreis</span><span>${esc(eur(minH))}${Math.abs(minH-ppl)<0.005?" · jetzt! 🔥":""}</span></div>`:""}
     ${del?`<div class="row"><span style="color:var(--label2)">Lieferung (${esc(del.service)})</span><span>${esc(eur(del.price))}${del.price>o.price?` · Angebot spart ${esc(eur(del.price-o.price))}`:""}</span></div>`:""}
     ${tast.length?`<div class="row"><span style="color:var(--label2)">Deine Bewertung</span><span>${starsHtml(avg)}</span></div>`:""}
   </div>
   ${h.length>1?`<div style="margin:-4px 0 10px">${sparkSVG(h.map(x=>x[1]))}<div class="gfoot" style="margin:0 2px">Literpreis-Verlauf der letzten ${h.length} Wochen</div></div>`:`<div class="gfoot" style="margin:-4px 2px 10px">Der Preisverlauf baut sich ab jetzt Woche für Woche auf.</div>`}
   <div class="btnrow"><button class="btn" id="dList">${inList?"✓ Auf dem Zettel":"＋ Einkaufszettel"}</button><button class="btn ghost" id="dShare">Teilen</button></div>
   <div class="btnrow"><button class="btn ghost" id="dBought">Gekauft ✓</button>${o.beerId?`<button class="btn ghost" id="dInfo">Bier-Infos</button>`:`<button class="btn ghost" id="dWish2" disabled>–</button>`}</div>
   ${o.beerId?`<button class="btn ghost" style="margin-top:8px" data-wish="${esc(o.beerId)}">${ME.wishes[o.beerId]?"🎯 Wunschpreis "+eur(ME.wishes[o.beerId]):"🎯 Wunschpreis setzen"}</button>`:""}`;
  $("#dList").onclick=()=>{ addToList(o); $("#dList").textContent="✓ Auf dem Zettel"; };
  $("#dShare").onclick=()=>shareOffer(o);
  $("#dBought").onclick=()=>{ ME.purchases.push({t:Date.now(),beer:o.beer,beerId:o.beerId||null,price:o.price,regular:o.regularPrice||null,liters:p.liters,market:o.market||marketName(o.marketId)});
    meSave("purchases"); if(o.beerId){ const st=ME.stock.find(x=>x.id===o.beerId); if(st) st.n+=p.n; else ME.stock.push({id:o.beerId,name:o.beer,n:p.n,min:6}); meSave("stock"); }
    if(p.crate){ ME.empties.crates20+=0; } toast("✓ Gekauft – Vorrat +"+p.n+" Flaschen"); $("#dBought").textContent="✓ Eingetragen"; };
  const di=$("#dInfo"); if(di) di.onclick=()=>{ closeDetail(); setTimeout(()=>openBeerInfo(o.beerId),220); };
};
function deliveryFor(o){ if(!o.beerId||!DELIV.length) return null; const name=beerName(o.beerId); const key=norm(name.split(" ")[0]);
  const p=packInfo(o); if(!p.crate) return null; let best=null;
  for(const s of DELIV){ for(const x of s.prices||[]){ if(norm(x.beer).includes(key) && !/pülleken|pulleken/i.test(x.beer)===!/pülleken|pulleken/i.test(o.beer) && (!best||x.price<best.price)) best={service:(s.name||"").split(" /")[0],price:x.price}; } }
  return best; }

// ---------- Teilen ----------
function shareOffer(o){ const until=o.validTo?" (bis "+fmtDate(o.validTo)+")":""; const ns=o.marketId&&nearestStore(o.marketId);
  const url="https://bier-radar.netlify.app/#a-"+encodeURIComponent(offerKey(o));
  const text=`🍺 ${o.beer} für ${eur(o.price)} bei ${o.market||marketName(o.marketId)}${ns?" "+(ns.a||"").split(",").pop().trim():""}${until} – ${o.size||""}\n${url}`;
  openG(`<div class="n" style="font-size:22px;font-weight:700;text-align:center">Angebot teilen</div><p class="code" style="white-space:pre-wrap;margin:14px 0">${esc(text)}</p>
    <a class="btn" style="text-decoration:none;background:#25D366" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(text)}">WhatsApp</a>
    <div class="btnrow"><a class="btn ghost" style="text-decoration:none" target="_blank" rel="noopener" href="sms:&body=${encodeURIComponent(text)}">Nachricht</a><button class="btn ghost" id="shCopy">Kopieren</button></div>
    ${navigator.share&&!window.claude?`<button class="btn ghost" style="margin-top:8px" id="shNative">Mehr …</button>`:""}<button class="btn ghost" style="margin-top:8px" data-close>Fertig</button>`);
  $("#shCopy").onclick=async()=>{ try{ await navigator.clipboard.writeText(text); toast("📋 Kopiert"); }catch(e){ toast("Kopieren nicht möglich – Text markieren"); } };
  const n=$("#shNative"); if(n) n.onclick=()=>navigator.share({text}).catch(()=>{});
}
window.shareOffer=shareOffer;
function deepLink(){ const h=decodeURIComponent(location.hash||""); if(!h.startsWith("#a-")) return; const k=h.slice(3); const o=allOffers().find(x=>offerKey(x)===k); if(o) setTimeout(()=>openDetail(o),600); }
window.addEventListener("hashchange",deepLink);

// ---------- Einkaufszettel ----------
function addToList(o,qty=1){ const k=offerKey(o); const ex=ME.list.find(x=>x.k===k); if(ex) ex.qty+=qty; else ME.list.push({k,beer:o.beer,beerId:o.beerId||null,market:o.market||marketName(o.marketId),marketId:o.marketId||null,price:o.price,size:o.size||"",validTo:o.validTo||null,qty,done:false}); meSave("list"); toast("🛒 Auf dem Einkaufszettel"); }
window.addToList=addToList;

// ---------- Tab-Abzeichen ----------
function homeAlerts(){ const out=[];
  for(const s of ME.stock){ if(s.n<=s.min){ const best=bestOfferFor(s.id); out.push({em:"🧊",html:`Nur noch <b>${s.n}</b> ${esc(beerName(s.id))}${best?` – im Angebot: <b>${esc(eur(best.price))}</b> bei ${esc(best.market)}`:""}`,offer:best}); } }
  const e=empTotal(); if(ME.empties.remind && e>=5) out.push({em:"♻️",html:`Leergut im Wert von <b>${esc(eur(e))}</b> – beim nächsten Einkauf mitnehmen!`});
  for(const o of allOffers()){ const w=wishHit(o); if(w&&marketOn(o)) out.push({em:"🎯",html:`<b>${esc(o.beer)}</b> für ${esc(eur(o.price))} bei ${esc(o.market)} – unter deinem Wunschpreis ${esc(eur(w))}`,offer:o}); }
  return out; }
function refreshBadges(){ const n=homeAlerts().length+ME.list.filter(x=>!x.done).length; const c=$("#homeCnt"); if(c){ c.hidden=!n; c.textContent=n; } }
setTimeout(refreshBadges,1500);

// ---------- Ansichten ----------
let homeView="list";
function renderCurrent(){ const v=document.querySelector(".view.on"); if(!v) return; const id=v.id;
  if(id==="v-taste") renderTaste(); else if(id==="v-home") renderHome(); else if(id==="v-more") renderMore(); refreshBadges(); }
window.renderCurrent=renderCurrent;
function showView(name){ document.querySelectorAll(".view").forEach(v=>v.classList.toggle("on",v.id==="v-"+name)); window.scrollTo({top:0}); renderCurrent(); }
window.showView=showView;
document.addEventListener("click",e=>{ const b=e.target.closest("[data-back]"); if(b){ showView(b.dataset.back); } });
document.querySelectorAll(".tab").forEach(t=>t.addEventListener("click",()=>setTimeout(renderCurrent,0)));

// ===== VERKOSTUNG =====
function renderTaste(){
  const T=ME.tastings; const by={}; for(const t of T){ (by[t.beerId||t.name]=by[t.beerId||t.name]||[]).push(t); }
  const rank=Object.entries(by).map(([k,a])=>({k,name:a[0].beerId?beerName(a[0].beerId):a[0].name,id:a[0].beerId,avg:a.reduce((s,t)=>s+t.stars,0)/a.length,n:a.length,photo:a.find(t=>t.photo)?.id})).sort((a,b)=>b.avg-a.avg||b.n-a.n);
  const avg=T.length?T.reduce((s,t)=>s+t.stars,0)/T.length:0;
  $("#tasteStats").innerHTML=`<div class="tile"><b>${T.length}</b><span>Verkostungen</span></div><div class="tile"><b>${T.length?nf(avg,1):"–"}</b><span>Ø Sterne</span></div><div class="tile"><b style="font-size:16px;line-height:29px">${rank[0]?esc(rank[0].name.split(" ")[0]):"–"}</b><span>Top-Bier</span></div>`;
  let html="";
  if(!T.length) html+=`<div class="empty"><div class="e">🍻</div><b>Noch keine Verkostung</b>Tippe auf „Verkosten“, bewerte dein Bier mit Sternen und Geschmacksprofil – daraus entsteht deine persönliche Rangliste.</div>`;
  else{
    html+=`<div class="ghead">Deine Rangliste</div><div class="group">`+rank.map((r,i)=>`<button class="row" ${r.id?`data-binfo="${esc(r.id)}"`:""} style="--inset:56px"><span class="rank ${i<3?"g"+(i+1):""}">${i+1}</span><div class="tx"><div class="a">${esc(r.name)}</div><div class="b">${starsHtml(r.avg)} · ${r.n}×</div></div></button>`).join("")+`</div>`;
    html+=`<div class="ghead">Zuletzt verkostet</div><div class="group">`+T.slice().sort((a,b)=>b.t-a.t).slice(0,15).map(t=>`<button class="row" data-tview="${esc(t.id)}" style="--inset:16px"><div class="tx"><div class="a">${esc(t.beerId?beerName(t.beerId):t.name)}</div><div class="b">${new Date(t.t).toLocaleDateString("de-DE")} · ${starsHtml(t.stars)}${t.note?" · "+esc(t.note.slice(0,40)):""}</div></div>${t.photo?"📷":""}</button>`).join("")+`</div>`;
  }
  if(ME.blinds.length) html+=`<div class="ghead">Blindverkostungen</div><div class="group">`+ME.blinds.slice().reverse().slice(0,5).map((b,i)=>`<button class="row" data-blindres="${ME.blinds.length-1-i}"><div class="tx"><div class="a">🏆 ${esc(beerName(b.result[0].id))}</div><div class="b">${new Date(b.t).toLocaleDateString("de-DE")} · ${b.beers.length} Biere · ${b.players.length} Personen</div></div><span class="ibtn">›</span></button>`).join("")+`</div>`;
  $("#tasteList").innerHTML=html;
}
const PROF={herb:"Herb",malzig:"Malzig",hopfig:"Hopfig",fruchtig:"Fruchtig",suess:"Süß",spritzig:"Spritzig"};
function beerOptions(){ return BEERS.map(b=>`<option value="${esc(b.n)}">`).join("")+S.custom.map(c=>`<option value="${esc(c)}">`).join(""); }
function idFromName(n){ const b=BEERS.find(x=>norm(x.n)===norm(n)); return b?b.id:null; }
function openTastingForm(preId){
  const st={stars:0,profile:{herb:3,malzig:3,hopfig:3,fruchtig:2,suess:2,spritzig:3},photo:null};
  if(preId&&INFO[preId]&&INFO[preId].profile) Object.assign(st.profile,INFO[preId].profile);
  openG(`<div class="n" style="font-size:22px;font-weight:700;text-align:center">Neue Verkostung</div>
   <div class="formrow"><label>Bier</label><input class="inp" id="tBeer" list="tBeers" placeholder="z. B. Veltins Pülleken" value="${preId?esc(beerName(preId)):""}"><datalist id="tBeers">${beerOptions()}</datalist></div>
   <div class="formrow" style="align-items:center"><label>Bewertung</label><div class="stars big" id="tStars">${[1,2,3,4,5].map(i=>`<button data-s="${i}" class="off">★</button>`).join("")}</div></div>
   <div class="formrow"><label>Geschmack</label><div class="bars">${Object.entries(PROF).map(([k,l])=>`<div class="bar"><span>${l}</span><input type="range" min="1" max="5" step="1" value="${st.profile[k]}" data-p="${k}" style="--p:${(st.profile[k]-1)*25}%"><span id="pv-${k}">${st.profile[k]}</span></div>`).join("")}</div></div>
   <div class="formrow"><label>Notiz</label><textarea class="inp" id="tNote" placeholder="z. B. schön frisch, perfekt zum Grillen" maxlength="300"></textarea></div>
   <div class="formrow"><label>Foto (optional)</label><input type="file" accept="image/*" id="tPhoto" class="inp" style="font-size:14px"><img id="tPrev" class="photo" hidden alt=""></div>
   <div class="btnrow"><button class="btn" id="tSave">Speichern</button><button class="btn ghost" data-close>Abbrechen</button></div>`);
  $("#tStars").onclick=e=>{ const b=e.target.closest("[data-s]"); if(!b) return; st.stars=+b.dataset.s; [...$("#tStars").children].forEach((x,i)=>x.classList.toggle("off",i>=st.stars)); haptic(); };
  document.querySelectorAll("#gsheet [data-p]").forEach(r=>r.oninput=()=>{ st.profile[r.dataset.p]=+r.value; r.style.setProperty("--p",((r.value-1)*25)+"%"); $("#pv-"+r.dataset.p).textContent=r.value; });
  $("#tPhoto").onchange=async e=>{ const f=e.target.files[0]; if(!f) return; st.photo=await shrinkImage(f,560); const p=$("#tPrev"); p.src=st.photo; p.hidden=false; };
  $("#tSave").onclick=()=>{ const name=$("#tBeer").value.trim(); if(!name){ toast("Welches Bier?"); return; } if(!st.stars){ toast("Bitte Sterne vergeben"); return; }
    const id="t"+Date.now().toString(36); const beerId=idFromName(name);
    ME.tastings.push({id,t:Date.now(),beerId,name,stars:st.stars,profile:st.profile,note:$("#tNote").value.trim(),photo:!!st.photo});
    if(st.photo){ try{ localStorage.setItem("bier.photo."+id,st.photo); }catch(e){} if(typeof db!=="undefined"&&db) db.doc("photos/"+id).set({d:st.photo}).catch(()=>{}); }
    meSave("tastings"); closeG(); toast("⭐ Verkostung gespeichert"); showView("taste"); document.querySelectorAll(".tab").forEach(x=>x.classList.toggle("on",x.dataset.t==="taste")); };
}
window.openTastingForm=openTastingForm;
function shrinkImage(file,max){ return new Promise(res=>{ const img=new Image(); img.onload=()=>{ const s=Math.min(1,max/Math.max(img.width,img.height)); const c=document.createElement("canvas"); c.width=img.width*s; c.height=img.height*s; c.getContext("2d").drawImage(img,0,0,c.width,c.height); res(c.toDataURL("image/jpeg",0.72)); URL.revokeObjectURL(img.src); }; img.onerror=()=>res(null); img.src=URL.createObjectURL(file); }); }
async function photoOf(id){ let p=null; try{ p=localStorage.getItem("bier.photo."+id); }catch(e){} if(!p&&typeof db!=="undefined"&&db){ try{ const d=snapData(await db.doc("photos/"+id).get()); p=d&&d.d; }catch(e){} } return p&&p.startsWith("data:image/")?p:null; }
document.addEventListener("click",async e=>{ const v=e.target.closest("[data-tview]"); if(!v) return; const t=ME.tastings.find(x=>x.id===v.dataset.tview); if(!t) return;
  openG(`<div id="tvPhoto"></div><div class="n" style="font-size:22px;font-weight:700;text-align:center">${esc(t.beerId?beerName(t.beerId):t.name)}</div><div style="text-align:center;margin:6px 0">${starsHtml(t.stars,true)}</div><p style="text-align:center;color:var(--label2);margin:0">${new Date(t.t).toLocaleString("de-DE",{dateStyle:"medium",timeStyle:"short"})}</p>
   <div class="bars" style="margin-top:14px">${Object.entries(PROF).map(([k,l])=>`<div class="bar"><span>${l}</span><i><b style="width:${(t.profile[k]||0)*20}%"></b></i><span>${t.profile[k]||"–"}</span></div>`).join("")}</div>${t.note?`<p style="font-size:16px;line-height:1.5">„${esc(t.note)}“</p>`:""}
   <div class="btnrow"><button class="btn ghost" id="tvDel" style="color:var(--red)">Löschen</button><button class="btn" data-close>Fertig</button></div>`);
  if(t.photo){ const p=await photoOf(t.id); if(p) $("#tvPhoto").innerHTML=`<img class="photo" style="margin-bottom:12px" src="${p}" alt="">`; }
  $("#tvDel").onclick=()=>{ ME.tastings=ME.tastings.filter(x=>x.id!==t.id); meSave("tastings"); try{ localStorage.removeItem("bier.photo."+t.id); }catch(e){} closeG(); renderTaste(); toast("Gelöscht"); };
});
$("#newTasting").onclick=()=>openTastingForm(null);

// ----- Blindverkostung (ein Handy) -----
$("#newBlind").onclick=()=>blindSetup();
function blindSetup(){ const sel=new Set(); const cands=[...new Set([...S.beers,...allOffers().map(o=>o.beerId).filter(Boolean)])].filter(id=>beerById(id));
  const render=()=>{ $("#blindPick").innerHTML=cands.map(id=>`<button class="pill2 ${sel.has(id)?"on":""}" data-bp="${esc(id)}">${esc(beerName(id))}</button>`).join(""); $("#blindGo").textContent=`Start mit ${sel.size} Bieren`; };
  openG(`<div class="n" style="font-size:22px;font-weight:700;text-align:center">🎭 Blindverkostung</div><p style="text-align:center;color:var(--label2);margin:4px 0 12px">Jemand schenkt die Biere in nummerierte Gläser – alle anderen raten und bewerten.</p>
   <div class="formrow"><label>Biere wählen (2–8)</label><div id="blindPick"></div></div>
   <div class="formrow"><label>Wer verkostet? (Namen mit Komma)</label><input class="inp" id="blindPlayers" value="Thorben, Lisa" maxlength="120"></div>
   <div class="btnrow"><button class="btn" id="blindGo">Start</button><button class="btn ghost" data-close>Abbrechen</button></div>`);
  render(); $("#blindPick").onclick=e=>{ const b=e.target.closest("[data-bp]"); if(!b) return; const id=b.dataset.bp; sel.has(id)?sel.delete(id):sel.size<8&&sel.add(id); render(); };
  $("#blindGo").onclick=()=>{ const players=$("#blindPlayers").value.split(",").map(x=>x.trim()).filter(Boolean).slice(0,8); if(sel.size<2){ toast("Mindestens 2 Biere"); return; } if(!players.length){ toast("Wer verkostet?"); return; }
    const beers=[...sel].sort(()=>Math.random()-.5); blindReveal({beers,players,p:0,scores:{}}); };
}
function blindReveal(g){ // Zuordnung für die Person, die einschenkt
  openG(`<div class="n" style="font-size:22px;font-weight:700;text-align:center">Für die Person am Zapfhahn 🤫</div><p style="text-align:center;color:var(--label2);margin:4px 0 12px">Schenke so ein – dann Handy abgeben, ohne dass jemand guckt.</p>
   <div class="group">${g.beers.map((id,i)=>`<div class="row"><span class="rank">${i+1}</span><div class="tx"><div class="a">${esc(beerName(id))}</div></div></div>`).join("")}</div>
   <button class="btn" style="margin-top:12px" id="blindStart">Eingeschenkt – los geht's</button>`);
  $("#blindStart").onclick=()=>blindTurn(g);
}
function blindTurn(g){ const name=g.players[g.p]; const sc={};
  openG(`<div class="n" style="font-size:22px;font-weight:700;text-align:center">${esc(name)} ist dran 🍺</div><p style="text-align:center;color:var(--label2);margin:4px 0 12px">Bewerte jedes Glas und tippe, welches Bier es ist.</p>
   ${g.beers.map((_,i)=>`<div class="group" style="padding:12px 14px;margin-bottom:10px"><div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:17px">Glas ${i+1}</b><span class="stars" data-bs="${i}" style="font-size:26px">${[1,2,3,4,5].map(s=>`<button data-v="${s}" class="off">★</button>`).join("")}</span></div>
     <select class="inp" data-bg="${i}" style="margin-top:10px;font-size:16px"><option value="">Welches Bier? (Tipp)</option>${g.beers.map(id=>`<option value="${esc(id)}">${esc(beerName(id))}</option>`).join("")}</select></div>`).join("")}
   <button class="btn" id="blindNext">${g.p<g.players.length-1?"Weiter an "+esc(g.players[g.p+1]):"Auflösung 🎉"}</button>`);
  document.querySelectorAll("#gsheet [data-bs]").forEach(el=>el.onclick=e=>{ const b=e.target.closest("[data-v]"); if(!b) return; const i=+el.dataset.bs; sc[i]=sc[i]||{}; sc[i].stars=+b.dataset.v; [...el.children].forEach((x,j)=>x.classList.toggle("off",j>=sc[i].stars)); haptic(); });
  document.querySelectorAll("#gsheet [data-bg]").forEach(el=>el.onchange=()=>{ const i=+el.dataset.bg; sc[i]=sc[i]||{}; sc[i].guess=el.value; });
  $("#blindNext").onclick=()=>{ if(Object.values(sc).filter(x=>x.stars).length<g.beers.length){ toast("Bitte jedes Glas bewerten"); return; }
    g.scores[name]=sc; g.p++; if(g.p<g.players.length){ openG(`<div class="empty" style="padding:50px 10px"><div class="e">🔄</div><b>Handy an ${esc(g.players[g.p])} geben</b>Nicht spicken!</div><button class="btn" id="blindCont">Ich bin ${esc(g.players[g.p])}</button>`); $("#blindCont").onclick=()=>blindTurn(g); }
    else blindResult(g); };
}
function blindResult(g){
  const res=g.beers.map((id,i)=>{ const st=g.players.map(p=>g.scores[p][i]?.stars||0); return {id,glass:i+1,avg:st.reduce((a,b)=>a+b,0)/st.length}; }).sort((a,b)=>b.avg-a.avg);
  const guess=g.players.map(p=>({p,hits:g.beers.filter((id,i)=>g.scores[p][i]?.guess===id).length})).sort((a,b)=>b.hits-a.hits);
  const rec={t:Date.now(),beers:g.beers,players:g.players,scores:g.scores,result:res,guess}; ME.blinds.push(rec); meSave("blinds");
  showBlindResult(rec);
}
function showBlindResult(r){
  openG(`<div class="wrap" style="text-align:center"><div class="lbl">Siegerbier</div><h2 class="reveal">🏆 ${esc(beerName(r.result[0].id))}</h2><div class="lbl">Ø ${nf(r.result[0].avg,1)} Sterne · Glas ${r.result[0].glass}</div></div>
   <div class="ghead">Rangliste</div><div class="group">${r.result.map((x,i)=>`<div class="row reveal" style="animation-delay:${.15*i}s"><span class="rank ${i<3?"g"+(i+1):""}">${i+1}</span><div class="tx"><div class="a">${esc(beerName(x.id))}</div><div class="b">Glas ${x.glass} · ${starsHtml(x.avg)} ${nf(x.avg,1)}</div></div></div>`).join("")}</div>
   <div class="ghead">Beste Zunge 👅</div><div class="group">${r.guess.map(x=>`<div class="row"><div class="tx"><div class="a">${esc(x.p)}</div></div><b>${x.hits}/${r.beers.length} erkannt</b></div>`).join("")}</div>
   <div class="btnrow"><button class="btn ghost" id="blindToDiary">Ins Tagebuch</button><button class="btn" data-close>Fertig</button></div>`);
  $("#blindToDiary").onclick=()=>{ const me=r.players[0]; r.beers.forEach((id,i)=>{ const s=r.scores[me]&&r.scores[me][i]; if(s&&s.stars) ME.tastings.push({id:"t"+Date.now().toString(36)+i,t:r.t,beerId:id,name:beerName(id),stars:s.stars,profile:(INFO[id]&&INFO[id].profile)||{},note:"Blindverkostung",photo:false}); }); meSave("tastings"); toast("⭐ Bewertungen von "+me+" übernommen"); closeG(); renderTaste(); };
}
document.addEventListener("click",e=>{ const b=e.target.closest("[data-blindres]"); if(b){ const r=ME.blinds[+b.dataset.blindres]; if(r) showBlindResult(r); } });

// ----- Verkostungskasten -----
$("#newBox").onclick=()=>{
  openG(`<div class="n" style="font-size:22px;font-weight:700;text-align:center">📦 Verkostungskasten</div><p style="text-align:center;color:var(--label2);margin:4px 0 12px">Verschiedene Biere aus den aktuellen Angeboten – möglichst günstig und abwechslungsreich.</p>
   <div class="formrow"><label>Budget: <span id="bxB">40</span> €</label><input type="range" id="bxBudget" min="10" max="120" step="5" value="40" style="--p:27%"></div>
   <div class="formrow"><label>Anzahl Sorten: <span id="bxN">5</span></label><input type="range" id="bxCount" min="3" max="8" step="1" value="5" style="--p:40%"></div>
   <div id="bxOut"></div><div class="btnrow"><button class="btn" id="bxAdd">Auf den Einkaufszettel</button><button class="btn ghost" data-close>Fertig</button></div>`);
  const calc=()=>{ const B=+$("#bxBudget").value, N=+$("#bxCount").value; $("#bxB").textContent=B; $("#bxN").textContent=N;
    $("#bxBudget").style.setProperty("--p",((B-10)/110*100)+"%"); $("#bxCount").style.setProperty("--p",((N-3)/5*100)+"%");
    const seen=new Set(), styles={}; const cand=allOffers().filter(o=>o.beerId&&marketOn(o)).sort((a,b)=>a.price-b.price); const pick=[]; let sum=0;
    for(const o of cand){ if(pick.length>=N) break; if(seen.has(o.beerId)) continue; const st=(beerById(o.beerId)||{}).s; if((styles[st]||0)>=2 && cand.length>N*2) continue; if(sum+o.price>B) continue; pick.push(o); seen.add(o.beerId); styles[st]=(styles[st]||0)+1; sum+=o.price; }
    window._box=pick;
    $("#bxOut").innerHTML=pick.length?`<div class="group">${pick.map(o=>`<div class="row"><div class="tx"><div class="a">${esc(o.beer)}</div><div class="b">${esc(o.market)} · ${esc(o.size||"")}</div></div><b>${esc(eur(o.price))}</b></div>`).join("")}<div class="sum"><span>${pick.length} Sorten</span><b>${esc(eur(sum))}</b></div></div>`:`<div class="empty">Mit diesem Budget passt nichts – Budget erhöhen.</div>`; };
  $("#bxBudget").oninput=calc; $("#bxCount").oninput=calc; calc();
  $("#bxAdd").onclick=()=>{ (window._box||[]).forEach(o=>addToList(o)); closeG(); };
};

// ===== ZUHAUSE =====
$("#segHome").addEventListener("click",e=>{ const b=e.target.closest("[data-h]"); if(!b) return; homeView=b.dataset.h; $("#segHome").querySelectorAll("button").forEach(x=>x.classList.toggle("on",x===b)); renderHome(); });
function empTotal(){ const e=ME.empties; return e.crates20*3.10+e.crates24*3.42+e.glass*0.08+e.swing*0.15+e.cans*0.25; }
function renderHome(){
  const al=homeAlerts(); $("#homeAlerts").innerHTML=al.slice(0,4).map((a,i)=>`<button class="banner" style="width:100%;text-align:left" ${a.offer?`data-offer="${esc(offerKey(a.offer))}"`:""}><span class="em">${a.em}</span><span>${a.html}</span></button>`).join("");
  document.querySelectorAll("#homeAlerts [data-offer]").forEach(b=>b.onclick=()=>{ const o=allOffers().find(x=>offerKey(x)===b.dataset.offer); if(o) openDetail(o); });
  const el=$("#homeBody");
  if(homeView==="list"){
    const L=ME.list; if(!L.length){ el.innerHTML=`<div class="empty"><div class="e">🛒</div><b>Einkaufszettel ist leer</b>Öffne ein Angebot und tippe auf „＋ Einkaufszettel“.</div>`; return; }
    const groups={}; for(const x of L) (groups[x.market]=groups[x.market]||[]).push(x);
    let total=0,pf=0, html="";
    for(const [m,items] of Object.entries(groups)){ const mid=items[0].marketId; const ns=mid&&nearestStore(mid);
      html+=`<div class="ghead"><span>${esc(m)}${ns?" · "+kmTxt(ns.d):""}</span>${ns?`<a class="link" style="font-size:15px;text-transform:none" target="_blank" rel="noopener" href="https://maps.apple.com/?daddr=${ns.lat},${ns.lon}&q=${encodeURIComponent(ns.n)}&dirflg=d">Route</a>`:""}</div><div class="group">`;
      for(const x of items){ const p=packInfo(x); if(!x.done){ total+=x.price*x.qty; pf+=p.pfand*x.qty; }
        html+=`<div class="row ${x.done?"done":""}" style="--inset:56px"><button class="chk ${x.done?"on":""}" data-ldone="${esc(x.k)}">${x.done?"✓":""}</button><div class="tx"><div class="a">${esc(x.beer)}</div><div class="b">${esc(x.size)} · ${esc(eur(x.price))}${x.validTo?" · bis "+fmtDate(x.validTo):""}</div></div><div class="stepper"><button data-lq="${esc(x.k)}" data-d="-1">−</button><span>${x.qty}</span><button data-lq="${esc(x.k)}" data-d="1">＋</button></div></div>`; }
      html+=`</div>`; }
    html+=`<div class="group" style="margin-top:14px"><div class="sum"><span>Summe</span><b>${esc(eur(total))}</b></div><div class="sum" style="padding-top:0"><span style="color:var(--label2)">+ Pfand (geschätzt)</span><span>${esc(eur(pf))}</span></div>${ME.empties.remind&&empTotal()>0?`<div class="sum" style="padding-top:0"><span style="color:var(--green)">− Leergut mitnehmen</span><span style="color:var(--green)">${esc(eur(empTotal()))}</span></div>`:""}</div>
      <div class="btnrow"><button class="btn" id="lShare">Teilen</button><button class="btn ghost" id="lClear">Erledigte löschen</button></div>`;
    el.innerHTML=html;
    $("#lShare").onclick=()=>{ const txt="🛒 Bier-Einkauf\n"+Object.entries(groups).map(([m,it])=>m+":\n"+it.filter(x=>!x.done).map(x=>`• ${x.qty}× ${x.beer} (${x.size}) – ${eur(x.price)}`).join("\n")).join("\n")+`\nSumme: ${eur(total)} + Pfand`;
      openG(`<div class="n" style="font-size:22px;font-weight:700;text-align:center">Zettel teilen</div><p class="code" style="white-space:pre-wrap;margin:14px 0">${esc(txt)}</p><a class="btn" style="text-decoration:none;background:#25D366" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(txt)}">WhatsApp</a><div class="btnrow"><button class="btn ghost" id="lc2">Kopieren</button><button class="btn ghost" data-close>Fertig</button></div>`);
      $("#lc2").onclick=async()=>{ try{ await navigator.clipboard.writeText(txt); toast("📋 Kopiert"); }catch(e){ toast("Kopieren nicht möglich"); } }; };
    $("#lClear").onclick=()=>{ ME.list=ME.list.filter(x=>!x.done); meSave("list"); renderHome(); };
  } else if(homeView==="stock"){
    el.innerHTML=`<div class="group">${ME.stock.length?ME.stock.map((s,i)=>`<div class="row" style="--inset:16px"><div class="tx"><div class="a">${esc(beerName(s.id)||s.name)}</div><div class="b">${s.n<=s.min?`<span style="color:var(--red);font-weight:600">Fast leer</span> · `:""}Meldung ab ${s.min} Flaschen</div></div><div class="stepper"><button data-sq="${i}" data-d="-1">−</button><span>${s.n}</span><button data-sq="${i}" data-d="1">＋</button></div></div>`).join(""):`<div class="empty" style="padding:24px"><div class="e">🧊</div><b>Was steht im Kühlschrank?</b>Trage dein Bier ein – „Gekauft ✓“ bei einem Angebot füllt den Vorrat automatisch.</div>`}</div>
     <div class="ghead">Hinzufügen</div><div class="group" style="padding:10px 14px"><input class="inp" id="sBeer" list="sBeers" placeholder="Bier"><datalist id="sBeers">${beerOptions()}</datalist>
     <div class="btnrow"><button class="btn sm" id="sAdd20">＋ Kasten (20)</button><button class="btn sm ghost" id="sAdd6">＋ Sixpack (6)</button></div></div>
     <div class="gfoot">Tippe lange auf − um ein Bier zu entfernen. Bei Erreichen der Mindestmenge erscheint ein Hinweis – mit passendem Angebot.</div>`;
    const add=n=>{ const nm=$("#sBeer").value.trim(); if(!nm){ toast("Welches Bier?"); return; } const id=idFromName(nm)||nm; const ex=ME.stock.find(x=>x.id===id); if(ex) ex.n+=n; else ME.stock.push({id,name:nm,n,min:6}); meSave("stock"); renderHome(); };
    $("#sAdd20").onclick=()=>add(20); $("#sAdd6").onclick=()=>add(6);
  } else {
    const e=ME.empties; const rows=[["crates20","Kasten 20 × 0,5 l","3,10 €"],["crates24","Kasten 24 × 0,33 l","3,42 €"],["glass","Glasflasche (Mehrweg)","0,08 €"],["swing","Bügelflasche","0,15 €"],["cans","Dose / Einweg-PET","0,25 €"]];
    el.innerHTML=`<div class="tiles" style="grid-template-columns:1fr"><div class="tile"><b style="font-size:40px">${esc(eur(empTotal()))}</b><span>Pfand im Leergut</span></div></div>
     <div class="group">${rows.map(([k,l,v])=>`<div class="row"><div class="tx"><div class="a">${l}</div><div class="b">${v} Pfand</div></div><div class="stepper"><button data-eq="${k}" data-d="-1">−</button><span>${e[k]}</span><button data-eq="${k}" data-d="1">＋</button></div></div>`).join("")}
      <button class="row" id="eRem"><div class="tx"><div class="a">Beim Einkauf erinnern</div><div class="b">Hinweis auf dem Einkaufszettel</div></div><div class="sw ${e.remind?"on":""}"></div></button></div>
     <button class="btn ghost" style="margin-top:12px" id="eDone">Leergut abgegeben ✓</button>
     <div class="gfoot">Pfandbeträge: Mehrweg-Glas 0,08 €, Bügelflasche 0,15 €, Einweg 0,25 €, Kasten 1,50 € plus Flaschen.</div>`;
    $("#eRem").onclick=()=>{ e.remind=!e.remind; meSave("empties"); renderHome(); };
    $("#eDone").onclick=()=>{ const v=empTotal(); for(const k of ["crates20","crates24","glass","swing","cans"]) e[k]=0; meSave("empties"); renderHome(); toast("♻️ "+eur(v)+" Pfand zurück"); };
  }
}
document.addEventListener("click",e=>{
  const d=e.target.closest("[data-ldone]"); if(d){ const x=ME.list.find(y=>y.k===d.dataset.ldone); if(x){ x.done=!x.done; meSave("list"); renderHome(); haptic(); } return; }
  const q=e.target.closest("[data-lq]"); if(q){ const x=ME.list.find(y=>y.k===q.dataset.lq); if(x){ x.qty+= +q.dataset.d; if(x.qty<=0) ME.list=ME.list.filter(y=>y!==x); meSave("list"); renderHome(); } return; }
  const s=e.target.closest("[data-sq]"); if(s){ const x=ME.stock[+s.dataset.sq]; if(x){ x.n=Math.max(0,x.n+ +s.dataset.d); meSave("stock"); renderHome(); } return; }
  const em=e.target.closest("[data-eq]"); if(em){ const k=em.dataset.eq; ME.empties[k]=Math.max(0,ME.empties[k]+ +em.dataset.d); meSave("empties"); renderHome(); return; }
});
let pressT=null; document.addEventListener("pointerdown",e=>{ const s=e.target.closest('[data-sq][data-d="-1"]'); if(!s) return; pressT=setTimeout(()=>{ ME.stock.splice(+s.dataset.sq,1); meSave("stock"); renderHome(); toast("Entfernt"); },700); });
document.addEventListener("pointerup",()=>clearTimeout(pressT));

// ===== MEHR =====
const MORE=[
 ["Einstellungen",[["📍","Umkreis & Ort",()=>S.place+" · "+S.radiusKm+" km",()=>showView("radius")],["🛒","Märkte",()=>S.markets.length+" aktiv",()=>showView("markets")]]],
 ["Entdecken",[["🎪","Bierfeste & Events",()=>EVENTS.length+" Termine",()=>sub("events")],["🚚","Lieferdienste",()=>"Flaschenpost-Vergleich",()=>sub("delivery")],["🎁","Bier Wrapped",()=>"Dein Bier-Jahr",()=>sub("wrapped")],["🧠","Bier-Wissen & Quiz",()=>"Fakt der Woche",()=>sub("quiz")]]],
 ["Werkzeuge",[["🛺","Aperella-Rechner",()=>"Kästen & Fässer für Events",()=>sub("aperella")],["🏠","Home Assistant & Siri",()=>"Angebote im Smart Home",()=>sub("ha")],["ℹ️","Über & Quellen",()=>"",()=>sub("about")]]]];
function renderMore(){ $("#moreBody").innerHTML=MORE.map(([g,rows],gi)=>`<div class="ghead">${g}</div><div class="group">${rows.map((r,ri)=>`<button class="row" data-more="${gi}-${ri}" style="--inset:58px"><div class="ava" style="width:30px;height:30px;border-radius:8px;font-size:17px;background:var(--fill)">${r[0]}</div><div class="tx"><div class="a">${r[1]}</div><div class="b">${esc(r[2]())}</div></div><span class="ibtn">›</span></button>`).join("")}</div>`).join(""); }
document.addEventListener("click",e=>{ const m=e.target.closest("[data-more]"); if(!m) return; const [g,r]=m.dataset.more.split("-").map(Number); MORE[g][1][r][3](); });
function sub(name){ showView("sub"); const T={events:["Bierfeste & Events","In deiner Region"],delivery:["Lieferdienste","Liefern lassen oder hinfahren?"],wrapped:["Bier Wrapped",new Date().getFullYear()+""],quiz:["Bier-Wissen","Fakt der Woche & Quiz"],aperella:["Aperella-Rechner","Bier für Events"],ha:["Home Assistant & Siri","Angebote überall"],about:["Über Bier Radar","Quellen & Hinweise"]}[name];
  $("#subTitle").textContent=T[0]; $("#subEyebrow").textContent=T[1]; ({events:subEvents,delivery:subDelivery,wrapped:subWrapped,quiz:subQuiz,aperella:subAperella,ha:subHA,about:subAbout})[name](); }
window.sub=sub;

function subEvents(){ const today=new Date().toISOString().slice(0,10); const ev=EVENTS.filter(e=>(e.end||e.date)>=today);
  const mon=d=>new Date(d+"T12:00:00").toLocaleDateString("de-DE",{month:"short"}).replace(".","");
  $("#subBody").innerHTML=ev.length?`<div class="group">${ev.map((e,i)=>`<div class="row" style="--inset:82px;padding-top:10px;padding-bottom:10px"><div class="evdate"><span>${esc(mon(e.date))}</span><b>${esc(String(+e.date.slice(8,10)))}</b></div><div class="tx"><div class="a">${esc(e.title)}</div><div class="b">${esc([e.city,e.venue].filter(Boolean).join(" · "))}${e.desc?"<br>"+esc(e.desc):""}</div>
    <div style="margin-top:6px"><button class="pill2" data-ics="${i}">📅 In Kalender</button>${typeof e.url==="string"&&e.url.startsWith("https://")?`<a class="pill2" style="text-decoration:none;color:inherit" target="_blank" rel="noopener" href="${esc(e.url)}">Infos ↗</a>`:""}</div></div></div>`).join("")}</div><div class="gfoot">Termine aus Veranstaltungsseiten, Stand 04.12.2026 – bitte vor dem Besuch auf der Infoseite prüfen.</div>`
   :`<div class="empty"><div class="e">🎪</div><b>Keine Termine</b>Aktuell keine bekannten Bier-Events in deiner Region.</div>`;
  document.querySelectorAll("#subBody [data-ics]").forEach(b=>b.onclick=()=>saveIcs(ev[+b.dataset.ics]));
}
async function saveIcs(e){ const d=e.date.replace(/-/g,""), end=(e.end||e.date); const ed=new Date(end+"T12:00:00"); ed.setDate(ed.getDate()+1); const de=ed.toISOString().slice(0,10).replace(/-/g,"");
  const ics=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Bier Radar//DE","BEGIN:VEVENT","UID:"+d+"-"+norm(e.title)+"@bier-radar","DTSTAMP:"+new Date().toISOString().replace(/[-:]/g,"").slice(0,15)+"Z","DTSTART;VALUE=DATE:"+d,"DTEND;VALUE=DATE:"+de,"SUMMARY:🍺 "+e.title,"LOCATION:"+[e.venue,e.city].filter(Boolean).join(", "),"DESCRIPTION:"+(e.desc||"")+(e.url?"\\n"+e.url:""),"END:VEVENT","END:VCALENDAR"].join("\r\n");
  const fn="Bier-Event "+e.date+".ics";
  try{ if(window.claude){ const dl=await claude.use("downloads"); if(dl){ await dl.save({filename:fn,data:ics}); toast("📅 Kalenderdatei gespeichert"); return; } }
    const a=document.createElement("a"); a.href=URL.createObjectURL(new Blob([ics],{type:"text/calendar"})); a.download=fn; document.body.appendChild(a); a.click(); a.remove(); toast("📅 Kalenderdatei geöffnet"); }catch(err){ toast("Kalender-Export nicht möglich"); } }

function subDelivery(){ const rows=DELIV.map(s=>{ const pr=(s.prices||[]).map(x=>{ const id=BEERS.find(b=>norm(x.beer).includes(norm(b.n.split(" ")[0]))&&(/pülleken|pulleken/i.test(x.beer)?b.id==="veltins-puelleken":b.id!=="veltins-puelleken"))?.id; const best=id&&bestOfferFor(id); return {...x,id,best}; });
   return `<div class="ghead"><span>${esc(s.name)}</span></div><div class="group"><div class="row"><div class="tx"><div class="b">${s.delivers_wolfsburg?"✓ liefert nach Wolfsburg":"Wolfsburg: unklar"} · ${s.delivers_parsau===true?"✓ Parsau":s.delivers_parsau===false?"✗ Parsau":"Parsau: bitte PLZ prüfen"}${s.fee?"<br>Liefergebühr: "+esc(String(s.fee)):""}${s.min_order?"<br>Mindestbestellwert: "+esc(String(s.min_order)):""}</div></div></div>
     ${pr.map(x=>`<div class="row"><div class="tx"><div class="a">${esc(x.beer)}</div><div class="b">${esc(x.size||"")}</div></div><div style="text-align:right"><b>${esc(eur(x.price))}</b>${x.best&&packInfo(x.best).crate?`<div style="font-size:12px;color:${x.best.price<x.price?"var(--green)":"var(--label2)"}">${x.best.price<x.price?"Angebot "+esc(eur(x.best.price))+" bei "+esc(x.best.market):""}</div>`:""}</div></div>`).join("")}
     ${typeof s.url==="string"&&s.url.startsWith("https://")?`<a class="row link" style="text-decoration:none" target="_blank" rel="noopener" href="${esc(s.url)}">Zur Website ↗</a>`:""}</div>`; }).join("");
  $("#subBody").innerHTML=(rows||`<div class="empty">Keine Daten</div>`)+`<div class="gfoot">Lieferpreise recherchiert am 04.12.2026, ohne Gewähr. Grün = im Supermarkt-Angebot günstiger.</div>`; }

function subWrapped(){ const P=ME.purchases, T=ME.tastings; const saved=P.reduce((a,p)=>a+(p.regular&&p.regular>p.price?p.regular-p.price:0),0), liters=P.reduce((a,p)=>a+(p.liters||0),0);
  const cnt=(arr,f)=>{ const m={}; arr.forEach(x=>{ const k=f(x); if(k) m[k]=(m[k]||0)+1; }); return Object.entries(m).sort((a,b)=>b[1]-a[1])[0]; };
  const fm=cnt(P,p=>p.market), fb=cnt([...P.map(p=>p.beerId),...T.map(t=>t.beerId)],x=>x);
  const top=T.length?Object.entries(T.reduce((m,t)=>{ const k=t.beerId||t.name; (m[k]=m[k]||[]).push(t.stars); return m; },{})).map(([k,a])=>[k,a.reduce((x,y)=>x+y,0)/a.length]).sort((a,b)=>b[1]-a[1])[0]:null;
  const empty=!P.length&&!T.length;
  $("#subBody").innerHTML=`<div class="wrap"><div class="lbl">Dein Bier-Jahr ${new Date().getFullYear()}</div><h2>${empty?"Es geht los! 🍻":"Prost auf ein starkes Jahr!"}</h2>
    <div class="big">${esc(eur(saved))}</div><div class="lbl">mit Angeboten gespart</div>
    <div class="tiles" style="margin:0"><div class="tile" style="background:rgba(255,255,255,.15);color:#fff"><b>${nf(liters,0)} l</b><span style="color:#fff;opacity:.8">gekauft</span></div><div class="tile" style="background:rgba(255,255,255,.15);color:#fff"><b>${T.length}</b><span style="color:#fff;opacity:.8">Verkostungen</span></div><div class="tile" style="background:rgba(255,255,255,.15);color:#fff"><b>${P.length}</b><span style="color:#fff;opacity:.8">Einkäufe</span></div></div></div>
   <div class="group">${[["🏆 Top-Bewertung",top?beerName(top[0])+" · "+nf(top[1],1)+" ★":"–"],["❤️ Meistgekauft/-verkostet",fb?beerName(fb[0]):"–"],["🛒 Lieblingsmarkt",fm?fm[0]:"–"]].map(([a,v])=>`<div class="row"><div class="tx"><div class="a">${a}</div></div><b style="text-align:right">${esc(v)}</b></div>`).join("")}</div>
   <div class="gfoot">${empty?"Tippe bei Angeboten auf „Gekauft ✓“ und verkoste fleißig – am Jahresende ist dein Rückblick voll.":"Zählt alles, was du mit „Gekauft ✓“ eingetragen und verkostet hast."}</div>`; }

const FACTS=["Das bayerische Reinheitsgebot von 1516 erlaubte nur Wasser, Gerste und Hopfen – Hefe kam erst später dazu, weil man ihre Rolle noch nicht kannte.","„Pülleken“ kommt aus dem Westfälisch-Plattdeutschen und heißt so viel wie „Fläschchen“ – gemeint ist die kurze, bauchige 0,33-l-Flasche.","Ein Weißbier muss in Deutschland mindestens zur Hälfte aus Weizenmalz gebraut sein.","Bockbier ist ein Starkbier: Es braucht mindestens 16 % Stammwürze.","Faustregel: Alkoholgehalt ≈ Stammwürze geteilt durch 2,5. Aus 11,5 °P werden also rund 4,6 % vol.","Pils ist nach der Stadt Pilsen benannt, wo der Braumeister Josef Groll 1842 das erste Pilsner braute.","Kölsch ist geschützt: Nur Brauereien aus Köln und Umgebung dürfen ihr Bier so nennen (Kölsch-Konvention).","Mehrwegpfand: 0,08 € pro Glasflasche, 0,15 € pro Bügelflasche, 1,50 € für den Kasten. Dosen und Einweg-PET kosten 0,25 €.","Pils schmeckt am besten bei 6–8 °C – zu kalt, und das Hopfenaroma geht verloren.","Die bauchige „NRW-Flasche“ ist die klassische 0,5-l-Mehrwegflasche, die sich viele Brauereien teilen."];
const QUIZ=[["Wie viel Pfand gibt es für eine normale Mehrweg-Glasflasche?",["0,08 €","0,15 €","0,25 €"],0],["Welche Zutat stand 1516 NICHT im Reinheitsgebot?",["Hopfen","Hefe","Gerste"],1],["Wonach ist das Pils benannt?",["Einem Braumeister","Der Stadt Pilsen","Einer Hopfensorte"],1],["Mindestens wie viel Weizenmalz braucht ein Weißbier?",["25 %","50 %","75 %"],1],["Was bedeutet „Pülleken“?",["Fläschchen","Bierdeckel","Zapfhahn"],0],["Wie viel Stammwürze braucht ein Bockbier mindestens?",["12 %","14 %","16 %"],2],["Ideale Trinktemperatur für Pils?",["2–4 °C","6–8 °C","12–14 °C"],1],["Wie hoch ist das Pfand für eine Dose?",["0,08 €","0,15 €","0,25 €"],2]];
function weekNo(){ const d=new Date(); const j=new Date(d.getFullYear(),0,1); return Math.ceil(((d-j)/864e5+j.getDay()+1)/7); }
function subQuiz(){ let qi=0,score=0; const fact=FACTS[weekNo()%FACTS.length];
  const render=()=>{ if(qi>=QUIZ.length){ $("#quizBox").innerHTML=`<div class="empty"><div class="e">${score>=6?"🏆":score>=4?"🍺":"🙈"}</div><b>${score} von ${QUIZ.length} richtig</b>${score>=6?"Bier-Sommelier!":score>=4?"Solide Kenntnisse!":"Nächste Runde wird besser."}</div><button class="btn" id="qAgain">Nochmal</button>`; $("#qAgain").onclick=()=>{ qi=0; score=0; render(); }; return; }
    const [q,opts,ok]=QUIZ[qi]; $("#quizBox").innerHTML=`<div class="gfoot" style="margin:0 2px 6px">Frage ${qi+1} von ${QUIZ.length}</div><div style="font-size:20px;font-weight:700;margin:0 2px 8px">${esc(q)}</div>${opts.map((o,i)=>`<button class="quizopt" data-qa="${i}">${esc(o)}</button>`).join("")}`;
    document.querySelectorAll("[data-qa]").forEach(b=>b.onclick=()=>{ const i=+b.dataset.qa; document.querySelectorAll("[data-qa]").forEach((x,j)=>{ x.disabled=true; if(j===ok) x.classList.add("ok"); else if(j===i) x.classList.add("no"); }); if(i===ok){ score++; haptic(); } setTimeout(()=>{ qi++; render(); },900); }); };
  $("#subBody").innerHTML=`<div class="banner"><span class="em">💡</span><span><b>Fakt der Woche:</b> ${esc(fact)}</span></div><div class="ghead">Quiz</div><div class="group" style="padding:14px" id="quizBox"></div>`; render(); }

function subAperella(){ $("#subBody").innerHTML=`<div class="group" style="padding:6px 14px 14px">
   <div class="formrow"><label>Gäste: <span id="apG">60</span></label><input type="range" id="apGuests" min="10" max="300" step="5" value="60"></div>
   <div class="formrow"><label>Dauer: <span id="apH">5</span> Stunden</label><input type="range" id="apHours" min="1" max="12" step="1" value="5"></div>
   <div class="formrow"><label>Bier pro Person & Stunde: <span id="apL">0,30</span> l</label><input type="range" id="apLph" min="0.1" max="0.6" step="0.05" value="0.3"></div>
   <div class="formrow"><label>Anteil Biertrinker: <span id="apS">70</span> %</label><input type="range" id="apShare" min="10" max="100" step="5" value="70"></div></div>
   <div id="apOut"></div><div class="gfoot">Faustwerte für Planung – lieber einen Kasten Reserve einplanen. Fasspfand variiert je nach Händler.</div>`;
  const calc=()=>{ const g=+$("#apGuests").value,h=+$("#apHours").value,l=+$("#apLph").value,s=+$("#apShare").value; ["apGuests","apHours","apLph","apShare"].forEach(id=>{ const r=$("#"+id); r.style.setProperty("--p",((r.value-r.min)/(r.max-r.min)*100)+"%"); });
    $("#apG").textContent=g; $("#apH").textContent=h; $("#apL").textContent=nf(l,2); $("#apS").textContent=s;
    const L=g*h*l*s/100; const crates=Math.ceil(L/10), k30=Math.ceil(L/30), k50=Math.ceil(L/50);
    const cheapest=allOffers().filter(o=>packInfo(o).crate&&marketOn(o)).sort((a,b)=>perLiter(a)-perLiter(b))[0];
    $("#apOut").innerHTML=`<div class="tiles"><div class="tile"><b>${nf(L,0)} l</b><span>Bier gesamt</span></div><div class="tile"><b>${crates}</b><span>Kästen à 20 × 0,5</span></div><div class="tile"><b>${k50}×50 l</b><span>oder ${k30}× 30-l-Fass</span></div></div>
     ${cheapest?`<div class="banner"><span class="em">💶</span><span>Mit dem günstigsten Kasten-Angebot (<b>${esc(cheapest.beer)}</b>, ${esc(eur(perLiter(cheapest)))}/l bei ${esc(cheapest.market)}) ca. <b>${esc(eur(crates*cheapest.price))}</b> + ${esc(eur(crates*3.10))} Pfand.</span></div>`:""}`; };
  document.querySelectorAll("#subBody input[type=range]").forEach(r=>r.oninput=calc); calc(); }

function subHA(){ const RAW="https://raw.githubusercontent.com/thorbendootz-code/bier-ist-im-angebot/main/offers.json";
  const yaml=`# configuration.yaml\nsensor:\n  - platform: rest\n    name: Bier Radar\n    resource: ${RAW}\n    scan_interval: 21600\n    value_template: "{{ value_json['items'] | length }}"\n    unit_of_measurement: Angebote\n    json_attributes:\n      - week\n      - checkedAt\n      - items`;
  const card=`type: markdown\ntitle: 🍺 Bier Radar\ncontent: >\n  **{{ state_attr('sensor.bier_radar','week') }}**\n  {% for o in (state_attr('sensor.bier_radar','items') or [])\n     | sort(attribute='price') %}{% if loop.index <= 6 %}\n  - {{ o.beer }} – **{{ '%.2f' | format(o.price) }} €** bei {{ o.market }}\n  {% endif %}{% endfor %}`;
  const auto=`# Benachrichtigung, wenn Pülleken im Angebot ist\nautomation:\n  - alias: Bier Radar – Pülleken\n    trigger:\n      - platform: state\n        entity_id: sensor.bier_radar\n        attribute: checkedAt\n    condition:\n      - "{{ (state_attr('sensor.bier_radar','items') or [])\n           | selectattr('beerId','equalto','veltins-puelleken')\n           | list | count > 0 }}"\n    action:\n      - service: notify.notify\n        data:\n          title: 🍺 Bier Radar\n          message: Pülleken ist im Angebot!`;
  const block=(t,c,id)=>`<div class="ghead"><span>${t}</span><button data-copy="${id}">Kopieren</button></div><pre class="code" id="${id}">${esc(c)}</pre>`;
  $("#subBody").innerHTML=`<div class="banner"><span class="em">🏠</span><span>Dein Home Assistant liest die Montags-Angebote direkt von GitHub – ohne Konto, alle 6 Stunden.</span></div>
   ${block("1 · Sensor",yaml,"haY")}${block("2 · Dashboard-Karte",card,"haC")}${block("3 · Automation (optional)",auto,"haA")}
   <div class="ghead">Siri-Kurzbefehl „Bier Radar“</div><div class="group" style="padding:12px 16px;line-height:1.6;font-size:15px">
   1. Kurzbefehle-App → <b>＋</b> → „Inhalte von URL abrufen“ mit<br><span class="code" style="display:block;white-space:normal;word-break:break-all;margin:6px 0">${esc(RAW)}</span>
   2. „Wörterbuchwert abrufen“ → Schlüssel <b>items</b><br>3. „Objekte aus Liste abrufen“ → die ersten 3<br>4. „Wiederholen mit jedem“ → Text: <b>Wiederholungsobjekt.beer für Wiederholungsobjekt.price Euro bei Wiederholungsobjekt.market</b><br>5. „Sprechen“ → Text der Wiederholungsergebnisse<br>6. Kurzbefehl „Bier Radar“ nennen → <b>„Hey Siri, Bier Radar“</b>. Über „Zum Home-Bildschirm“ hast du ihn auch als Symbol.</div>`;
  document.querySelectorAll("[data-copy]").forEach(b=>b.onclick=async()=>{ try{ await navigator.clipboard.writeText($("#"+b.dataset.copy).textContent); toast("📋 Kopiert"); }catch(e){ toast("Kopieren nicht möglich"); } }); }

function subAbout(){ $("#subBody").innerHTML=`<div class="group">${[["Angebote","Prospekte der Händler (kaufDA, marktguru, meinprospekt u. a.), wöchentlich montags geprüft"],["Filialen & Orte","© OpenStreetMap-Mitwirkende (Nominatim, Overpass)"],["Bier-Steckbriefe","Recherche mit Websuche, Stand 04.12.2026 – Quelle je Bier im Steckbrief"],["Regionale Brauereien","Recherche + OpenStreetMap, 140 Brauereien"],["Produktfotos","Gerendert mit OpenAI, Farben nach Markenrecherche – ohne Logos"],["Pfand","Gesetzliche Pfandbeträge, Kastenpfand üblich 1,50 €"]].map(([a,v])=>`<div class="row" style="align-items:flex-start;padding-top:10px;padding-bottom:10px"><div class="tx" style="padding:0"><div class="a">${a}</div><div class="b">${v}</div></div></div>`).join("")}</div>
  <div class="gfoot">Alle Angaben ohne Gewähr. Preise zzgl. Pfand, regional abweichend. Bitte verantwortungsvoll genießen. 🍻</div>`; }

// ---------- Hook: Biere-Liste Info-Knopf ----------
document.addEventListener("click",e=>{ const i=e.target.closest("[data-info]"); if(i){ e.stopPropagation(); e.preventDefault(); openBeerInfo(i.dataset.info); } },true);
// Bei Ortswechsel Region neu
const _origRadius=window.renderRadius; setInterval(()=>{ const k=(S.lat||"")+","+(S.lon||""); if(k!==window._lastRegKey){ window._lastRegKey=k; renderRegion(); } },3000);
}
