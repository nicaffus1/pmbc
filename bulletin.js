import {db} from "./firebase.js";
import {loadRoster} from "./church-schedule.js";
import {collection,doc,query,where,onSnapshot,setDoc,serverTimestamp} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
const escapeHTML=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
// Structured editor serializes to the existing order-of-service text field.
const worshipFields=[
 ["opening","Opening Scripture","Scripture reference"],
 ["announcements","Announcements & Prayer Request",null],
 ["offering","Offering",null],
 ["call","Call to Worship","Scripture reference"],
 ["songs","Congregational Singing","Hymn number and title"],
 ["special","Special","Song or person (optional)"],
 ["sermon","Sermon","Title or Scripture (optional)"],
 ["invitation","Hymn of Invitation","Hymn number and title"],
 ["closing","Closing Scripture","Scripture reference"]
];
function parseOrder(order){
 const values={songs:[]};let current="",recognized=new Set(),unknown=[];
 for(const raw of String(order||"").split("\n")){
  const line=raw.trim();if(!line)continue;
  const normalized=line.toLowerCase().replace(/&/g," ").replace(/\s+/g," ");
  const field=worshipFields.find(([key,label])=>{
   const prefix=label.toLowerCase().replace(/&/g," ").replace(/\s+/g," ");
   return normalized===prefix||normalized.startsWith(prefix+" —")||normalized.startsWith(prefix+":")||normalized.startsWith(prefix+" (");
  });
  if(field){const [key,label]=field;current=key;recognized.add(key);
   const prefix=key==="announcements"?/^announcements\s*(?:&\s*)?prayer request/i:new RegExp("^"+label,"i");
   const tail=line.replace(prefix,"").trim().replace(/^[:—]\s*/,"").replace(/^\((.*)\)$/,"$1").trim();
   if(tail&&!(key==="songs"&&tail.toLowerCase()==="book")){if(key==="songs")values.songs.push(tail);else values[key]=tail;}continue;
  }
  if(current==="songs")values.songs.push(line);else if(current==="invitation"&&!values.invitation)values.invitation=line;else unknown.push(line);
 }
 return {values,legacy:!!order&&(recognized.size!==worshipFields.length||unknown.length>0)};
}
function worshipDisplay(order){
 if(!order)return "";
 const {values,legacy}=parseOrder(order);
 if(legacy)return item("Order of Service",order,"bulletin-order");
 return '<section class="bulletin-part bulletin-order"><h3 class="bulletin-section-title">Order of Service</h3><div class="worship-display">'+worshipFields.map(([key,label])=>{
  const value=key==="songs"?values.songs:values[key];
  return '<div class="worship-display-row"><h4 class="worship-item-title">'+escapeHTML(label)+'</h4>'+(key==="songs"?(value.length?'<ul>'+value.map(song=>'<li>'+escapeHTML(song)+'</li>').join("")+'</ul>':""):(value?'<span>'+escapeHTML(value)+'</span>':""))+'</div>';
 }).join("")+'</div></section>';
}
const input=(key,placeholder,value="")=>'<input class="field" name="worship_'+key+'" maxlength="160" placeholder="'+escapeHTML(placeholder)+'" value="'+escapeHTML(value)+'">';
function songRow(value=""){return '<div class="bulletin-song-row">'+input("song","Hymn number and title",value)+'<button type="button" class="button outline" data-remove-song aria-label="Remove hymn">−</button></div>';}
function structuredEditor(order){
 const {values,legacy}=parseOrder(order);
 return '<fieldset class="bulletin-fields"><legend>Order of worship</legend><p class="section-note">Edit the individual fields below. The service headings stay in place.</p>'+
 worshipFields.map(([key,label,placeholder])=>key==="songs"?'<div class="bulletin-slot"><strong>'+label+' (Book)</strong><div id="bulletinSongs">'+(values.songs.length?values.songs:["","",""]).map(songRow).join("")+'</div><button type="button" class="button outline" id="addBulletinSong">+ Add hymn</button></div>':placeholder?'<label class="bulletin-slot">'+label+input(key,placeholder,values[key]||"")+'</label>':'<div class="bulletin-fixed">'+label+'</div>').join("")+
 '<button type="button" class="button outline" id="clearBulletinFields">Clear worship fields</button>'+
 (legacy?'<details class="bulletin-legacy"><summary>Previous custom order (optional)</summary><label>Previous order<textarea class="field" name="legacyOrder" rows="8" maxlength="2500">'+escapeHTML(order)+'</textarea></label><label><input type="checkbox" name="useLegacy"> Keep original custom order instead of replacing it</label></details>':'')+'</fieldset>';
}
function orderFromForm(form){
 if(form.elements.namedItem("useLegacy")?.checked)return form.elements.namedItem("legacyOrder").value.trim();
 return worshipFields.flatMap(([key,label,placeholder])=>{
  if(key==="songs")return [label+" (Book)",...Array.from(form.querySelectorAll('[name="worship_song"]'),el=>el.value.trim()).filter(Boolean)];
  const value=placeholder?form.elements.namedItem("worship_"+key)?.value.trim():"";
  return [label+(value?" — "+value:"")];
 }).join("\n");
}
function readRecord(form){
 const record={};for(const f of fields)record[f]=f==="order"?orderFromForm(form):String(form.elements.namedItem(f).value||"").trim();
 record.published=true;return record;
}
const fields=["date","theme","scripture","order","announcements","notes"];
let stop=null,root=null,admin=false,member=false,latest=null,saving=false,dirty=false,session=0;
const upcoming=()=>{const p=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());const d=new Date(p+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+(7-d.getUTCDay())%7);return d.toISOString().slice(0,10);};
const item=(label,value,extra="")=>value?'<section class="bulletin-part '+extra+'"><h3 class="bulletin-section-title">'+label+'</h3><div class="bulletin-lines">'+escapeHTML(value).replace(/\n/g,"<br>")+'</div></section>':"";
function draw(){
 if(!root)return;
 const data=latest;
 root.innerHTML='<div class="bulletin-head"><span class="eyebrow">Worship together</span><h1>Sunday Bulletin</h1><p class="muted">The weekly order of worship, Scripture, and church announcements.</p></div>'+
 (!data||(!data.published&&!admin)?'<article class="card"><p>The bulletin has not been published yet. Check back before the next service.</p></article>':
 '<article class="card bulletin-paper" id="printBulletin"><p class="bulletin-print-title">Providence Missionary Baptist Church</p><p class="eyebrow">'+escapeHTML(data.date||"Sunday Worship")+'</p>'+
 '<h2 class="bulletin-theme">'+escapeHTML(data.theme||"Worship Service")+'</h2>'+
 item("Scripture Reading",data.scripture)+worshipDisplay(data.order)+
 item("Announcements",data.announcements)+item("Sermon Notes",data.notes)+'</article>')+
 (admin?'<button type="button" class="button outline bulletin-print" id="printBulletinButton">Print bulletin</button><details class="card bulletin-editor" open><summary>Edit current bulletin</summary><form id="bulletinForm" class="stack">'+
 '<label>Service date<input class="field" type="date" name="date" value="'+escapeHTML(data?.date||upcoming())+'" required></label>'+
 '<label>Service theme / title<input class="field" name="theme" maxlength="120" value="'+escapeHTML(data?.theme||"")+'" placeholder="Sunday Worship"></label>'+
 '<label>Scripture reading<textarea class="field" name="scripture" rows="2" maxlength="1000"></textarea></label>'+
 (member?'<section class="workflow-roster-import"><button type="button" class="button outline" id="importWorshipRoster">Load worship roster for selected Sunday</button><div id="bulletinRosterPreview" aria-live="polite"></div><p class="section-note">Review names before inserting. Existing Scripture and hymn fields are never replaced automatically.</p></section>':"")+
 structuredEditor(data?.order||"")+
 '<label>Announcements<textarea class="field" name="announcements" rows="5" maxlength="2500"></textarea></label>'+
 '<label>Sermon notes<textarea class="field" name="notes" rows="5" maxlength="2500"></textarea></label>'+
 '<p class="section-note">Saving replaces the current bulletin immediately for everyone. Change the service date for next Sunday.</p>'+
 '<button class="button" type="submit">Save &amp; Publish Bulletin</button><p class="section-note" id="bulletinStatus" role="status"></p></form></details>':"");
 const form=root.querySelector("#bulletinForm");if(!form)return;
 for(const f of ["scripture","announcements","notes"])form.elements.namedItem(f).value=data?.[f]||"";
 form.addEventListener("input",()=>{dirty=true;});
 form.addEventListener("change",()=>{dirty=true;});
 const songs=form.querySelector("#bulletinSongs");
 form.querySelector("#addBulletinSong").onclick=()=>{if(songs.children.length>=10)return;dirty=true;songs.insertAdjacentHTML("beforeend",songRow());songs.lastElementChild.querySelector("input").focus();};
 songs.addEventListener("click",e=>{const b=e.target.closest("[data-remove-song]");if(b){dirty=true;b.closest(".bulletin-song-row").remove();}});
 form.querySelector("#clearBulletinFields").onclick=()=>{if(!confirm("Clear the worship fields for a new service? Announcements and notes will remain."))return;dirty=true;for(const el of form.querySelectorAll('[name^="worship_"]'))el.value="";songs.innerHTML=songRow()+songRow()+songRow();const legacy=form.elements.namedItem("useLegacy");if(legacy)legacy.checked=false;form.elements.namedItem("date").value=upcoming();};
 root.querySelector("#printBulletinButton").onclick=()=>{const record=readRecord(form);const paper=document.createElement("article");paper.className="bulletin-print-only";paper.innerHTML="<h1>Providence Missionary Baptist Church</h1><p>"+escapeHTML(record.date)+"</p><h2>"+escapeHTML(record.theme||"Sunday Worship")+"</h2>"+item("Scripture Reading",record.scripture)+worshipDisplay(record.order)+item("Announcements",record.announcements)+item("Sermon Notes",record.notes);document.querySelectorAll(".bulletin-print-only").forEach(el=>el.remove());document.body.append(paper);window.addEventListener("afterprint",()=>paper.remove(),{once:true});window.print();};
 const importer=form.querySelector("#importWorshipRoster");if(importer)importer.onclick=async()=>{const preview=form.querySelector("#bulletinRosterPreview"),date=form.elements.namedItem("date").value;importer.disabled=true;preview.textContent="Loading roster…";try{const rows=await loadRoster(date);if(!form.isConnected)return;if(form.elements.namedItem("date").value!==date){preview.textContent="Date changed. Load the roster again.";return;}preview.replaceChildren();const heading=document.createElement("strong");heading.textContent="Worship assignments for "+date;preview.append(heading);const list=document.createElement("ul");for(const r of rows.filter(v=>v.group==="worship")){const li=document.createElement("li");li.textContent=r.label+": "+(r.assignment?.name||"Unfilled");list.append(li);}preview.append(list);const b=document.createElement("button");b.type="button";b.className="button outline";b.textContent="Fill empty Special Music field";b.onclick=()=>{if(form.elements.namedItem("date").value!==date){preview.textContent="Date changed. Load the roster again.";return;}const field=form.elements.namedItem("worship_special"),name=rows.find(r=>r.id==="special")?.assignment?.name;if(!name){b.textContent="No Special Music assignment";return;}if(field.value.trim()){b.textContent="Existing entry kept";return;}field.value=name.slice(0,160);dirty=true;b.textContent="Special Music inserted";};preview.append(b);const append=document.createElement("button");append.type="button";append.className="button outline";append.textContent="Add worship assignments to announcements";append.onclick=()=>{if(form.elements.namedItem("date").value!==date){preview.textContent="Date changed. Load the roster again.";return;}const f=form.elements.namedItem("announcements"),block="Worship assignments — "+date+"\n"+rows.filter(r=>r.group==="worship"&&r.assignment?.name).map(r=>r.label+": "+r.assignment.name).join("\n");if(f.value.includes(block)){append.textContent="Already included";return;}const value=[f.value.trim(),block].filter(Boolean).join("\n\n");if(value.length>2500){append.textContent="Announcements too long";return;}if(!confirm("Add assigned volunteer names to the publicly published bulletin when you save?"))return;f.value=value;dirty=true;append.textContent="Assignments added";};preview.append(append);}catch(e){preview.textContent=e.message||"Unable to load roster.";}finally{importer.disabled=false;}};
 form.addEventListener("submit",save);
}
async function save(e){
 e.preventDefault();if(!admin||saving)return;
 const form=e.currentTarget,submit=form.querySelector('button[type="submit"]'),status=form.querySelector("#bulletinStatus");
 const record=readRecord(form);
 if(record.order.length>2500){status.textContent="The order of worship is too long. Please shorten it.";return;}
 if(!/^\d{4}-\d{2}-\d{2}$/.test(record.date)){status.textContent="Choose a service date.";return;}
 const marker=session;saving=true;submit.disabled=true;status.textContent="Saving…";
 try{await setDoc(doc(db,"churchBulletins","current"),{...record,updatedAt:serverTimestamp()});
 if(marker!==session)return;latest=record;dirty=false;saving=false;draw();root.querySelector("#bulletinStatus").textContent="Bulletin saved and published.";root.querySelector("#printBulletin")?.scrollIntoView({behavior:"smooth",block:"start"}); }catch(err){if(marker===session)status.textContent="Could not save: "+(err?.code||"check access and Firestore rules");}
 finally{if(marker===session){saving=false;submit.disabled=false;}}
}
export function mountBulletin(target,isAdmin,isMember=false){
 unmountBulletin();root=target;admin=!!isAdmin;member=!!isMember;
 root.innerHTML='<p class="muted">Loading bulletin…</p>';
 const source=admin?doc(db,"churchBulletins","current"):query(collection(db,"churchBulletins"),where("published","==",true));
 const marker=session;
 stop=onSnapshot(source,snap=>{
  if(marker!==session||saving||(admin&&dirty))return;
  latest=admin?(snap.exists()?snap.data():null):(snap.docs.find(d=>d.id==="current")?.data()||null);
  draw();
 },err=>{
  if(marker===session&&root&&!dirty)root.innerHTML='<p class="error">Unable to load the bulletin ('+escapeHTML(err?.code||"connection error")+').</p>';
 });
}
export function unmountBulletin(){session++;saving=false;dirty=false;if(stop){stop();stop=null;}root=null;latest=null;admin=false;member=false;}
