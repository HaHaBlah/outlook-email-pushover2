import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryStore } from "../src/core/store.js";
import { createEncryptedSecretVault } from "../src/core/secret-vault.js";
import { createMemorySyncCursorStore } from "../src/core/sync-stores.js";
import {
  authorizeTelegramSession,
  createTelegramMtprotoConnector,
  enforceReadOnlyClient,
  normalizeTelegramUpdate,
  parseFloodWaitMs
} from "../src/connectors/chat/telegram-mtproto.js";

test("enforceReadOnlyClient allowlists only read/session methods and read-only RPCs", () => {
  const client = enforceReadOnlyClient({
    connect: async () => "ok",
    getMessages: async () => [],
    invoke: async (req) => `ok:${req.className}`,
    sendMessage: async () => "sent",
    readHistory: async () => "read",
    markDialogUnread: async () => "marked"
  });
  assert.throws(() => client.sendMessage(), /read-only/);
  assert.throws(() => client.readHistory(), /read-only/);
  assert.throws(() => client.markDialogUnread(), /read-only/);
  assert.throws(() => client.invoke({ className: "messages.SendMessage" }), /read-only/);
  assert.throws(() => client.invoke({ className: "messages.ForwardMessages" }), /read-only/);
  assert.throws(() => client.invoke({ className: "ReadMessageContents" }), /read-only/);
  assert.throws(() => client.invoke({ className: "SaveDraft" }), /read-only/);
  assert.throws(() => client.invoke({ className: "ReadHistory" }), /read-only/);
  assert.equal(client.invoke({ className: "messages.GetHistory" }) instanceof Promise, true);
  assert.equal(parseFloodWaitMs(new Error("FLOOD_WAIT_12")), 12000);
});

test("normalizeTelegramUpdate handles DM, group mentions, replies, system events, and ignores self", () => {
  const self = normalizeTelegramUpdate({ className: "UpdateNewMessage", message: { id: 1, out: true, message: "me" } });
  assert.equal(self, null);

  const groupMention = normalizeTelegramUpdate(
    {
      className: "UpdateNewChannelMessage",
      pts: 42,
      message: {
        id: 100,
        peerId: { channelId: 555 },
        fromId: { userId: 77 },
        message: "hey @myuser prod is down",
        replyTo: { replyToMsgId: 99 },
        date: 1700000000,
        media: { className: "MessageMediaDocument", document: { fileName: "log.txt", mimeType: "text/plain", size: 500 } }
      }
    },
    {
      myUserId: "1",
      myUsername: "myuser",
      userMap: { 77: { username: "alice", displayName: "Alice" } },
      peerMap: { 555: { type: "group", name: "Ops" } },
      messageLookup: () => ({ senderId: "1", sender: "Me", text: "status?" })
    }
  );
  assert.equal(groupMention.source.provider, "telegram_mtproto");
  assert.equal(groupMention.conversation.type, "group");
  assert.equal(groupMention.signals.mentionsMe, true);
  assert.equal(groupMention.signals.isReplyToMe, true);
  assert.equal(groupMention.quotedMessage.text, "status?");
  assert.equal(groupMention.attachmentsMeta[0].name, "log.txt");
});

test("authorizeTelegramSession and createTelegramMtprotoConnector persist encrypted session and recover on restart/FloodWait", async () => {
  const store = createMemoryStore();
  const vault = createEncryptedSecretVault(store, { masterKey: "tg-master" });
  const scope = { provider: "telegram_mtproto", accountId: "personal", name: "session" };
  const cursorStore = createMemorySyncCursorStore();

  await authorizeTelegramSession({
    apiId: 999,
    apiHash: "secret-hash",
    phoneNumber: "+15550000000",
    phoneCode: "12345",
    vault,
    scope,
    createClient: () => ({
      async start() {},
      session: { save: () => "mtproto-session-xyz" }
    })
  });

  let attempts = 0;
  let capturedHandler = null;
  const received = [];
  const sleepCalls = [];
  const connector = createTelegramMtprotoConnector({
    vault,
    scope,
    cursorStore,
    accountId: "personal",
    mutedChatIds: [777000, "muted-1"],
    ignoreUnmentionedGroupMessages: true,
    sleep: async (ms) => { sleepCalls.push(ms); },
    createClient: (creds) => {
      assert.equal(creds.sessionString, "mtproto-session-xyz");
      return {
        async connect() {
          attempts++;
          if (attempts === 1) throw new Error("FLOOD_WAIT_3");
        },
        addEventHandler(fn) { capturedHandler = fn; },
        async disconnect() {}
      };
    }
  });

  await connector.start((env) => received.push(env));
  assert.equal(attempts, 2);
  assert.deepEqual(sleepCalls, [3000]);
  assert.equal(connector.readOnly, true);

  await connector.processUpdate({ className: "UpdateNewMessage", message: { id: 1, peerId: { chatId: "muted-1" }, message: "noise" } }, (e) => received.push(e));
  await connector.processUpdate({ className: "UpdateNewMessage", message: { id: 2, peerId: { chatId: 777000 }, message: "numeric muted" } }, (e) => received.push(e));
  assert.equal(received.length, 0);

  await capturedHandler({ className: "UpdateShortMessage", id: 2, userId: 42, pts: 7, message: "hello urgent" });
  assert.equal(received.length, 1);
  assert.equal((await cursorStore.getCursor({ provider: "telegram_mtproto", accountId: "personal" })).pts, 7);

  await assert.rejects(() => connector.processUpdate({ className: "UpdateShortMessage", id: 3, userId: 42, pts: 99, message: "fail" }, async () => { throw new Error("relay down"); }), /relay down/);
  assert.equal((await cursorStore.getCursor({ provider: "telegram_mtproto", accountId: "personal" })).pts, 7);
  await connector.stop();
  assert.equal(connector.health.snapshot().connected, false);
});
