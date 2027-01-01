import {it,expect,vi} from 'vitest';
import {createThebeApp} from '../../../../../src/app/create.ts';
import {createFakeRuntime} from '../../../../support/runtime/index.ts';

function fixture(){
 const fake=createFakeRuntime();
 const app=createThebeApp({runtime:fake.runtime,provider:{
 listContainers:async()=>[],inspectContainer:async()=>{throw Error("unused")},getContainerLogs:async()=>"ok",
 getStatusSummary:async()=>({totalContainers:0,runningContainers:0,pausedContainers:0,exitedContainers:0,lastUpdated:1})}});
 const call=(path:string,data?:unknown)=>app.handler.handle(new Request("http://127.0.0.1:8787/v1/main-session/"+path,data?{method:"POST",body:JSON.stringify(data),headers:{"content-type":"application/json"}}:{}));
 return {app,fake,call};
}
const key="a".repeat(32);
it("prevents a replayed message from executing twice",async()=>{
 const {app,fake,call}=fixture();
 fake.queueTurns([{kind:"text",text:"Done"}]);
 try{
 const send=()=>call("messages?requestId="+key,{text:"first"});
 const [a,b]=await Promise.all([send(),send()]);
 expect([a.status,b.status].sort()).toEqual([200,409]);
 const reply = await (a.ok ? a : b).json() as { latencyMs: number };
 expect(reply).toMatchObject({ requestId: key, latencyMs: expect.any(Number) });
 expect(reply.latencyMs).toBeGreaterThanOrEqual(0);
 expect((await send()).status).toBe(409);
 expect((await app.agent.loadMessages("thebe-main")).filter(m=>m.role==="user")).toHaveLength(1);
 }finally{await app.agent.quiesce()}
});
it("accepts only commands for the active interactive turn and rejects stale, cross-chat and duplicate actions",async()=>{
 const {app,fake,call}=fixture();
 fake.queueTurns([{kind:"hang"}]);
 const send=call("messages?requestId="+key,{text:"first"});
 try{
 await vi.waitFor(()=>expect(app.agent.chatTurn("thebe-main")).toBeTruthy());
 const {turn}=await (await call("turn")).json() as {turn:{turnId:string;requestId:string}};
 expect(turn.requestId).toBe(key);
 const queue={command:"steer",text:"clarify",turnId:turn.turnId,requestId:"b".repeat(32)};
 expect((await call("turn?conversation=thebe-chat-"+key,queue)).status).toBe(409);
 expect((await call("turn",queue)).status).toBe(200);
 expect((await call("turn",queue)).status).toBe(409);
 const stop={command:"interrupt",turnId:turn.turnId,requestId:"c".repeat(32)};
 expect((await call("turn",{...stop,turnId:"old"})).status).toBe(409);
 expect((await call("turn",stop)).status).toBe(200);
 expect((await send).status).toBe(409);
 expect((await call("turn",queue)).status).toBe(409);
 expect(await (await call("turn")).json()).toMatchObject({turn:null});
 }finally{await app.agent.quiesce()}
});
