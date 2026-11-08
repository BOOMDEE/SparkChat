import { beforeEach, describe, expect, it } from 'vitest';
import { blockOutbox, createIdentity, exportIdentityBackup, importIdentityBackup, loadOutbox, openMessageForUser, removeOutbox, sameIdentity, saveOutbox, sealMessage } from '../src/client/e2ee.js';
import type { ConversationCryptoMember } from '../src/shared/e2ee.js';

describe('E2EE identity backup and device recovery', () => {
  it('restores non-extractable keys that decrypt old ciphertext and sign new messages', async () => {
    const identity = await createIdentity('alice_01');
    expect(identity.encryptionPrivateKey.extractable).toBe(false);
    expect(identity.signingPrivateKey.extractable).toBe(false);
    const backup = await exportIdentityBackup(identity, 'a-long-independent-backup-passphrase');
    expect(backup).not.toContain('"d":');
    const restored = await importIdentityBackup(backup, 'a-long-independent-backup-passphrase');

    expect(restored.username).toBe('alice_01');
    expect(sameIdentity(restored, identity.encryptionPublicKey, identity.signingPublicKey)).toBe(true);
    expect(restored.encryptionPrivateKey.extractable).toBe(false);
    expect(restored.signingPrivateKey.extractable).toBe(false);

    const member: ConversationCryptoMember = {
      userId: 'user-alice',
      label: 'Alice',
      encryptionPublicKey: restored.encryptionPublicKey,
      signingPublicKey: restored.signingPublicKey,
    };
    const payload = await sealMessage(identity, 'user-alice', 'conversation-1', 0, 'message-1', 'recoverable message', [], [member]);
    const plaintext = await openMessageForUser(restored, 'user-alice', 'conversation-1', 'message-1', 'user-alice', restored.signingPublicKey, [], payload);
    expect(plaintext).toBe('recoverable message');
  });

  it('rejects wrong passphrases and modified backup ciphertext', async () => {
    const identity = await createIdentity('alice_02');
    const backup = await exportIdentityBackup(identity, 'another-long-backup-passphrase');
    await expect(importIdentityBackup(backup, 'wrong-but-long-passphrase')).rejects.toThrow('KEY_BACKUP_INVALID');

    const parsed = JSON.parse(backup) as { ciphertext: string };
    const first = parsed.ciphertext[0] === 'A' ? 'B' : 'A';
    parsed.ciphertext = first + parsed.ciphertext.slice(1);
    await expect(importIdentityBackup(JSON.stringify(parsed), 'another-long-backup-passphrase')).rejects.toThrow('KEY_BACKUP_INVALID');
  });

  it('rejects unknown backup fields and legacy identities without recovery material', async () => {
    const identity = await createIdentity('alice_03');
    const backup = await exportIdentityBackup(identity, 'third-long-independent-backup-passphrase');
    await expect(exportIdentityBackup({ ...identity, recovery: undefined }, 'third-long-independent-backup-passphrase')).rejects.toThrow('KEY_BACKUP_UNAVAILABLE');
    const parsed = JSON.parse(backup) as Record<string, unknown>;
    parsed.unexpected = true;
    await expect(importIdentityBackup(JSON.stringify(parsed), 'third-long-independent-backup-passphrase')).rejects.toThrow('KEY_BACKUP_INVALID');
  });
});


function installFakeIndexedDB(){
  type Store = Map<IDBValidKey,unknown>;
  const stores=new Map<string,Store>();
  const keyPaths=new Map<string,string|undefined>();
  let created=false;
  const database={
    objectStoreNames:{contains:(name:string)=>stores.has(name)},
    createObjectStore:(name:string,options?:{keyPath?:string})=>{stores.set(name,new Map());keyPaths.set(name,options?.keyPath);return {};},
    transaction:()=>{
      const transaction:{oncomplete?:()=>void;onerror?:()=>void;onabort?:()=>void;objectStore:(name:string)=>unknown}={objectStore:()=>({})};
      let completed=false;
      const complete=()=>{if(completed)return;completed=true;queueMicrotask(()=>transaction.oncomplete?.());};
      transaction.objectStore=(name:string)=>{
        const store=stores.get(name)!;
        return {
          getAll:()=>{const request:{result?:unknown[];onsuccess?:()=>void;onerror?:()=>void}={};queueMicrotask(()=>{request.result=[...store.values()];request.onsuccess?.();complete();});return request;},
          put:(value:Record<string,unknown>,key?:IDBValidKey)=>{const keyPath=keyPaths.get(name);const selectedKey=key??(keyPath?value[keyPath] as IDBValidKey:undefined);if(selectedKey===undefined)throw new Error('fake IndexedDB key missing');queueMicrotask(()=>{store.set(selectedKey,value);complete();});return {};},
          delete:(key:IDBValidKey)=>{queueMicrotask(()=>{store.delete(key);complete();});return {};},
        };
      };
      return transaction;
    },
    close:()=>{},
  };
  const factory={open:()=>{
    const request:{result?:typeof database;onupgradeneeded?:()=>void;onsuccess?:()=>void;onerror?:()=>void;onblocked?:()=>void}={};
    queueMicrotask(()=>{request.result=database;if(!created){created=true;request.onupgradeneeded?.();}queueMicrotask(()=>request.onsuccess?.());});
    return request;
  }};
  Object.defineProperty(globalThis,'indexedDB',{configurable:true,value:factory as unknown as IDBFactory});
}

describe('encrypted offline outbox',()=>{
  beforeEach(()=>installFakeIndexedDB());
  it('persists encrypted envelopes per account, preserves order, and supports review and discard',async()=>{
    const envelope={version:1,ciphertext:'ciphertext-only',iv:'nonce',wrappedKeys:[],signature:'sig'} as unknown as import('../src/shared/e2ee.js').EncryptedMessage;
    const item=(username:string,messageId:string,createdAt:string)=>({username,conversationId:'conversation-1',messageId,encryptedPayload:envelope,attachmentIds:[],replyToMessageId:null,createdAt});
    await saveOutbox(item('Alice_01','later','2026-11-07T20:00:02.000Z'));
    await saveOutbox(item('Alice_01','earlier','2026-11-07T20:00:01.000Z'));
    await saveOutbox(item('bob_01','other-account','2026-11-07T20:00:00.000Z'));
    expect((await loadOutbox('ALICE_01')).map((message)=>message.messageId)).toEqual(['earlier','later']);
    expect((await loadOutbox('alice_01')).every((message)=>message.username==='alice_01'&&message.encryptedPayload.ciphertext==='ciphertext-only')).toBe(true);
    await blockOutbox('alice_01','later','membership-changed');
    expect((await loadOutbox('alice_01')).find((message)=>message.messageId==='later')).toMatchObject({status:'blocked',blockedReason:'membership-changed'});
    await removeOutbox('alice_01','earlier');
    expect((await loadOutbox('alice_01')).map((message)=>message.messageId)).toEqual(['later']);
    expect((await loadOutbox('bob_01')).map((message)=>message.messageId)).toEqual(['other-account']);
  });
});
