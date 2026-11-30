import { auth, db } from "./firebase.js";
import { rosterDefinitions, preferenceGroups, nextService } from "./sunday-roster.js?v=101";
import { sendPhonePush } from "./notifications.js?v=members1";
import { collection, doc, getDocs, setDoc, addDoc, writeBatch, serverTimestamp, query, where, runTransaction } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const pagePermissions=[["prayer","Prayer & Answered Prayers"],["missions","Missions"],["studies","Bible Study & Discipleship"],["bulletin","Sunday Bulletin"],["sermons","Sermons"],["groups","Ministry Groups"],["hymns","Digital Hymnal"]];
function option(value, label) { return new Option(label, value); }

export async function mountMembers(root) {
 const feedback = root.querySelector("[role=status]");
 const controls = root.querySelector("fieldset");
 const member = root.querySelector("#member-choice");
 const group = root.querySelector("#group-choice");
 const picker = root.querySelector("#group-members");
 const form = root.querySelector("#compose-member");
 const name = root.querySelector("#group-name");
 let members, groups, preferences=new Map(), approvals=new Map(), roles=[];
 const substituteBox=root.querySelector("#substitute-permission-options");
 const pendingFor=id=>roles.filter(r=>(preferences.get(id)||[]).includes(r.id)&&!(approvals.get(r.id)||[]).includes(id));
 function drawSubstitutes(){const id=member.value;substituteBox.replaceChildren();for(const [group,label] of preferenceGroups){const entries=roles.filter(r=>r.group===group);if(!entries.length)continue;const h=document.createElement("h3");h.textContent=label;substituteBox.append(h);for(const r of entries){const row=document.createElement("label"),box=document.createElement("input"),span=document.createElement("span");box.type="checkbox";box.value=r.id;box.checked=(approvals.get(r.id)||[]).includes(id);box.disabled=!members?.has(id);span.textContent=r.label; if((preferences.get(id)||[]).includes(r.id)&&!box.checked){const small=document.createElement("small");small.textContent=" · Requested";span.append(small);}row.append(box,span);substituteBox.append(row);}}root.querySelector("#save-substitute-permissions").disabled=!members?.has(id);}
 const directory=root.querySelector("#member-directory-list"),search=root.querySelector("#member-directory-search"),permissionBox=root.querySelector("#page-permission-options"),filter=root.querySelector("#member-directory-filter"),pager=root.querySelector("#member-directory-pager"),editor=root.querySelector("#member-profile-editor"),compose=root.querySelector("#member-compose-panel");
 let page=0,expanded="",pageSize=15;
 function drawPending(){const count=[...members.keys()].reduce((n,id)=>n+pendingFor(id).length,0);root.querySelector("#substitute-pending-count").textContent=count+" pending substitute approval"+(count===1?"":"s");}
 function selectMember(id){if(member.value!==id){member.value=id;member.onchange();editor.querySelectorAll("details").forEach(d=>d.open=false);}expanded=id;}
 function drawDirectory(){
  if(!members)return;
  editor.hidden=true;root.querySelector("#member-editor-parking").append(editor);
  directory.replaceChildren();
  const q=search.value.trim().toLowerCase(),mode=filter.value;
  const results=[...members].filter(([id,p])=>[p.displayName,p.email].join(" ").toLowerCase().includes(q)&&(mode==="all"||(mode==="admin"&&p.role==="admin")||(mode==="pending"&&pendingFor(id).length)));
  page=Math.max(0,Math.min(page,Math.max(0,Math.ceil(results.length/pageSize)-1)));
  const visible=results.slice(page*pageSize,(page+1)*pageSize);
  if(!visible.length)directory.textContent="No matching members.";
  for(const [id,p] of visible){
   const row=document.createElement("article"),head=document.createElement("button"),name=document.createElement("span"),meta=document.createElement("small"),arrow=document.createElement("span");
   row.className="directory-admin-row compact-member-row";head.type="button";head.className="member-row-toggle";head.setAttribute("aria-expanded",String(expanded===id));name.textContent=p.displayName||p.email||id;name.className="member-row-name";const count=pendingFor(id).length;meta.textContent=[p.role==="admin"?"Admin":"",count?count+" requested":""].filter(Boolean).join(" · ");meta.className="member-row-meta";arrow.textContent=expanded===id?"⌃":"⌄";arrow.setAttribute("aria-hidden","true");head.append(name,meta,arrow);row.append(head);
   head.onclick=()=>{if(expanded===id){expanded="";}else{selectMember(id);}drawDirectory();};
   if(expanded===id){selectMember(id);const email=document.createElement("small"),actions=document.createElement("div");email.textContent=p.email||"No email";actions.className="directory-admin-actions";for(const [label,push] of [["Message",false],["Notify",true]]){const btn=document.createElement("button");btn.type="button";btn.className="button outline";btn.textContent=label;btn.onclick=()=>{selectMember(id);form.elements.target.value="member";form.elements.push.checked=push;compose.open=true;root.querySelector("#compose-selected-member").textContent=p.displayName||p.email||id;form.scrollIntoView({behavior:"smooth",block:"start"});form.elements.subject.focus();};actions.append(btn);}if(p.email){const link=document.createElement("a");link.className="button outline";link.href="mailto:"+encodeURIComponent(p.email).replace(/%40/g,"@");link.textContent="Email";actions.append(link);}row.append(email,actions,editor);editor.hidden=false;}
   directory.append(row);
  }
  pager.replaceChildren();if(results.length){const prev=document.createElement("button"),next=document.createElement("button"),label=document.createElement("small");prev.type=next.type="button";prev.textContent="‹";next.textContent="›";prev.setAttribute("aria-label","Previous page");next.setAttribute("aria-label","Next page");prev.disabled=page===0;next.disabled=(page+1)*pageSize>=results.length;label.textContent=(page*pageSize+1)+"–"+Math.min((page+1)*pageSize,results.length)+" of "+results.length;prev.onclick=()=>{page--;expanded="";drawDirectory();};next.onclick=()=>{page++;expanded="";drawDirectory();};pager.append(prev,label,next);}
 }
 search.oninput=()=>{page=0;expanded="";drawDirectory();};filter.onchange=()=>{page=0;expanded="";drawDirectory();};
 member.onchange=()=>{const p=members?.get(member.value);root.querySelector("#compose-selected-member").textContent=p?.displayName||p?.email||"No member selected";permissionBox.replaceChildren();for(const [key,label] of pagePermissions){const row=document.createElement("label"),box=document.createElement("input");box.type="checkbox";box.value=key;box.checked=p?.role==="admin"||!!p?.pagePermissions?.includes(key);box.disabled=!p||p.role==="admin";row.append(box," "+label);permissionBox.append(row);}root.querySelector("#save-page-permissions").disabled=!p||p.role==="admin";drawSubstitutes();};
 const rosterList=root.querySelector("#all-roster-members"), rosterName=root.querySelector("#new-roster-name");
 async function refresh() {
  const [people, lists, manual, prefs, backups, templates] = await Promise.all([
   getDocs(query(collection(db,"users"),where("status","==","approved"))),
   getDocs(collection(db,"contactGroups")), getDocs(collection(db,"rosterMembers")),getDocs(collection(db,"substitutePreferences")),getDocs(collection(db,"sundayBackups")),getDocs(collection(db,"sundayTemplate"))
  ]);
  preferences=new Map(prefs.docs.map(d=>[d.id,d.data().roles||[]]));approvals=new Map(backups.docs.map(d=>[d.id,d.data().uids||[]]));roles=rosterDefinitions(new Map(templates.docs.map(d=>[d.id,d.data()]))).filter(r=>{const date=nextService(["teachers","meals"].includes(r.group)?3:0);return (!r.start||r.start<=date)&&(!r.end||date<r.end);});
  members = new Map(people.docs.map(d=>[d.id,d.data()]).sort((a,b)=>(a[1].displayName||"").localeCompare(b[1].displayName||"")));
  groups = new Map(lists.docs.map(d=>[d.id,d.data()]).sort((a,b)=>a[1].name.localeCompare(b[1].name)));
  const selectedId=member.value;
  member.replaceChildren(option("","Choose a member"));
  group.replaceChildren(option("","New group"));
  picker.replaceChildren();
  for(const [id,p] of members){
   const label = (p.displayName || p.email || id) + (p.role === "admin" ? " · Administrator" : "") + (id === auth.currentUser.uid ? " · You" : "") + (p.email ? " (" + p.email + ")" : "");
   member.add(option(id,label));
   const row=document.createElement("label"), box=document.createElement("input");
   box.type="checkbox"; box.value=id;
   row.append(box," "+label); picker.append(row,document.createElement("br"));
  }
  for(const [id,g] of groups) group.add(option(id,g.name));
  root.querySelector("#roster-count").textContent=members.size+" approved members";
  rosterList.replaceChildren();
  const entries=[...members].map(([id,p])=>({name:p.displayName||p.email||id,detail:p.email||"Registered account"})).concat(manual.docs.map(d=>({name:d.data().name,detail:"No app account"}))).sort((a,b)=>a.name.localeCompare(b.name));
  for(const p of entries){const row=document.createElement("p"), label=document.createElement("strong"), detail=document.createElement("small");label.textContent=p.name;detail.textContent=p.detail;row.append(label,document.createElement("br"),detail);rosterList.append(row);}
  root.querySelector("#all-roster-count").textContent=entries.length+" scheduling members";
  if(members.has(selectedId))member.value=selectedId;else expanded="";group.onchange();member.onchange();drawDirectory();drawPending();
 }
 group.onchange=()=>{
  const current=groups.get(group.value);
  name.value=current?.name||"";
  const ids=new Set(current?.memberIds||[]);
  for(const box of picker.querySelectorAll("input")) box.checked=ids.has(box.value);
 };
 async function run(action){
  controls.disabled=true;
  feedback.textContent="";
  try{await action();}catch(e){feedback.textContent=e.message||"Could not complete this action.";}
  finally{controls.disabled=false;}
 }
 root.querySelector("#save-page-permissions").onclick=()=>run(async()=>{const id=member.value,p=members.get(id);if(!p||p.role==="admin")throw Error("Choose a non-administrator member.");const permissions=Array.from(permissionBox.querySelectorAll("input:checked"),b=>b.value);await setDoc(doc(db,"users",id),{pagePermissions:permissions},{merge:true});await refresh();feedback.textContent="Page permissions saved. Member may need to reopen the app.";});
 root.querySelector("#save-substitute-permissions").onclick=()=>run(async()=>{const id=member.value;if(!members.has(id))throw Error("Choose a member.");const boxes=[...substituteBox.querySelectorAll("input")];const changes=boxes.filter(b=>b.checked!==(approvals.get(b.value)||[]).includes(id));if(changes.length)await runTransaction(db,async tx=>{const records=await Promise.all(changes.map(b=>tx.get(doc(db,"sundayBackups",b.value))));changes.forEach((b,i)=>{const uids=new Set(records[i].data()?.uids||[]);if(b.checked)uids.add(id);else uids.delete(id);if(uids.size>100)throw Error("Too many approved substitutes for this position.");tx.set(doc(db,"sundayBackups",b.value),{uids:[...uids]});});});await refresh();feedback.textContent="Substitute permissions saved.";});
 root.querySelector("#add-roster-member").onclick=()=>run(async()=>{
  const name=rosterName.value.trim();
  if(!name||name.length>80)throw Error("Enter a name (up to 80 characters).");
  const existing=await getDocs(collection(db,"rosterMembers"));
  const normalized=name.toLowerCase();
  if(existing.docs.some(d=>d.data().name.toLowerCase()===normalized)||[...members.values()].some(p=>(p.displayName||"").trim().toLowerCase()===normalized))throw Error("A member with that name already exists.");
  await addDoc(collection(db,"rosterMembers"),{name});
  rosterName.value="";await refresh();feedback.textContent="Scheduling member added.";
 });
 root.querySelector("#save-group").onclick=()=>run(async()=>{
  const memberIds=Array.from(picker.querySelectorAll("input:checked"),box=>box.value);
  if(!name.value.trim()||!memberIds.length)throw Error("Enter a group name and select at least one member.");
  const ref=group.value?doc(db,"contactGroups",group.value):doc(collection(db,"contactGroups"));
  await setDoc(ref,{name:name.value.trim(),memberIds});
  await refresh();group.value=ref.id;group.onchange();feedback.textContent="Group saved.";
 });
 root.querySelector("#remove-member").onclick=()=>run(async()=>{
  const id=member.value,p=members.get(id);
  if(!p)throw Error("Choose a member first.");
  const ownAccount = id === auth.currentUser.uid;
  const warning = ownAccount ? " You will immediately lose administrator access. If you are the last administrator, restoring access will require the Firebase console." : p.role === "admin" ? " This also revokes their administrator access." : "";
  if(!confirm("Remove "+p.displayName+" ("+p.email+") from app membership and the directory? They will lose member access."+warning))return;
  const batch=writeBatch(db);
  batch.update(doc(db,"users",id),{status:"removed"});
  batch.delete(doc(db,"memberDirectory",id));
  await batch.commit();
  if (ownAccount) { location.reload(); return; }
  await refresh(); feedback.textContent="Member access removed.";
 });
 form.onsubmit=e=>{
  e.preventDefault();run(async()=>{
   const byGroup=form.elements.target.value==="group";
   const selected=byGroup?groups.get(group.value):members.get(member.value);
   if(!selected)throw Error("Select the intended "+(byGroup?"saved group":"member")+" first.");
   const recipientIds=byGroup?selected.memberIds.filter(id=>members.has(id)):[member.value];
   if(!recipientIds.length)throw Error("This group has no approved recipients.");
   const label=byGroup?selected.name:selected.displayName;
   const push=form.elements.push.checked;
   if(!confirm("Send "+(push?"a message and phone alert":"an inbox message")+" to "+label+" ("+recipientIds.length+" recipients)?"))return;
   const notice=await addDoc(collection(db,"notifications"),{
    title:form.elements.subject.value.trim(),body:form.elements.body.value.trim(),
    recipientIds,audience:"targeted",kind:"general",active:true,linkTab:"",
    createdBy:auth.currentUser.uid,createdAt:serverTimestamp()
   });
   form.reset();feedback.textContent="Message saved to the selected inboxes.";
   if(push)try{
    const report=await sendPhonePush(notice.id);
    feedback.textContent+=" Phone delivery: "+report.sent+" accepted, "+report.failed+" failed.";
   }catch(error){feedback.textContent+=" Phone alert incomplete: "+error.message;}
  });
 };
 try{await refresh();controls.disabled=false;}catch(e){feedback.textContent="Unable to load member management: "+e.message;}
}

export function membersPage(){
 return `<h1>Members &amp; Groups</h1><div id="members-admin"><p role="status" aria-live="polite"></p><fieldset disabled>
 <section class="card compact-directory"><h2>Member Directory</h2><div class="member-directory-counts"><small id="roster-count"></small><small id="substitute-pending-count"></small></div><input class="field" id="member-directory-search" type="search" placeholder="Search name or email" aria-label="Search member directory"><select class="field" id="member-directory-filter" aria-label="Filter members"><option value="all">All members</option><option value="admin">Administrators</option><option value="pending">Pending substitute approvals</option></select><div id="member-directory-list"></div><div id="member-directory-pager"></div><select id="member-choice" hidden aria-label="Selected member"></select><div id="member-editor-parking"><div id="member-profile-editor" hidden> <details class="page-permission-editor"><summary>Assign page permissions</summary><p class="section-note">Editors can manage only their assigned pages. Prayer editors cannot access other members’ leadership-only requests.</p><div id="page-permission-options"></div><button type="button" class="button" id="save-page-permissions">Save permissions</button></details><details class="page-permission-editor" id="substitute-permission-editor"><summary>Approved substitute positions</summary><p class="section-note">Approve or revoke positions for the selected member. Requested positions are marked below.</p><div id="substitute-permission-options"></div><button type="button" class="button" id="save-substitute-permissions">Save substitute permissions</button></details><button type="button" class="button outline" id="remove-member">Remove member access</button></div></div></section>
 <details class="card member-collapsible"><summary>Scheduling Members</summary><p class="muted">Registered members and members without an app account. All can be assigned to Sunday and Wednesday positions; only registered members can receive app messages.</p><p id="all-roster-count"></p><label>Add a member without email<input class="field" id="new-roster-name" maxlength="80" placeholder="Full name"></label><button type="button" class="button" id="add-roster-member">Add member</button><details><summary>View all scheduling members</summary><div id="all-roster-members"></div></details></details>
 <details class="card member-collapsible"><summary>Groups</summary><label>Saved group<select class="field" id="group-choice"></select></label>
 <details><summary>Create or edit a group</summary><label>Group name<input class="field" id="group-name" maxlength="80"></label><div id="group-members"></div><button class="button" id="save-group">Save group</button></details></details>
 <details class="card member-collapsible" id="member-compose-panel"><summary>Send a message</summary><form id="compose-member"><p class="section-note" id="compose-selected-member">No member selected</p><label>Send to<select class="field" name="target"><option value="member">Selected member</option><option value="group">Selected saved group</option></select></label>
 <label>Subject<input class="field" name="subject" required minlength="2" maxlength="100"></label><label>Message<textarea class="field" name="body" required minlength="3" maxlength="500"></textarea></label>
 <label><input type="checkbox" name="push"> Also notify enabled phones</label><p><button class="button">Send message</button></p></form></details></fieldset></div>`;
}