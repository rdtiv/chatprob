import Head from 'next/head'
import ChatInterface from '../components/ChatInterface'
import { HOME_DOCUMENT_TITLE } from '../lib/coachCopy'
import { siteHeadTags } from '../lib/siteMeta'

// The description, the address to keep, and the link-preview tags. They are
// part of the prebuilt page, so a preview reader that does not run JavaScript
// still sees them. Each tag carries a key so it is written once.
const HEAD_TAGS = siteHeadTags()

export default function Home() {
  return (
    <div>
      <Head>
        <title>{HOME_DOCUMENT_TITLE}</title>
        {HEAD_TAGS.map(({ tag: Tag, ...attributes }) => (
          <Tag key={attributes.property || attributes.name || attributes.rel} {...attributes} />
        ))}
      </Head>

      <main>
        <ChatInterface />
      </main>
    </div>
  )
}
