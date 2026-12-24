import { settingsStyles } from "./styles.js";
import { settingsUiHelpers } from "./uiHelpers.js";
import { settingsTargetScript } from "./targetScript.js";
import { settingsProfileScript } from "./profileScript.js";
import { settingsTestPipelineScript } from "./testPipelineScript.js";
import { settingsClientScript } from "./clientScript.js";

export const settingsHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Email Triage Settings</title>
  <style>${settingsStyles}</style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-brand">
      <h1>Email Triage</h1>
      <span id="dirtyBadge" class="badge ok">Loaded</span>
    </div>
    <div class="topbar-actions">
      <button type="button" class="secondary small" id="toggleAuthDrawer">Token &amp; Session</button>
      <button type="button" class="secondary small" id="signOutBtn">Sign Out</button>
    </div>
  </header>

  <div class="section hidden" id="authDrawer">
    <h2>Authentication</h2>
    <div class="hint">Sessions use an HttpOnly cookie automatically. Paste an ADMIN_TOKEN below only if switching tokens or loading manually.</div>
    <div class="inline-row">
      <input type="password" id="adminToken" placeholder="ADMIN_TOKEN">
      <button type="button" id="showSettings">Load Settings</button>
    </div>
  </div>

  <div id="welcomeBanner" class="welcome-banner hidden">
    <h2>Workspace Created — Save Your Admin Token</h2>
    <p class="hint">You are signed in via a secure cookie. Copy and bookmark this recovery link or token once (it will not be shown again).</p>
    <label>Admin Bookmark URL:</label>
    <div class="token-display" id="welcomeAdminUrl"></div>
    <label>Admin Token:</label>
    <div class="token-display" id="welcomeAdminToken"></div>
    <div class="btn-bar">
      <button type="button" id="copyWelcomeUrl">Copy Bookmark URL</button>
      <button type="button" class="secondary" id="copyWelcomeToken">Copy Admin Token</button>
      <button type="button" class="secondary" id="dismissWelcome">Dismiss</button>
    </div>
  </div>

  <div id="settingsArea" class="hidden">
    <section id="quickStartCard" class="section quick-start">
      <h2>Quick Start</h2>
      <div class="step" id="qsStep1">
        <div class="step-head"><span class="step-num" id="qsNum1">1</span> Add a push notification channel</div>
        <div class="hint" id="envPushoverNote">Pick a channel to get urgent email alerts on your phone:</div>
        <div class="channel-pills" id="quickChannelBar">
          <button type="button" class="pill" data-quick-channel="pushover">+ Pushover</button>
          <button type="button" class="pill" data-quick-channel="ntfy">+ ntfy (No account)</button>
          <button type="button" class="pill" data-quick-channel="telegram">+ Telegram</button>
          <button type="button" class="pill" data-quick-channel="discord">+ Discord</button>
          <button type="button" class="pill" data-quick-channel="slack">+ Slack</button>
          <button type="button" class="pill" data-quick-channel="bark">+ Bark (iOS)</button>
          <button type="button" class="pill" id="quickMoreChannels">More...</button>
        </div>
      </div>
      <div class="step" id="qsStep2">
        <div class="step-head"><span class="step-num" id="qsNum2">2</span> Save &amp; verify end-to-end</div>
        <div class="hint">Saves your settings and runs a sample urgent email through AI + push delivery in one click.</div>
        <div class="btn-bar">
          <button type="button" id="quickVerifyBtn">Save &amp; Run Quick Test</button>
        </div>
        <div id="quickVerifyResult"></div>
      </div>
      <div class="step" id="qsStep3">
        <div class="step-head"><span class="step-num" id="qsNum3">3</span> Connect your email</div>
        <div class="tab-bar">
          <button type="button" class="pill tab-btn active" data-guide-tab="webhook">Zero-Domain Webhook</button>
          <button type="button" class="pill tab-btn" data-guide-tab="routing">Cloudflare Email Routing</button>
        </div>
        <div class="tab-panel" id="guideTabWebhook">
          <ol>
            <li>Create a free inbound address on <strong>CloudMailin</strong> or <strong>Resend Inbound</strong>.</li>
            <li>Set the forwarding webhook target URL to:</li>
          </ol>
          <div class="token-display" id="quickIngestUrl"></div>
          <button type="button" class="small" id="quickCopyIngest">Copy Webhook URL</button>
        </div>
        <div class="tab-panel hidden" id="guideTabRouting">
          <ol>
            <li>Open Cloudflare Dashboard &rarr; your domain &rarr; <strong>Email &rarr; Email Routing</strong>.</li>
            <li>Add a routing rule (or catch-all) with action <strong>Send to a Worker</strong> and select this Worker.</li>
            <li>No webhook token is needed for native Email Routing.</li>
          </ol>
        </div>
      </div>
    </section>

    <section class="section" id="targetsSection">
      <h2>Notification Targets</h2>
      <div id="targetsEmpty" class="empty-state hidden">No notification targets added yet. Use a Quick Start pill above or click Add Target.</div>
      <div id="targetsContainer"></div>
      <div class="btn-bar">
        <button type="button" id="addTarget">Add Target</button>
        <button type="button" id="saveSettings">Save All Settings</button>
        <button type="button" class="secondary" id="exportSettings">Export JSON</button>
        <button type="button" class="secondary" id="importSettings">Import JSON</button>
        <input type="file" id="importFileInput" accept=".json,application/json" class="hidden">
        <button type="button" class="secondary" id="resetSettings">Reset Defaults</button>
      </div>
      <div id="notificationTests"></div>
    </section>

    <section class="section">
      <h2>Test Pipeline</h2>
      <div class="preset-pills">
        <button type="button" class="pill" data-preset="urgent">Sample: Urgent Reply</button>
        <button type="button" class="pill" data-preset="newsletter">Sample: Newsletter</button>
        <button type="button" class="pill" data-preset="outage">Sample: Outage</button>
      </div>
      <div class="row">
        <div><label>Test Sender:</label><input type="text" id="testSender" value="ceo@company.com"></div>
        <div><label>Test Recipient (To):</label><input type="text" id="testTo" value="you@company.com"></div>
      </div>
      <label>Test Subject:</label><input type="text" id="testSubject" value="Re: Contract approval needed">
      <label>Test Body:</label><textarea class="compact" id="testBody">Please review and reply before 5pm today.</textarea>
      <div class="btn-bar">
        <button type="button" id="testAI">Test AI Dry Run</button>
        <button type="button" id="testInbound">Test Full Pipeline</button>
      </div>
      <details class="sub-details">
        <summary>Test Message / Chat Envelope</summary>
        <div class="preset-pills">
          <button type="button" class="pill" data-msg-preset="chatOutage">Sample: Chat Outage</button>
          <button type="button" class="pill" data-msg-preset="groupNoise">Sample: Group Noise</button>
          <button type="button" class="pill" data-msg-preset="eventAlert">Sample: Event Alert</button>
        </div>
        <div class="row">
          <div><label>Source Kind:</label><select id="msgKind"><option value="chat">chat</option><option value="event">event</option><option value="notification">notification</option><option value="email">email</option></select></div>
          <div><label>Provider:</label><input type="text" id="msgProvider" value="telegram"></div>
          <div><label>Conversation Type:</label><select id="msgConvType"><option value="dm">dm</option><option value="group">group</option><option value="channel">channel</option><option value="broadcast">broadcast</option></select></div>
        </div>
        <div class="row">
          <div><label>Sender:</label><input type="text" id="msgSender" value="@alice"></div>
          <div><label>Conversation ID:</label><input type="text" id="msgConvId" value="chat-oncall"></div>
          <div><label>Conversation Name:</label><input type="text" id="msgConvName" value="On-Call"></div>
        </div>
        <div class="row">
          <label class="inline-check"><input type="checkbox" id="msgMention"> Mentions Me</label>
          <label class="inline-check"><input type="checkbox" id="msgReply"> Reply To Me</label>
          <label class="inline-check"><input type="checkbox" id="msgSystem"> System Event</label>
        </div>
        <label>Quoted Message (optional):</label><input type="text" id="msgQuoted" placeholder="Previous message snippet">
        <label>Message Text:</label><textarea class="compact" id="msgBody">prod db is down right now</textarea>
        <div class="btn-bar">
          <button type="button" id="testMessageDry">Test Message Dry Run</button>
          <button type="button" id="testMessageFull">Test Message Full Pipeline</button>
        </div>
      </details>
      <div id="testResults"></div>
    </section>

    <section class="section">
      <h2>Protected URLs</h2>
      <label>Admin URL:</label>
      <div class="token-display" id="adminUrl"></div>
      <div class="hint hidden" id="adminUrlNote">Signed in via HttpOnly cookie — paste your token in Token &amp; Session to generate a tokenized bookmark link.</div>
      <label>Webhook Ingest URL (CloudMailin / Resend Inbound):</label>
      <div class="token-display" id="ingestUrl"></div>
      <label>Message Webhook URL (Shortcuts / Tasker / n8n / Chat Relay):</label>
      <div class="token-display" id="ingestMessageUrl"></div>
      <div class="btn-bar">
        <button type="button" class="small" id="copyAdminUrl">Copy Admin URL</button>
        <button type="button" class="small" id="copyIngestUrl">Copy Ingest URL</button>
        <button type="button" class="small" id="copyIngestMessageUrl">Copy Message URL</button>
        <button type="button" class="secondary small" id="rotateIngest">Rotate Ingest Token</button>
      </div>
      <div class="hint hidden" id="envPinnedHint"></div>
    </section>

    <details class="section section-details">
      <summary>AI Configuration</summary>
      <div class="details-body">
        <div class="row">
          <div><label>Provider:</label><select id="aiProvider"></select></div>
          <div>
            <label>Sensitivity:</label>
            <select id="sensitivity">
              <option value="low">Low (Fewer alerts)</option>
              <option value="balanced">Balanced (Default)</option>
              <option value="high">High (More alerts)</option>
            </select>
          </div>
        </div>
        <div id="openaiPresetsWrap" class="hidden">
          <label>Quick Host Presets:</label>
          <div class="preset-pills" id="openaiPresets"></div>
        </div>
        <label>Models (comma-separated fallback order):</label>
        <input type="text" id="aiModels">
        <button type="button" class="secondary small" id="useDefaultModels">Use Provider Default Models</button>
        <div id="gatewayWrap">
          <label>AI Gateway ID (optional):</label>
          <input type="text" id="aiGatewayId" placeholder="Optional — leave blank for direct Workers AI">
        </div>
        <div id="baseUrlWrap" class="hidden">
          <label>API Base URL:</label>
          <input type="text" id="aiBaseUrl" placeholder="https://api.openai.com/v1">
        </div>
        <div id="apiKeyWrap" class="hidden">
          <label>API Key:</label>
          <input type="password" id="aiApiKey" placeholder="Provider API Key (or set via env secret)">
        </div>
        <div class="row">
          <div><label>Temperature:</label><input type="number" step="0.1" min="0" max="2" id="aiTemperature"></div>
          <div><label>Max Body Characters:</label><input type="number" min="200" max="20000" id="maxBodyLength"></div>
        </div>
      </div>
    </details>

    <details class="section section-details">
      <summary>Pre-Triage Rules &amp; Quiet Hours</summary>
      <div class="details-body">
        <div class="row">
          <div><label>Always Urgent Senders:</label><textarea class="compact" id="alwaysUrgentSenders" placeholder="boss@company.com, @bank.com"></textarea></div>
          <div><label>Never Urgent Senders:</label><textarea class="compact" id="neverUrgentSenders" placeholder="noreply@*, newsletter@*"></textarea></div>
        </div>
        <div class="row">
          <div><label>Always Urgent Conversations:</label><textarea class="compact" id="alwaysUrgentConversations" placeholder="name:Project Falcon, id:oncall"></textarea></div>
          <div><label>Ignore Conversations:</label><textarea class="compact" id="ignoreConversations" placeholder="name:digest-ignore, id:random"></textarea></div>
        </div>
        <div class="row">
          <div><label>Urgent Keywords (or /regex/i):</label><textarea class="compact" id="urgentKeywords" placeholder="OUTAGE, verification code"></textarea></div>
          <div><label>Ignore Keywords (or /regex/i):</label><textarea class="compact" id="ignoreKeywords" placeholder="unsubscribe, weekly digest"></textarea></div>
        </div>
        <label class="inline-check"><input type="checkbox" id="quietEnabled"> Enable Quiet Hours</label>
        <div class="row">
          <div><label>Start:</label><input type="time" id="quietStart" value="22:00"></div>
          <div><label>End:</label><input type="time" id="quietEnd" value="07:00"></div>
          <div>
            <label>Timezone Offset (minutes) <span id="quietOffsetLabel" class="badge">UTC+00:00</span></label>
            <div class="inline-row">
              <input type="number" id="quietOffset" placeholder="0">
              <button type="button" class="secondary small" id="useBrowserTz">Use My Timezone</button>
            </div>
          </div>
        </div>
        <label class="inline-check"><input type="checkbox" id="quietAllowRules"> Allow priority sender/keyword rules during quiet hours</label>
      </div>
    </details>

    <details class="section section-details">
      <summary>Urgency Prompt &amp; Categorized Profile</summary>
      <div class="details-body">
        <label>Prompt (supports {{sender}}, {{subject}}, {{body}}, {{to}}, {{date}}):</label>
        <textarea id="urgencyPrompt"></textarea>
        <div class="row">
          <div><label>Default Priority (-2 quiet to 2 emergency):</label><input type="number" id="defaultPriority" min="-2" max="2"></div>
          <div><label>Default Sound:</label><input type="text" id="defaultSound" list="soundList" placeholder="siren"></div>
        </div>
        <label class="inline-check"><input type="checkbox" id="summarize"> Summarize email with AI (when off or using a decision model, push full message with sender/recipient details)</label>
        <label class="inline-check"><input type="checkbox" id="includeReason"> Include AI reason in notification</label>
        <label class="inline-check"><input type="checkbox" id="includeAccountType"> Include account category in notification</label>
        <label class="inline-check"><input type="checkbox" id="notifyOnError"> Notify enabled targets if triage fails</label>
        <button type="button" id="updatePrompt">Update Prompt Only</button>
        <h3>Categorized Prompt Profile</h3>
        <label class="inline-check"><input type="checkbox" id="preferPromptProfile"> Prefer Categorized Prompt Profile over raw urgency prompt</label>
        <div id="profileCategoriesContainer"></div>
        <div class="btn-bar">
          <button type="button" class="secondary small" id="loadDefaultProfile">Load Default Categories</button>
          <button type="button" class="secondary small" id="addCategory">Add Category</button>
        </div>
      </div>
    </details>
  </div>

  <datalist id="soundList"></datalist>

  <div class="sticky-save-bar hidden" id="saveBar">
    <div class="sticky-save-inner">
      <div id="saveToast" class="save-status">All changes saved</div>
      <button type="button" id="stickySaveBtn">Save All Settings (Ctrl+S)</button>
    </div>
  </div>

  <script>${settingsUiHelpers}
${settingsTargetScript}
${settingsProfileScript}
${settingsTestPipelineScript}
${settingsClientScript}</script>
</body>
</html>`;
