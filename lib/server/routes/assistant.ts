import { streamText, toTextStream } from 'ai'
import { z } from 'zod'
import { bad, forbidden, HttpError, env } from '../http'
import { q1, db } from '../db'
import { activeMembership } from '../kc'
import { limit } from '../util'
import type { Route } from '../router'

const messagesSchema = z.array(z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(4_000),
})).min(1).max(12)

export const routes: Route[] = [
  ['POST', '/api/assistant/chat', 'user', async ({ body, user }) => {
    const member = user!
    if (!['artist', 'label'].includes(member.role)) throw forbidden('The Kally assistant is available to paid artist and label members.')

    // Entitled by an active KC-era membership, or by a legacy paid plan that is still running.
    const access = (await activeMembership(db, member.id)) ?? await q1(`
      SELECT p.name FROM users u JOIN plans p ON p.id = u.plan_id
      WHERE u.id = $1 AND u.status = 'active' AND u.onboarded = true AND u.role IN ('artist', 'label') AND u.plan_expires_at > now()
        AND CASE WHEN p.entitlements->>'membership_days' ~ '^[1-9][0-9]*$' THEN (p.entitlements->>'membership_days')::integer > 0 ELSE false END
    `, [member.id])
    if (!access) throw forbidden('An active paid membership is required to use the Kally assistant.')

    await limit(`assistant:${member.id}`, 12, 60)
    const parsed = messagesSchema.safeParse(body.messages)
    if (!parsed.success || parsed.data.at(-1)?.role !== 'user') throw bad('Send a message to continue.')
    const messages = parsed.data.slice(-10)
    if (messages.reduce((size, message) => size + message.content.length, 0) > 16_000) {
      throw bad('Keep the conversation under 16,000 characters.')
    }

    let failed = false
    const result = streamText({
      model: env('ASSISTANT_MODEL') || 'openai/gpt-6.3-astra',
      maxOutputTokens: 700,
      messages: [
        {
          role: 'system',
          content: `You are Kally Assistant, a practical music-business copilot inside Kally Wrld. The signed-in member is a ${member.role}; their workspace is ${member.display_name || member.username}. Help with release planning, metadata checklists, royalty statement concepts, music marketing, and independent label operations. Be warm, concise, and specific. Use clear steps when helpful. You do not have access to the member's live account, releases, contracts, or royalty records; never imply that you have checked them. Do not request passwords, payment details, or sensitive account credentials. For legal, tax, or financial decisions, provide general educational context and recommend review by a qualified professional.`,
        },
        ...messages,
      ],
      onError: ({ error }) => {
        failed = true
        console.error('Kally assistant generation failed:', error instanceof Error ? error.name : 'unknown')
      },
    })

    // Peek the first chunk so a provider failure becomes a real HTTP error instead of an empty 200.
    const reader = toTextStream({ stream: result.stream }).getReader()
    let first: ReadableStreamReadResult<string> | undefined
    try { first = await reader.read() } catch { failed = true }
    if (failed || !first || (first.done && !first.value)) {
      throw new HttpError(502, 'assistant_unavailable', 'The assistant could not respond right now. Please try again.')
    }
    const out = new ReadableStream<Uint8Array>({
      async start(controller) {
        const enc = new TextEncoder()
        if (first!.value) controller.enqueue(enc.encode(first!.value))
        if (first!.done) return controller.close()
        try {
          while (true) {
            const r = await reader.read()
            if (r.done) break
            controller.enqueue(enc.encode(r.value))
          }
          controller.close()
        } catch { controller.close() }
      },
      cancel() { void reader.cancel() },
    })

    const response = new Response(out, {
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store, no-transform',
        'x-accel-buffering': 'no',
      },
    })
    return response
  }],
]
