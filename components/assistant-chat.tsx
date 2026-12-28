'use client'

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowUp, Bot, RotateCcw, Sparkles } from 'lucide-react'
import type { User } from '@/lib/api/schemas'

type ChatMessage = { id: string; role: 'user' | 'assistant'; content: string }

const welcomeMessage: ChatMessage = {
  id: 'welcome',
  role: 'assistant',
  content: 'I can help you plan releases, prepare metadata, understand royalty statement concepts, and build a marketing rollout. What are you working on?',
}

const suggestions = [
  'Build a 4-week release rollout',
  'What should I check before submitting a release?',
  'Help me understand a royalty statement',
  'Make a label release checklist',
]

export function AssistantChat({ user }: { user: User }) {
  const [messages, setMessages] = useState<ChatMessage[]>([welcomeMessage])
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const endRef = useRef<HTMLDivElement>(null)
  const roleLabel = user.role === 'label' ? 'Label workspace' : 'Artist workspace'

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages])

  async function sendMessage(text = draft) {
    const content = text.trim()
    if (!content || pending) return

    const userMessage: ChatMessage = { id: crypto.randomUUID(), role: 'user', content }
    const assistantMessage: ChatMessage = { id: crypto.randomUUID(), role: 'assistant', content: '' }
    const priorMessages = messages.filter((message) => message.content.trim())
    const nextMessages = [...priorMessages, userMessage]
    setMessages([...nextMessages, assistantMessage])
    setDraft('')
    setError('')
    setPending(true)

    try {
      const response = await fetch('/api/assistant/chat', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: nextMessages.slice(-10).map(({ role, content: message }) => ({ role, content: message })) }),
      })

      if (!response.ok) {
        const payload = await response.json().catch(() => null)
        throw new Error(payload?.error?.message || 'The assistant could not respond. Please try again.')
      }
      if (!response.body) throw new Error('The assistant response stream was unavailable.')

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let answer = ''
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        answer += decoder.decode(value, { stream: true })
        setMessages((current) => current.map((message) => message.id === assistantMessage.id ? { ...message, content: answer } : message))
      }
      answer += decoder.decode()
      if (answer) setMessages((current) => current.map((message) => message.id === assistantMessage.id ? { ...message, content: answer } : message))
    } catch (caught) {
      setMessages((current) => current.filter((message) => message.id !== assistantMessage.id))
      setError(caught instanceof Error ? caught.message : 'The assistant could not respond. Please try again.')
    } finally {
      setPending(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void sendMessage()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void sendMessage()
    }
  }

  function resetConversation() {
    if (pending) return
    setMessages([welcomeMessage])
    setError('')
    setDraft('')
  }

  return (
    <section className="assistant-page" aria-label="Kally Assistant">
      <header className="assistant-heading">
        <div>
          <span className="eyebrow">KALLY WRLD · {roleLabel}</span>
          <h1 className="font-serif">Your music, moving forward.</h1>
          <p>A practical copilot for releases, royalties, and the work around your music.</p>
        </div>
        <button className="assistant-reset" type="button" onClick={resetConversation} disabled={pending} aria-label="Start a new conversation">
          <RotateCcw aria-hidden="true" /> <span>New chat</span>
        </button>
      </header>

      <div className="assistant-frame">
        <div className="assistant-conversation" role="log" aria-label="Conversation" aria-live="polite" aria-relevant="additions text">
          {messages.map((message) => (
            <article className={`assistant-message assistant-message-${message.role}`} key={message.id}>
              <span className="assistant-avatar" aria-hidden="true">{message.role === 'assistant' ? <Bot /> : (user.display_name ?? user.username).slice(0, 1).toUpperCase()}</span>
              <div className="assistant-message-body">
                <span className="assistant-message-name">{message.role === 'assistant' ? 'Kally Assistant' : 'You'}</span>
                {message.content ? <p>{message.content}</p> : pending && message.role === 'assistant' ? <p className="assistant-thinking">Putting it together…</p> : null}
              </div>
            </article>
          ))}
          <div ref={endRef} />
        </div>

        {messages.length === 1 && (
          <div className="assistant-suggestions" aria-label="Suggested questions">
            <span>Try asking</span>
            <div>
              {suggestions.map((suggestion) => (
                <button key={suggestion} type="button" onClick={() => void sendMessage(suggestion)} disabled={pending}>{suggestion}</button>
              ))}
            </div>
          </div>
        )}

        {error && <p className="assistant-error" role="alert">{error}</p>}

        <form className="assistant-composer" onSubmit={submit}>
          <label className="sr-only" htmlFor="assistant-message">Ask Kally Assistant</label>
          <textarea
            id="assistant-message"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask about your next release…"
            rows={2}
            maxLength={4_000}
            disabled={pending}
          />
          <div className="assistant-composer-footer">
            <span>Don&apos;t share passwords or payment details. Chats aren&apos;t saved.</span>
            <button className="assistant-send" type="submit" disabled={pending || !draft.trim()} aria-label="Send message">
              <ArrowUp aria-hidden="true" />
            </button>
          </div>
        </form>
        <p className="assistant-disclaimer"><Sparkles aria-hidden="true" /> AI can make mistakes. Kally Assistant can&apos;t view your live account or royalty records.</p>
      </div>
    </section>
  )
}
