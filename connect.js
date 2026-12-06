import {db} from "./firebase.js";
import {PUSH_SENDER_URL} from "./push-sender-config.js";
import {
  collection, doc, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, where, writeBatch
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
}[char]));
const PAGE_SIZE = 40;
const MAX_TEXT = 2000;
const millis = value => value?.toMillis?.() || 0;
const dateFormat = new Intl.DateTimeFormat(undefined, {
  month:"short", day:"numeric", hour:"numeric", minute:"2-digit"
});
const dateLabel = timestamp => timestamp ? dateFormat.format(timestamp.toDate()) : "";
const sorted = (a,b) => a.name.localeCompare(b.name);
const pair = (first,second) => [first,second].sort();

async function roster(user, signal) {
  const response = await fetch(PUSH_SENDER_URL.replace(/\/$/,"")+"/connect-roster", {
    method:"POST", signal,
    headers:{Authorization:"Bearer "+await user.getIdToken(),"content-type":"application/json"},
    body:"{}"
  });
  if (!response.ok) throw Error("Could not load members and groups.");
  return response.json();
}

export function mountConnect(root, user, profile) {
  if (!root) return () => {};
  if (!user || profile?.status !== "approved") {
    root.innerHTML = '<h1>Connect</h1><p class="notice">'+(user
      ? 'Your membership must be approved before you can send messages.'
      : 'Sign in to message church members and groups.')+
      '</p><a class="button outline" href="#account">'+(user?'View membership status':'Sign in')+'</a>';
    return () => {};
  }

  const uid = user.uid;
  const request = new AbortController();
  const listeners = [];
  const people = new Map(), groups = new Map(), direct = new Map(), groupActivity = new Map();
  const receipts = new Map(), savingReceipts = new Map();
  let loading = true, rosterFailed = false, inboxFailed = false;
  let current = null, stopMessages = null, messageLimit = PAGE_SIZE;
  let mode = "direct", picking = false, active = true;
  let messages = [], listening = false, sentBusy = false, threadVersion = 0;

  root.innerHTML = `<h1>Connect</h1>
    <section data-connect-inbox aria-label="Message inbox">
      <div class="connect-toolbar">
        <div class="connect-tabs" role="group" aria-label="Conversations">
          <button type="button" data-connect-mode="direct" aria-pressed="true">Messages</button>
          <button type="button" data-connect-mode="group" aria-pressed="false">Groups</button>
        </div>
        <button type="button" class="button outline" data-connect-new>New Message</button>
      </div>
      <div data-connect-picker hidden>
        <label for="connect-member-search">Find a member</label>
        <input id="connect-member-search" class="field" type="search" placeholder="Search by name" maxlength="80">
        <div data-connect-people></div>
      </div>
      <div data-connect-list></div>
    </section>
    <section data-connect-thread hidden aria-label="Conversation"></section>`;
  const inbox = root.querySelector("[data-connect-inbox]");
  const list = root.querySelector("[data-connect-list]");
  const picker = root.querySelector("[data-connect-picker]");
  const search = root.querySelector("#connect-member-search");
  const thread = root.querySelector("[data-connect-thread]");
  const newButton = root.querySelector("[data-connect-new]");
  const directQuery = query(collection(db,"connectDirect"),where("members","array-contains",uid));
  const readsCollection = collection(db,"users",uid,"connectReads");

  function renderPeople() {
    const target = root.querySelector("[data-connect-people]");
    if (loading || rosterFailed) {
      target.innerHTML = '<p class="section-note">'+(rosterFailed?"Member search is unavailable. Reopen Connect to retry.":"Loading members…")+'</p>';
      return;
    }
    const needle = search.value.trim().toLocaleLowerCase();
    const matches = [...people.values()].filter(person=>
      person.id !== uid && person.name.toLocaleLowerCase().includes(needle)).sort(sorted);
    target.innerHTML = matches.length ? matches.slice(0,30).map(person=>
      `<button type="button" class="connect-row" data-connect-peer="${escape(person.id)}"><strong>${escape(person.name)}</strong><span aria-hidden="true">›</span></button>`).join("")
      : '<p class="section-note">No matching members.</p>';
  }

  function inboxRows(kind) {
    if (kind === "group") return [...groups.values()].map(group=>({
      ...group, activity:groupActivity.get(group.id)
    }));
    return [...direct].map(([id,activity])=>{
      const peer = activity.members.find(member=>member!==uid);
      return {id,peer,name:people.get(peer)?.name || "Church member",activity};
    });
  }

  function isUnread(kind, row) {
    const receipt = receipts.get(kind+"-"+row.id);
    return row.activity?.lastSender !== uid && millis(row.activity?.lastAt) > millis(receipt);
  }

  function renderList() {
    for (const button of root.querySelectorAll("[data-connect-mode]")) {
      const kind = button.dataset.connectMode;
      const count = inboxRows(kind).filter(item=>isUnread(kind,item)).length;
      button.setAttribute("aria-pressed",String(kind===mode));
      button.textContent = (kind==="direct"?"Messages":"Groups")+(count?" ("+count+")":"");
    }
    newButton.hidden = mode === "group";
    newButton.setAttribute("aria-expanded",String(picking&&mode==="direct"));
    newButton.textContent = picking?"Close Search":"New Message";
    picker.hidden = !(picking && mode === "direct");
    if (!picker.hidden) renderPeople();
    const rows = inboxRows(mode).sort((a,b)=>millis(b.activity?.lastAt)-millis(a.activity?.lastAt)||sorted(a,b));
    if (!rows.length) {
      const empty = mode === "group"
        ? (rosterFailed?"Groups could not load. Reopen Connect to retry.":"Your church groups will appear here.")
        : (inboxFailed?"Messages could not load. Reopen Connect to retry.":"Choose New Message to start a conversation.");
      list.innerHTML = '<p class="section-note">'+(loading?"Loading conversations…":empty)+'</p>';
      return;
    }
    list.innerHTML = rows.map(row=>{
      const unread = isUnread(mode,row);
      return `<button type="button" class="connect-row ${unread?"connect-unread":""}" data-connect-open="${escape(row.id)}">
        <strong>${escape(row.name)}</strong><small>${unread?"New · ":""}${escape(dateLabel(row.activity?.lastAt))}</small><span aria-hidden="true">›</span>
      </button>`;
    }).join("");
  }

  function parentRef({kind,id}) {
    return doc(db,kind==="group"?"connectGroups":"connectDirect",id);
  }
  function setThreadStatus(value) {
    const status = thread.querySelector("[data-connect-status]");
    if (status) status.textContent = value;
  }

  function markRead() {
    const latest = messages.at(-1)?.sentAt;
    if (!latest || !current || document.visibilityState === "hidden") return;
    const key = current.kind+"-"+current.id;
    if (millis(latest) <= Math.max(millis(receipts.get(key)),millis(savingReceipts.get(key)))) return;
    savingReceipts.set(key,latest);
    setDoc(doc(readsCollection,key),{readAt:latest}).catch(error=>{
      if (error.code !== "permission-denied") console.warn("Connect read receipt was not saved", error);
    }).finally(()=>{
      if (savingReceipts.get(key)===latest) savingReceipts.delete(key);
    });
  }

  function renderHistory(hasMore) {
    const history = thread.querySelector("[data-connect-history]");
    thread.querySelector("[data-connect-older]").hidden = !hasMore;
    const follow = !history.children.length || history.scrollHeight-history.scrollTop-history.clientHeight < 72;
    history.innerHTML = messages.length ? messages.map(message=>{
      const author = message.sender===uid?"You":people.get(message.sender)?.name||"Church member";
      return `<article class="connect-message ${message.sender===uid?"connect-message-own":""}">
        <small>${escape(author)}${message.sentAt?" · "+escape(dateLabel(message.sentAt)):""}</small>
        <p>${escape(message.text)}</p>
      </article>`;
    }).join("") : '<p class="section-note">No messages yet.</p>';
    if (follow && messageLimit===PAGE_SIZE) history.scrollTop=history.scrollHeight;
    markRead();
  }

  function watchMessages() {
    if (!current || listening || (current.kind==="direct" && !direct.has(current.id))) return;
    listening = true;
    const version = threadVersion;
    const ref = collection(parentRef(current),"messages");
    stopMessages = onSnapshot(query(ref,orderBy("sentAt","desc"),limit(messageLimit)), snapshot=>{
      if (!active || version!==threadVersion) return;
      messages = snapshot.docs.map(record=>record.data()).reverse();
      renderHistory(snapshot.size===messageLimit);
    }, error=>{
      if (!active || version!==threadVersion) return;
      const history = thread.querySelector("[data-connect-history]");
      history.textContent = error.code==="permission-denied"
        ? "You no longer have access to this conversation."
        : "Could not load messages. Go back and reopen the conversation to retry.";
      thread.querySelector("form").hidden = error.code==="permission-denied";
      setThreadStatus("");
    });
  }

  function openThread(kind, id, peer) {
    stopMessages?.();
    stopMessages = null;
    listening = false;
    messageLimit = PAGE_SIZE;
    messages = [];
    sentBusy = false;
    threadVersion++;
    current = {kind,id,peer};
    inbox.hidden = true;
    thread.hidden = false;
    const name = kind==="group"?groups.get(id)?.name:people.get(peer)?.name;
    thread.innerHTML = `<button type="button" class="button outline" data-connect-back>‹ Inbox</button>
      <h2 tabindex="-1" data-connect-title>${escape(name||"Church member")}</h2>
      <button type="button" class="button outline" data-connect-older hidden>Load earlier messages</button>
      <div class="connect-history" data-connect-history role="log" aria-label="Messages"></div>
      <form class="connect-compose">
        <label for="connect-message">Message</label>
        <textarea id="connect-message" class="field" name="message" rows="2" maxlength="${MAX_TEXT}" required></textarea>
        <button type="submit" class="button">Send</button>
      </form>
      <p class="section-note" role="status" data-connect-status></p>`;
    thread.querySelector("[data-connect-title]").focus();
    if (kind==="direct"&&!direct.has(id)) renderHistory(false);
    watchMessages();
  }

  async function send(event) {
    event.preventDefault();
    if (!current || sentBusy) return;
    const form = event.target;
    const input = form.elements.message;
    const content = input.value.trim();
    if (!content || content.length>MAX_TEXT) {
      setThreadStatus("Enter a message between 1 and 2,000 characters.");
      return;
    }
    const version = threadVersion;
    const parent = parentRef(current);
    const messageRef = doc(collection(parent,"messages"));
    const meta = {lastMessageId:messageRef.id,lastSender:uid,lastAt:serverTimestamp()};
    if (current.kind==="direct") meta.members=pair(uid,current.peer);
    const batch = writeBatch(db);
    batch.set(parent,meta);
    batch.set(messageRef,{sender:uid,text:content,sentAt:serverTimestamp()});
    const button = form.querySelector("button");
    sentBusy = true;
    input.readOnly = true;
    button.disabled = true;
    setThreadStatus("Sending…");
    try {
      await batch.commit();
      if (!active || version!==threadVersion) return;
      input.value = "";
      setThreadStatus("");
      renderList();
    } catch (error) {
      if (active && version===threadVersion) setThreadStatus(error.code==="permission-denied"
        ?"This message could not be sent. Check that you and the recipient still have access."
        :"Could not send. Your message is still here.");
    } finally {
      if (active && version===threadVersion) {
        sentBusy = false;
        input.readOnly = false;
        button.disabled = false;
        input.focus();
      }
    }
  }

  function click(event) {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-connect-back")) {
      threadVersion++;
      stopMessages?.();
      stopMessages = null;
      current = null;
      thread.hidden = true;
      thread.replaceChildren();
      inbox.hidden = false;
      picking = false;
      renderList();
      inbox.querySelector('[aria-pressed="true"]')?.focus();
    } else if (button.hasAttribute("data-connect-older")) {
      messageLimit += PAGE_SIZE;
      stopMessages?.();
      listening = false;
      watchMessages();
    } else if (button.dataset.connectMode) {
      mode = button.dataset.connectMode;
      renderList();
    } else if (button.hasAttribute("data-connect-new")) {
      picking = !picking;
      renderList();
      if (picking) search.focus();
    } else if (button.dataset.connectPeer) {
      const peer = button.dataset.connectPeer;
      openThread("direct",pair(uid,peer).join("~"),peer);
    } else if (button.dataset.connectOpen) {
      const id = button.dataset.connectOpen;
      const peer = direct.get(id)?.members.find(member=>member!==uid);
      openThread(mode,id,peer);
    }
  }

  root.addEventListener("click",click);
  root.addEventListener("submit",send);
  search.addEventListener("input",renderPeople);
  document.addEventListener("visibilitychange",markRead);
  listeners.push(onSnapshot(directQuery,snapshot=>{
    direct.clear();
    snapshot.forEach(record=>direct.set(record.id,record.data()));
    renderList();
    if (current?.kind==="direct") watchMessages();
  },()=>{
    inboxFailed=true;
    renderList();
  }));
  listeners.push(onSnapshot(readsCollection,snapshot=>{
    receipts.clear();
    snapshot.forEach(record=>receipts.set(record.id,record.data().readAt));
    renderList();
  },()=>{}));

  roster(user,request.signal).then(result=>{
    if (!active) return;
    for (const person of result.members) people.set(person.id,person);
    for (const group of result.groups) {
      groups.set(group.id,group);
      listeners.push(onSnapshot(parentRef({kind:"group",id:group.id}),record=>{
        groupActivity.set(group.id,record.data());
        renderList();
      },()=>{
        groups.delete(group.id);
        groupActivity.delete(group.id);
        renderList();
      }));
    }
    if (current) {
      const name = current.kind==="group"?groups.get(current.id)?.name:people.get(current.peer)?.name;
      if (name) thread.querySelector("[data-connect-title]").textContent = name;
    }
  }).catch(()=>{
    rosterFailed=true;
  }).finally(()=>{
    if (active) {loading=false;renderList();}
  });
  renderList();

  return () => {
    active = false;
    request.abort();
    stopMessages?.();
    for (const stop of listeners) stop();
    root.removeEventListener("click",click);
    root.removeEventListener("submit",send);
    search.removeEventListener("input",renderPeople);
    document.removeEventListener("visibilitychange",markRead);
  };
}
