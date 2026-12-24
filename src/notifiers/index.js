import { sendNtfy } from "./ntfy.js";
import { sendPushover } from "./pushover.js";
import { sendTelegram, fetchTelegramChats } from "./telegram.js";
import { sendBark } from "./bark.js";
import { sendGotify } from "./gotify.js";
import { sendPushbullet } from "./pushbullet.js";
import { sendDiscord } from "./discord.js";
import { sendSlack } from "./slack.js";
import { sendWebhook } from "./webhook.js";
import { sendLocalMobile } from "./local-mobile.js";
import { sendApns } from "./apns.js";
import { sendFcm } from "./fcm.js";

export const NOTIFIER_REGISTRY = {
  ntfy: {
    type: "ntfy",
    label: "ntfy",
    defaultPayload: { title: "Test Notification", message: "This is a test notification from email triage.", priority: "default" },
    fields: [
      { key: "topic", label: "Topic", required: true, placeholder: "my-secret-topic" },
      { key: "server", label: "Server URL", placeholder: "https://ntfy.sh" },
      { key: "token", label: "Bearer Token", type: "password", placeholder: "Optional access token" },
      { key: "tags", label: "Tags", placeholder: "envelope,warning" },
      { key: "priority", label: "Priority", placeholder: "default | high | urgent" }
    ],
    send: sendNtfy
  },
  pushover: {
    type: "pushover",
    label: "Pushover",
    defaultPayload: { title: "Test Notification", message: "This is a test notification from email triage.", sound: "pushover", priority: 0 },
    fields: [
      { key: "token", label: "App Token", required: true, type: "password", placeholder: "a..." },
      { key: "user", label: "User Key", required: true, type: "password", placeholder: "u..." },
      { key: "sound", label: "Sound", placeholder: "pushover | siren" },
      { key: "priority", label: "Priority (-2 to 2)", placeholder: "0 or 1" },
      { key: "device", label: "Device", placeholder: "Optional device name" }
    ],
    send: sendPushover
  },
  telegram: {
    type: "telegram",
    label: "Telegram",
    defaultPayload: { title: "Test Notification", message: "This is a test notification from email triage.", priority: 0 },
    fields: [
      { key: "botToken", label: "Bot Token", required: true, type: "password", placeholder: "123456:ABC..." },
      { key: "chatId", label: "Chat ID", required: true, placeholder: "123456789" },
      { key: "threadId", label: "Topic Thread ID", placeholder: "Optional forum topic ID" }
    ],
    send: sendTelegram
  },
  bark: {
    type: "bark",
    label: "Bark (iOS)",
    defaultPayload: { title: "Test Notification", message: "This is a test notification from email triage.", priority: "active" },
    fields: [
      { key: "deviceToken", label: "Device Token", required: true, type: "password", placeholder: "Bark device key" },
      { key: "server", label: "Server URL", placeholder: "https://api.bark.cc" },
      { key: "sound", label: "Sound", placeholder: "Optional sound" },
      { key: "level", label: "Level", placeholder: "active | timeSensitive | passive" },
      { key: "group", label: "Group", placeholder: "Email" }
    ],
    send: sendBark
  },
  gotify: {
    type: "gotify",
    label: "Gotify",
    defaultPayload: { title: "Test Notification", message: "This is a test notification from email triage.", priority: 5 },
    fields: [
      { key: "server", label: "Server URL", required: true, placeholder: "https://gotify.example.com" },
      { key: "appToken", label: "App Token", required: true, type: "password", placeholder: "A..." },
      { key: "priority", label: "Priority", placeholder: "5" }
    ],
    send: sendGotify
  },
  pushbullet: {
    type: "pushbullet",
    label: "Pushbullet",
    defaultPayload: { title: "Test Notification", message: "This is a test notification from email triage.", priority: "normal" },
    fields: [
      { key: "accessToken", label: "Access Token", required: true, type: "password", placeholder: "o...." },
      { key: "deviceIden", label: "Device ID", placeholder: "Optional device_iden" },
      { key: "channelTag", label: "Channel Tag", placeholder: "Optional channel_tag" }
    ],
    send: sendPushbullet
  },
  discord: {
    type: "discord",
    label: "Discord",
    hint: "Set channel notification setting to All Messages for mobile push.",
    defaultPayload: { title: "Test Notification", message: "This is a test notification from email triage.", priority: 1 },
    fields: [
      { key: "webhookUrl", label: "Webhook URL", required: true, type: "password", placeholder: "https://discord.com/api/webhooks/..." },
      { key: "username", label: "Bot Username", placeholder: "Email Triage" },
      { key: "mentionPrefix", label: "Mention Prefix", placeholder: "Optional <@userId>" }
    ],
    send: sendDiscord
  },
  slack: {
    type: "slack",
    label: "Slack",
    defaultPayload: { title: "Test Notification", message: "This is a test notification from email triage.", priority: 0 },
    fields: [
      { key: "webhookUrl", label: "Webhook URL", required: true, type: "password", placeholder: "https://hooks.slack.com/services/..." },
      { key: "channel", label: "Channel", placeholder: "Optional #channel" },
      { key: "username", label: "Username", placeholder: "Email Triage" }
    ],
    send: sendSlack
  },
  webhook: {
    type: "webhook",
    label: "Generic Webhook",
    defaultPayload: { title: "Test Notification", message: "This is a test notification from email triage.", priority: 0 },
    fields: [
      { key: "url", label: "Webhook URL", required: true, placeholder: "https://example.com/hook" },
      { key: "method", label: "HTTP Method", placeholder: "POST" },
      { key: "headers", label: "Custom Headers (JSON)", placeholder: "{\"Authorization\":\"Bearer ...\"}" }
    ],
    send: sendWebhook
  },
  "local-mobile": {
    type: "local-mobile",
    label: "Local Mobile Notification (On-Device Bridge)",
    defaultPayload: { title: "Test Notification", message: "This is a test notification from email triage.", priority: 1 },
    fields: [
      { key: "channelId", label: "Android Channel ID", placeholder: "triage-alerts" },
      { key: "callbackUrl", label: "Optional Local Bridge URL", placeholder: "http://127.0.0.1:9000/notify" },
      { key: "interruptionLevel", label: "iOS Interruption Level", placeholder: "active | timeSensitive" }
    ],
    send: sendLocalMobile
  },
  apns: {
    type: "apns",
    label: "Apple Push Notification service (APNs)",
    defaultPayload: { title: "Test Notification", message: "This is a test notification from email triage.", priority: 1 },
    fields: [
      { key: "deviceToken", label: "Device Token", required: true, type: "password", placeholder: "APNs hex token" },
      { key: "topic", label: "App Bundle ID (apns-topic)", required: true, placeholder: "com.example.triage" },
      { key: "jwt", label: "Provider JWT", required: true, type: "password", placeholder: "ES256 JWT" },
      { key: "sandbox", label: "Use Sandbox", placeholder: "false" }
    ],
    send: sendApns
  },
  fcm: {
    type: "fcm",
    label: "Firebase Cloud Messaging (FCM HTTP v1)",
    defaultPayload: { title: "Test Notification", message: "This is a test notification from email triage.", priority: 1 },
    fields: [
      { key: "projectId", label: "Firebase Project ID", required: true, placeholder: "my-firebase-project" },
      { key: "deviceToken", label: "Registration Token", required: true, type: "password", placeholder: "FCM token" },
      { key: "accessToken", label: "OAuth2 Access Token", required: true, type: "password", placeholder: "ya29..." },
      { key: "channelId", label: "Android Channel ID", placeholder: "triage-alerts" }
    ],
    send: sendFcm
  }
};

export function getNotifier(type) {
  const entry = NOTIFIER_REGISTRY[type];
  if (!entry) {
    throw new Error(`Unknown notification type: ${type}`);
  }
  return entry;
}

export function listNotifierSchemas() {
  return Object.values(NOTIFIER_REGISTRY).map(({ send: _send, defaultPayload: _dp, ...schema }) => schema);
}

export async function sendToTarget(target, payload) {
  const notifier = getNotifier(target.type);
  const { type: _type, ...config } = target;
  return notifier.send(config, payload);
}

export async function sendTestToTarget(target) {
  const notifier = getNotifier(target.type);
  const { type: _type, ...config } = target;
  return notifier.send(config, notifier.defaultPayload);
}

export {
  sendNtfy,
  sendPushover,
  sendTelegram,
  fetchTelegramChats,
  sendBark,
  sendGotify,
  sendPushbullet,
  sendDiscord,
  sendSlack,
  sendWebhook,
  sendLocalMobile,
  sendApns,
  sendFcm
};
