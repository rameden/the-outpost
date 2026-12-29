// The Slack app an outpost talks through, as a manifest: everything slack.service.ts needs of the
// app (Socket Mode, the bot's scopes, the events it's sent, the Messages tab) in the one object
// Slack makes an app from, so setting it up is a link and two tokens rather than five pages of
// Slack's settings. The page shows the link and the manifest (ui/src/components/Slack.tsx);
// nothing here is sent anywhere by the outpost itself.
//
// What can't be in a manifest is the two tokens: the app-level one is made by hand under Basic
// Information, and the bot's comes with installing the app.

// What the gateway calls and hears. chat:write posts the answers; im:history and message.im are a
// direct message; app_mentions:read and app_mention start a conversation in a channel, and the
// two *:history scopes with their events are its thread from then on (public and private).
export const SLACK_BOT_SCOPES = ["app_mentions:read", "channels:history", "chat:write", "groups:history", "im:history"] as const;
export const SLACK_BOT_EVENTS = ["app_mention", "message.channels", "message.groups", "message.im"] as const;

const NAME_MAX = 35; // Slack's limit on an app's name
const FALLBACK = "Outpost";

// An outpost's name as a Slack app's: what Slack takes, and no longer than it allows.
export function slackAppName(outpost: string): string {
  const name = String(outpost ?? "").replace(/[^\p{L}\p{N} ._'’-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, NAME_MAX).trim();
  return name || FALLBACK;
}

export function slackManifest(outpost: string) {
  const name = slackAppName(outpost);
  return {
    display_information: { name, description: "Talk to your outpost from Slack." },
    features: {
      app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
      bot_user: { display_name: name, always_online: true },
    },
    oauth_config: { scopes: { bot: [...SLACK_BOT_SCOPES] } },
    settings: {
      event_subscriptions: { bot_events: [...SLACK_BOT_EVENTS] },
      interactivity: { is_enabled: false },
      org_deploy_enabled: false,
      socket_mode_enabled: true,
      token_rotation_enabled: false,
    },
  };
}

// The manifest as you'd paste it (Create New App → From a manifest → JSON).
export const slackManifestText = (outpost: string) => JSON.stringify(slackManifest(outpost), null, 2);

// Slack's own page for a new app, with the manifest filled in: pick a workspace, then Create.
export const slackAppLink = (outpost: string) =>
  `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(slackManifest(outpost)))}`;
