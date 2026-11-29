import {db} from "./firebase.js";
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
const oldExample="Opening Scripture ()\nAnnouncements & Prayer Request\nOffering\nCall to Worship ()\nCongregational Singing (book)\n59 Amazing Grace\n123 Holy, Holy, Holy\n99 Trust and Obey\nSpecial\nSermon\nHymn of Invitation\n111 Near the Cross\nClosing Scripture";
function parseOrder(order){
 const values={songs:[]};let current="",recognized=0,unknown=[];
 for(const raw of String(order||"").split("\n")){
  const line=raw.trim();if(!line)continue;
  const field=worshipFields.find(([,label])=>line===label||line.startsWith(label+" — ")||line.startsWith(label+": ")||line.startsWith(label+" ("));
  if(field){const [key,label]=field;current=key;recognized++;const tail=line.slice(label.length).trim().replace(/^[:—]\s*/,"").replace(/^\((.*)\)$/,"$1");if(tail&&!(key==="songs"&&tail.toLowerCase()==="book")){if(key==="songs")values.songs.push(tail);else values[key]=tail;}continue;}
  if(current==="songs")values.songs.push(line);else if(current==="invitation"&&!values.invitation)values.invitation=line;else unknown.push(line);
 }
 return {values,legacy:!!order&&(recognized!==worshipFields.length||unknown.length>0)};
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
let stop=null,root=null,admin=false,latest=null,saving=false,dirty=false,session=0;
const upcoming=()=>{const p=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());const d=new Date(p+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+(7-d.getUTCDay())%7);return d.toISOString().slice(0,10);};
const item=(label,value)=>value?'<section class="bulletin-part"><h2>'+label+'</h2><div class="bulletin-lines">'+escapeHTML(value).replace(/\n/g,"<br>")+'</div></section>':"";
function draw(){
 if(!root)return;
 const data=latest;
 root.innerHTML='<div class="bulletin-head"><span class="eyebrow">Worship together</span><h1>Sunday Bulletin</h1><p class="muted">The weekly order of worship, Scripture, and church announcements.</p></div>'+
 (!data||(!data.published&&!admin)?'<article class="card"><p>The bulletin has not been published yet. Check back before the next service.</p></article>':
 '<article class="card bulletin-paper" id="printBulletin"><h1 class="bulletin-print-title">Providence Missionary Baptist Church</h1><p class="eyebrow">'+escapeHTML(data.date||"Sunday Worship")+'</p>'+
 '<h2 class="bulletin-theme">'+escapeHTML(data.theme||"Worship Service")+'</h2>'+
 item("Scripture Reading",data.scripture)+item("Order of Service",data.order)+
 item("Announcements",data.announcements)+item("Sermon Notes",data.notes)+'</article>')+
 (admin?'<button type="button" class="button outline bulletin-print" id="printBulletinButton">Print bulletin</button><details class="card bulletin-editor" open><summary>Edit current bulletin</summary><form id="bulletinForm" class="stack">'+
 '<label>Service date<input class="field" type="date" name="date" value="'+escapeHTML(data?.date||upcoming())+'" required></label>'+
 '<label>Service theme / title<input class="field" name="theme" maxlength="120" value="'+escapeHTML(data?.theme||"")+'" placeholder="Sunday Worship"></label>'+
 '<label>Scripture reading<textarea class="field" name="scripture" rows="2" maxlength="1000"></textarea></label>'+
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
 root.querySelector("#printBulletinButton").onclick=()=>{const record=readRecord(form);const paper=document.createElement("article");paper.className="bulletin-print-only";paper.innerHTML="<h1>Providence Missionary Baptist Church</h1><p>"+escapeHTML(record.date)+"</p><h2>"+escapeHTML(record.theme||"Sunday Worship")+"</h2>"+item("Scripture Reading",record.scripture)+item("Order of Service",record.order)+item("Announcements",record.announcements)+item("Sermon Notes",record.notes);document.querySelectorAll(".bulletin-print-only").forEach(el=>el.remove());document.body.append(paper);window.addEventListener("afterprint",()=>paper.remove(),{once:true});window.print();};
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
 if(marker!==session)return;latest=record;dirty=false;saving=false;draw();root.querySelector("#bulletinStatus").textContent="Bulletin saved and published."; }catch(err){if(marker===session)status.textContent="Could not save: "+(err?.code||"check access and Firestore rules");}
 finally{if(marker===session){saving=false;submit.disabled=false;}}
}
export function mountBulletin(target,isAdmin){
 unmountBulletin();root=target;admin=!!isAdmin;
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
export function unmountBulletin(){session++;saving=false;dirty=false;if(stop){stop();stop=null;}root=null;latest=null;admin=false;}
