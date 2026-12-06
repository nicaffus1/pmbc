import {test} from "node:test";
import assert from "node:assert/strict";
import {saveConnectMessage} from "./connect-notices.js";
import {noticeRoute} from "../church-workflows.js";

const DATABASE="https://firestore.googleapis.com/v1/projects/demo-pmbc/databases/(default)/documents";
const str=stringValue=>({stringValue});
const list=items=>({arrayValue:{values:items.map(str)}});
const id="message0000000000001";
function fixture(records,accepted=true){
 const calls=[];
 return {calls,api:{DATABASE,optionalDoc:async(_token,path)=>records[path],
  commit:async(_db,_token,writes)=>{calls.push(writes);return accepted;}}};
}
test("direct alerts are atomic with the message and contain no private content",async()=>{
 const {api,calls}=fixture({"users/bob":{fields:{status:str("approved")}}});
 const result=await saveConnectMessage("token","alice",{id,kind:"direct",peer:"bob",text:"Private note",announcement:true},api);
 assert.equal(result.noticeId,"connect-"+id);
 const [parent,message,notice,queue]=calls[0];
 assert.match(parent.update.name,/connectDirect\/alice~bob$/);
 assert.equal(message.update.fields.text.stringValue,"Private note");
 assert.equal(message.update.fields.kind.stringValue,"announcement");
 assert.deepEqual(notice.update.fields.recipientIds,list(["bob"]));
 assert.doesNotMatch(JSON.stringify(notice),/Private note/);
 assert.equal(noticeRoute({linkRoute:notice.update.fields.linkRoute.stringValue}),"connect?thread=direct-alice~bob");
 assert.equal(queue.update.fields.type.stringValue,"connectMessage");
 assert.equal(message.currentDocument.exists,false);
});

test("group alerts derive recipients from current membership and exclude the sender",async()=>{
 const {api,calls}=fixture({"contactGroups/choir":{fields:{memberIds:list(["alice","bob","bob","carl"])}}});
 await assert.rejects(saveConnectMessage("token","dave",{id,kind:"group",threadId:"choir",text:"No"},api),{status:403});
 await assert.rejects(saveConnectMessage("token","alice",{id,kind:"group",threadId:"choir",text:"No",announcement:true},api),{status:400});
 await saveConnectMessage("token","alice",{id,kind:"group",threadId:"choir",text:"Hello"},api);
 assert.equal(calls.length,1);
 assert.deepEqual(calls[0][2].update.fields.recipientIds,list(["bob","carl"]));
 assert.equal(calls[0][2].update.fields.groupId.stringValue,"choir");
 assert.equal(noticeRoute({linkRoute:calls[0][2].update.fields.linkRoute.stringValue}),"connect?thread=group-choir");
});

test("duplicate retries recover the original alert job and reject conflicting content",async()=>{
 const {api}=fixture({
  "users/bob":{fields:{status:str("approved")}},
  ["connectDirect/alice~bob/messages/"+id]:{fields:{sender:str("alice"),text:str("Hello")}}
 },false);
 await assert.rejects(saveConnectMessage("token","alice",{id,kind:"direct",peer:"bob",text:"Different"},api),{status:409});
 assert.deepEqual(await saveConnectMessage("token","alice",{id,kind:"direct",peer:"bob",text:"Hello"},api),{noticeId:"connect-"+id,duplicate:true});
});
