import {readFileSync} from "node:fs";
import {after,before,test} from "node:test";
import assert from "node:assert/strict";
import {saveConnectMessage} from "./connect-notices.js";
import {commitFirestore} from "./automations.js";
import {assertFails,assertSucceeds,initializeTestEnvironment} from "@firebase/rules-unit-testing";
import {
  collection,doc,getDoc,getDocs,query,serverTimestamp,setDoc,updateDoc,where,writeBatch
} from "firebase/firestore";

let environment;
const dbFor = name => environment.authenticatedContext(name).firestore();
const dmId = "alice~bob";
const message = "message0000000000001";
const group = "bible-study";

before(async()=>{
  environment=await initializeTestEnvironment({
    projectId:"demo-pmbc",
    firestore:{rules:readFileSync(new URL("../firestore.rules",import.meta.url),"utf8")}
  });
  await environment.withSecurityRulesDisabled(async context=>{
    const db=context.firestore();
    for(const [uid,status,role] of [
      ["alice","approved","member"],["bob","approved","member"],["admin","approved","admin"],
      ["carl","approved","member"],["pending","pending","member"]
    ]) await setDoc(doc(db,"users",uid),{status,role});
    await setDoc(doc(db,"contactGroups",group),{memberIds:["alice","bob"],name:"Bible Study",scopes:["groups"]});
  });
});
after(()=>environment?.cleanup());

function send(db,type,id,sender,{members,text="Hello!",messageId=message,reportedSender=sender,kind}={}) {
  const parent=doc(db,type,id);
  const batch=writeBatch(db);
  batch.set(parent,{lastMessageId:messageId,lastSender:sender,lastAt:serverTimestamp(),...(members?{members}:{})});
  batch.set(doc(parent,"messages",messageId),{sender:reportedSender,text,sentAt:serverTimestamp(),...(kind?{kind}:{})});
  return batch.commit();
}

test("private inbox query and messages are accessible only to the two participants",async()=>{
  const alice=dbFor("alice"),bob=dbFor("bob");
  await assertSucceeds(send(alice,"connectDirect",dmId,"alice",{members:["alice","bob"]}));
  await assertSucceeds(getDocs(query(collection(bob,"connectDirect"),where("members","array-contains","bob"))));
  assert.equal((await assertSucceeds(getDoc(doc(bob,"connectDirect",dmId,"messages",message)))).data().text,"Hello!");
  await assertSucceeds(send(bob,"connectDirect",dmId,"bob",{members:["alice","bob"],messageId:"message0000000000002"}));
  for(const outsider of [dbFor("admin"),dbFor("carl"),dbFor("pending"),environment.unauthenticatedContext().firestore()]){
    await assertFails(getDoc(doc(outsider,"connectDirect",dmId)));
    await assertFails(getDocs(collection(outsider,"connectDirect",dmId,"messages")));
  }
  await assertFails(getDocs(collection(alice,"connectDirect")));
});

test("forged identities, extra participants, pending recipients and standalone writes are rejected",async()=>{
  const alice=dbFor("alice"),carl=dbFor("carl");
  await assertFails(send(carl,"connectDirect",dmId,"carl",{members:["alice","bob"],messageId:"message0000000000003"}));
  await assertFails(send(alice,"connectDirect",dmId,"alice",{members:["alice","bob","carl"],messageId:"message0000000000003"}));
  await assertFails(send(alice,"connectDirect","alice~pending","alice",{members:["alice","pending"]}));
  await assertFails(send(alice,"connectDirect",dmId,"alice",{members:["alice","bob"],reportedSender:"bob",messageId:"message0000000000003"}));
  await assertFails(send(alice,"connectDirect",dmId,"alice",{members:["alice","bob"],text:" ".repeat(15),messageId:"message0000000000003"}));
  await assertFails(send(alice,"connectDirect",dmId,"alice",{members:["alice","bob"],text:"x".repeat(2001),messageId:"message0000000000003"}));
  await assertFails(updateDoc(doc(alice,"connectDirect",dmId,"messages",message),{text:"Edited"}));
  await assertFails(setDoc(doc(alice,"connectDirect",dmId,"messages","message0000000000004"),{sender:"alice",text:"Bypass",sentAt:serverTimestamp()}));
  await assertFails(updateDoc(doc(alice,"connectDirect",dmId),{lastMessageId:"message0000000000004",lastSender:"alice",lastAt:serverTimestamp()}));
});

test("group members can chat and removal revokes both read and send access",async()=>{
  const alice=dbFor("alice"),bob=dbFor("bob"),admin=dbFor("admin");
  await assertSucceeds(getDoc(doc(alice,"connectGroups",group)));
  await assertSucceeds(send(alice,"connectGroups",group,"alice"));
  await assertSucceeds(getDocs(collection(bob,"connectGroups",group,"messages")));
  await assertFails(getDoc(doc(admin,"connectGroups",group,"messages",message)));
  await environment.withSecurityRulesDisabled(context=>
    updateDoc(doc(context.firestore(),"contactGroups",group),{memberIds:["alice"]}));
  await assertFails(getDocs(collection(bob,"connectGroups",group,"messages")));
  await assertFails(send(bob,"connectGroups",group,"bob",{messageId:"message0000000000002"}));
});

test("read receipts belong to the reader and cannot be backdated",async()=>{
  const alice=dbFor("alice"),bob=dbFor("bob"),key="direct-"+dmId;
  const ref=doc(alice,"users","alice","connectReads",key);
  await assertSucceeds(setDoc(ref,{readAt:new Date(100)}));
  await assertSucceeds(setDoc(ref,{readAt:new Date(200)}));
  await assertFails(setDoc(ref,{readAt:new Date(50)}));
  await assertFails(getDocs(collection(bob,"users","alice","connectReads")));
  await assertFails(setDoc(doc(bob,"users","alice","connectReads",key),{readAt:new Date(400)}));
});

test("announcements are private copies and cannot be injected into group threads",async()=>{
  const alice=dbFor("alice"),bob=dbFor("bob"),carl=dbFor("carl");
  const first="message0000000000006",second="message0000000000007";
  await assertSucceeds(send(alice,"connectDirect",dmId,"alice",{members:["alice","bob"],messageId:first,kind:"announcement"}));
  await assertSucceeds(send(alice,"connectDirect","alice~carl","alice",{members:["alice","carl"],messageId:second,kind:"announcement"}));
  assert.equal((await assertSucceeds(getDoc(doc(bob,"connectDirect",dmId,"messages",first)))).data().kind,"announcement");
  await assertFails(getDoc(doc(bob,"connectDirect","alice~carl","messages",second)));
  await assertFails(getDoc(doc(carl,"connectDirect",dmId,"messages",first)));
  await assertFails(send(alice,"connectDirect",dmId,"alice",{members:["alice","bob"],messageId:second,kind:"broadcast"}));
  await assertFails(send(alice,"connectGroups",group,"alice",{messageId:second,kind:"announcement"}));
});

test("the worker writes the message, an authorized inbox notice and the delivery job in one REST commit",async()=>{
  const DATABASE="http://"+process.env.FIRESTORE_EMULATOR_HOST+"/v1/projects/demo-pmbc/databases/(default)/documents";
  const optionalDoc=async(access,path)=>{
    const response=await fetch(DATABASE+"/"+path,{headers:{Authorization:"Bearer "+access}});
    if(response.status===404)return null;
    if(!response.ok)throw Error("Firestore test read failed ("+response.status+")");
    return response.json();
  };
  const id="message0000000000010";
  const message={id,kind:"direct",peer:"bob",text:"Worker delivery test"};
  const api={DATABASE,optionalDoc,commit:commitFirestore};
  const result=await saveConnectMessage("owner","alice",message,api);
  assert.equal(result.noticeId,"connect-"+id);
  assert.equal((await saveConnectMessage("owner","alice",message,api)).duplicate,true);
  const bob=dbFor("bob"), carl=dbFor("carl"), admin=dbFor("admin");
  const feed=query(collection(bob,"notifications"),where("recipientIds","array-contains","bob"));
  const notices=await assertSucceeds(getDocs(feed));
  assert.ok(notices.docs.some(record=>record.id===result.noticeId));
  const saved=await assertSucceeds(getDoc(doc(bob,"connectDirect",dmId,"messages",id)));
  assert.equal(saved.data().text,"Worker delivery test");
  assert.ok(saved.data().sentAt.toMillis()>0);
  await assertFails(getDoc(doc(carl,"notifications",result.noticeId)));
  await assertFails(getDoc(doc(admin,"notifications",result.noticeId)));
});
