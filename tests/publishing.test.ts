import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Firestore } from "@google-cloud/firestore";
import { execute, googleEmail, publicMap } from "../server/map.ts";

const json = JSON.stringify(JSON.parse(readFileSync(new URL("../src/eruvConfig.json", import.meta.url), "utf8")));
const owner = "owner@example.org";
const editor = "editor@example.org";
const publish = {action:"publish", base:1, json};

function setup() {
  const data = new Map<string,any>([
    ["users/"+owner, {role:"admin",owner:true}],
    ["users/"+editor, {role:"editor"}],
    ["maps/current", {version:1,json}],
  ]);
  const tx = {
    get: (path:string) => ({ get: (k:string) => data.get(path)?.[k], data: () => data.get(path) }),
    create: (path:string,v:unknown) => { assert(!data.has(path));data.set(path,v); },
    set: (path:string,v:unknown) => data.set(path,v),
    delete: (path:string) => data.delete(path),
  };
  const db = {
    doc:(path:string)=>path,
    collection:(name:string)=>({doc:(id:string)=>name+"/"+id}),
    runTransaction:(fn:Function)=>fn(tx),
  } as unknown as Firestore;
  return { data, run:(actor:string,input:unknown) => execute(db,actor,input) };
}

test("only verified Google identities can match the allowlist", () => {
  const token = {email:owner.toUpperCase(),email_verified:true,firebase:{sign_in_provider:"google.com"}};
  assert.equal(googleEmail(token),owner);
  assert.throws(()=>googleEmail({...token,email_verified:false}));
  assert.throws(()=>googleEmail({...token,firebase:{sign_in_provider:"password"}}));
});

test("public responses exclude access records and revision metadata", () => {
  const result = publicMap({json,version:1,author:owner});
  assert.deepEqual(Object.keys(result),["version","config"]);
  assert.throws(()=> publicMap(undefined));
});

test("only admins can view, add or rename private shuls", async () => {
  const {run, data} = setup();
  const first = {name: "First", position: [40, -74]};
  const item = {name: "New shul", position: [40.15, -74.1]};
  data.set("private/shulNames", {items: [first]});
  const read = {action: "shuls"};
  const add = {action: "addShul", ...item};
  const name = "בית מדרש\nלדוגמה";
  const edit = {action: "renameShul", previous: item.name, position: item.position, name};
  for (const actor of [editor, "visitor@example.org"]) {
    for (const command of [read, add, edit]) await assert.rejects(run(actor, command), {status: 403});
  }
  assert.deepEqual(await run(owner, read), {items: [first]});
  for (const command of [add, edit]) {
    await assert.rejects(run(owner, {...command, position: [95, -74]}), {status: 400});
    for (const invalid of ["  ", "a\nb\nc", "a".repeat(121)]) {
      await assert.rejects(run(owner, {...command, name: invalid}), {status: 400});
    }
  }
  await assert.rejects(run(owner, edit), {status: 409});
  assert.deepEqual(await run(owner, add), {item});
  await assert.rejects(run(owner, add), {status: 409});
  assert.deepEqual(await run(owner, edit), {name});
  await assert.rejects(run(owner, {...edit, name: "Stale edit"}), {status: 409});
  assert.deepEqual(await run(owner, read), {items: [first, {...item, name}]});
  assert.deepEqual(data.get("maps/current"), {version: 1, json});
  assert.equal(data.has("versions/2"), false);
  assert.equal(JSON.stringify(publicMap(data.get("maps/current"))).includes(name), false);
});

test("missing or invalid private data cannot be overwritten by adding a shul", async () => {
  const {run, data} = setup();
  const add = {action:"addShul", name:"Test", position:[40, -74]};
  await assert.rejects(run(owner, add), {status:503});
  data.set("private/shulNames", {items: [{name:"Test", position:[91, -74]}]});
  await assert.rejects(run(owner, add), {status:503});
});

test("only admins can manage access, and removal takes effect on the next save", async () => {
  const {run}=setup();
  const action={action:"setRole",email:editor,role:null};
  for (const input of [action,{action:"users"}]) await assert.rejects(run(editor,input),{status:403});
  await assert.rejects(run(owner,{...action,email:owner}),{status:403});
  await run(owner,action);
  for (const input of [publish,{action:"history"},{action:"access"}]) await assert.rejects(run(editor,input),{status:403});
  await run(owner,{...action,email:editor.toUpperCase(),role:"admin"});
  await assert.rejects(run(editor,{...action,email:owner}),{status:403});
  assert.deepEqual(await run(editor,{action:"access"}),{email:editor,role:"admin"});
});

test("publishing validates data, preserves authorship and rejects stale edits", async () => {
  const {run,data}=setup();
  await assert.rejects(run(editor,{...publish,json:"{}"}),{status:400});
  assert.equal(data.get("maps/current").version,1);
  assert.deepEqual(await run(editor,publish),{version:2});
  await assert.rejects(run(owner,publish),{status:409});
  assert.equal(data.get("versions/2").author,editor);
  assert.deepEqual(await run(owner,{action:"version",version:2}),publicMap(data.get("maps/current")));
});
