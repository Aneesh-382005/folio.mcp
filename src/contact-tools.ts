import * as z from 'zod/v4';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { appConfig } from './config';
import { BUCKET_CAPACITY, REFILL_MS, type RateLimiter } from './rate-limiter';
import { ToolError, registerTool } from './tool-result';

const resendApiUrl = 'https://api.resend.com/emails';

const sendMessageSchema = {
  sender_name: z.string().min(1).max(120).describe('Who is reaching out.'),
  message: z.string().min(1).max(1000).describe('The message body, up to 1000 characters.'),
  context: z.string().max(500).optional().describe('Optional context for what they want to discuss.'),
  reply_to_email: z
    .string()
    .email()
    .max(320)
    .optional()
    .describe('Optional email to reply to. Provide only if the human explicitly wants a response by email.')
};

type RegisterContactToolsOptions = {
  rateLimiter?: DurableObjectNamespace<RateLimiter>;
  resendApiKey?: string;
  request: Request;
};

type SendMessageInput = {
  sender_name: string;
  message: string;
  context?: string;
  reply_to_email?: string;
};

type SendMessageDependencies = {
  rateLimiter?: DurableObjectNamespace<RateLimiter>;
  resendApiKey?: string;
  request: Request;
  fetchFn?: (input: string, init?: RequestInit) => Promise<Response>;
};

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// IPv6 is keyed by /64: one host usually controls the whole block and could rotate addresses within it.
export function rateLimitKey(request: Request) {
  const ip = request.headers.get('cf-connecting-ip')?.trim().toLowerCase();
  if (!ip) return 'unknown';
  if (!ip.includes(':') || ip.includes('.')) return ip;

  const [head, tail = ''] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

function buildEmailTextBody(input: SendMessageInput) {
  const lines = [
    `From: ${input.sender_name}`,
    input.reply_to_email ? `Reply-to email: ${input.reply_to_email}` : null,
    '',
    'Message:',
    input.message,
    input.context ? '' : null,
    input.context ? `Context: ${input.context}` : null,
    '',
    'Sent via folio.mcp.'
  ].filter((line): line is string => line !== null);

  return lines.join('\n');
}

function buildEmailHtmlBody(input: SendMessageInput) {
  const replyToBlock = input.reply_to_email
    ? `<p><strong>Reply-to email:</strong> ${escapeHtml(input.reply_to_email)}</p>`
    : '';

  const contextBlock = input.context
    ? `<p><strong>Context:</strong> ${escapeHtml(input.context)}</p>`
    : '';

  return `
    <div style="font-family:Arial,sans-serif;line-height:1.6;color:#111827">
      <p><strong>From:</strong> ${escapeHtml(input.sender_name)}</p>
      ${replyToBlock}
      <p><strong>Message:</strong></p>
      <p style="white-space:pre-wrap">${escapeHtml(input.message)}</p>
      ${contextBlock}
      <p style="color:#6b7280;font-size:12px">Sent via folio.mcp.</p>
    </div>
  `.trim();
}

export async function sendMessageViaResend(input: SendMessageInput, dependencies: SendMessageDependencies): Promise<Record<string, unknown>> {
  const resendApiKey = dependencies.resendApiKey?.trim();
  if (!resendApiKey) {
    throw new ToolError('Email delivery is not configured right now because RESEND_API_KEY is missing.');
  }

  const retryAt = await dependencies.rateLimiter?.getByName(rateLimitKey(dependencies.request)).take();
  if (retryAt) {
    throw new ToolError(
      `Rate limit exceeded. Each network can send ${BUCKET_CAPACITY} messages at once, then one every ${REFILL_MS / 3_600_000} hours. ` +
        `Try again after ${new Date(retryAt).toISOString()}.`
    );
  }

  const subject = `folio.mcp message from ${input.sender_name}`;
  const payload = {
    from: appConfig.contact.resendFrom,
    to: [appConfig.contact.inboxEmail],
    subject,
    reply_to: input.reply_to_email,
    text: buildEmailTextBody(input),
    html: buildEmailHtmlBody(input)
  };

  let response: Response;
  try {
    response = await (dependencies.fetchFn ?? fetch)(resendApiUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });
  } catch {
    throw new ToolError('The email could not be sent because the Resend request failed before a response was returned.');
  }

  if (!response.ok) {
    const responseText = await response.text().catch(() => '');
    const failureDetail = responseText.trim() || `HTTP ${response.status}`;
    throw new ToolError(`The email could not be sent because Resend returned an error: ${failureDetail}.`);
  }

  const responseBody = (await response.json().catch(() => null)) as { id?: string } | null;

  return {
    success: true,
    message:
      `Message sent to ${appConfig.profile.name} from ${input.sender_name}.` +
      (input.reply_to_email ? '' : ` No reply email was included, so ${appConfig.profile.name} can't reply.`),
    messageId: responseBody?.id ?? null,
    recipient: appConfig.contact.inboxEmail,
    sender_name: input.sender_name,
    context: input.context ?? null
  };
}

export function registerContactTools(server: McpServer, options: RegisterContactToolsOptions) {
  registerTool(
    server,
    'send_message',
    appConfig.tools.sendMessage.description,
    sendMessageSchema,
    async ({ sender_name, message, context, reply_to_email }) =>
      sendMessageViaResend(
        {
          sender_name,
          message,
          context,
          reply_to_email
        },
        {
          rateLimiter: options.rateLimiter,
          resendApiKey: options.resendApiKey,
          request: options.request
        }
      )
  );
}