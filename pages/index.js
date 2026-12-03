import Head from 'next/head'
import ChatInterface from '../components/ChatInterface'
import { HOME_DOCUMENT_TITLE, homeDescription } from '../lib/coachCopy'

export default function Home() {
  return (
    <div>
      <Head>
        <title>{HOME_DOCUMENT_TITLE}</title>
        <meta name="description" content={homeDescription()} />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="alternate icon" href="/favicon.ico" />
      </Head>

      <main>
        <ChatInterface />
      </main>
    </div>
  )
} 