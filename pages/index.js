import Head from 'next/head'
import ChatInterface from '../components/ChatInterface'

export default function Home() {
  return (
    <div>
      <Head>
        <title>ChatProb — Four ways modern AI works</title>
        <meta name="description" content="Four interactive AI labs: Generate token by token, Evaluate a situation, Analyze a table, and run an Agent tool loop." />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="alternate icon" href="/favicon.ico" />
      </Head>

      <main>
        <ChatInterface />
      </main>
    </div>
  )
} 