/**
 * SlackAdapter — triggers agent runs via Slack (e.g. Charlie Labs).
 * Sends a message to a configured Slack channel/bot and streams the response.
 *
 * This adapter uses the Slack Web API to post messages and poll for responses.
 * For real-time streaming, it uses the conversations.history endpoint to poll
 * for new messages from the bot.
 */

import type {
  AgentAdapter,
  AdapterRunOptions,
  AdapterInfo,
  AdapterEvent,
} from "../adapter";

const ADAPTER_INFO: AdapterInfo = {
  id: "slack",
  name: "Slack (Charlie Labs)",
  requiresApiKey: true,
  defaultBaseUrl: "",
  models: [],
};

interface SlackConfig {
  channelId: string;
  botUserId?: string;
}

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 300_000; // 5 minutes

export class SlackAdapter implements AgentAdapter {
  info = ADAPTER_INFO;

  async *run(options: AdapterRunOptions): AsyncGenerator<AdapterEvent> {
    // apiKey is the Slack bot token (xoxb-...)
    if (!options.apiKey) {
      yield { type: "error", content: "Slack adapter requires an API key (bot token)" };
      return;
    }
    const token = options.apiKey;

    // Parse baseUrl as JSON config for channel info
    let config: SlackConfig;
    try {
      config = JSON.parse(options.baseUrl ?? "{}");
      if (!config.channelId) {
        yield {
          type: "error",
          content:
            'Slack adapter requires baseUrl to be JSON: {"channelId": "C...","botUserId": "U..."}',
        };
        return;
      }
    } catch {
      yield {
        type: "error",
        content:
          'Slack adapter requires baseUrl to be JSON: {"channelId": "C...","botUserId": "U..."}',
      };
      return;
    }

    try {
      // Post the user's message to the channel
      const prompt = options.messages.map((m) => m.content).join("\n\n");
      const postResult = await slackPost(token, config.channelId, prompt);

      if (!postResult.ok) {
        yield {
          type: "error",
          content: `Slack post failed: ${postResult.error}`,
        };
        return;
      }

      const sentTs = postResult.ts;

      // Poll for bot response
      const startTime = Date.now();
      let lastSeenTs = sentTs;
      let responseContent = "";

      while (Date.now() - startTime < POLL_TIMEOUT_MS) {
        if (options.signal?.aborted) {
          yield { type: "error", content: "Run aborted by user" };
          return;
        }

        await sleep(POLL_INTERVAL_MS);

        const history = await slackHistory(
          token,
          config.channelId,
          sentTs,
        );

        if (!history.ok) continue;

        for (const msg of history.messages ?? []) {
          // Skip our own message
          if (msg.ts === sentTs) continue;
          // Skip already-seen messages
          if (msg.ts <= lastSeenTs) continue;

          // If botUserId is set, only capture messages from that bot
          if (config.botUserId && msg.user !== config.botUserId) continue;

          const newContent = msg.text ?? "";
          if (newContent.length > responseContent.length) {
            const delta = newContent.slice(responseContent.length);
            responseContent = newContent;
            yield { type: "text", content: delta };
          }

          lastSeenTs = msg.ts;
        }

        // Check if the latest bot message appears to be complete
        // (no typing indicator, message hasn't changed)
        if (responseContent.length > 0) {
          // Wait one more poll cycle to see if content changes
          await sleep(POLL_INTERVAL_MS);

          const checkHistory = await slackHistory(
            token,
            config.channelId,
            sentTs,
          );

          const latestBotMsg = (checkHistory.messages ?? [])
            .filter((m: any) =>
              config.botUserId ? m.user === config.botUserId : m.ts !== sentTs,
            )
            .pop();

          if (latestBotMsg && (latestBotMsg.text ?? "") === responseContent) {
            // Content stabilized — consider it done
            break;
          }
        }
      }

      yield {
        type: "done",
        content: JSON.stringify({
          inputTokens: 0,
          outputTokens: 0,
          stopReason: "end_turn",
        }),
      };
    } catch (error) {
      if (options.signal?.aborted) {
        yield { type: "error", content: "Run aborted by user" };
      } else {
        const message =
          error instanceof Error ? error.message : "Unknown error";
        yield { type: "error", content: message };
      }
    }
  }
}

// ── Slack API helpers ────────────────────────────────────────────────

async function slackPost(
  token: string,
  channel: string,
  text: string,
): Promise<{ ok: boolean; ts: string; error?: string }> {
  const res = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ channel, text }),
  });
  return res.json() as any;
}

async function slackHistory(
  token: string,
  channel: string,
  oldest: string,
): Promise<{ ok: boolean; messages?: any[] }> {
  const params = new URLSearchParams({
    channel,
    oldest,
    limit: "10",
  });
  const res = await fetch(
    `https://slack.com/api/conversations.history?${params}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  return res.json() as any;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
