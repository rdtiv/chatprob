import { useEffect } from 'react'
import '../styles/globals.css'
import Head from 'next/head'
import { GeistSans } from 'geist/font/sans'
import { GeistMono } from 'geist/font/mono'
import { Newsreader } from 'next/font/google'

// Display serif for headlines, lab titles, card titles and section headings.
// Variable weight with the optical-size axis, exposed as --font-newsreader
// next to the Geist variables and consumed through --font-serif in tokens.css.
const newsreader = Newsreader({
  subsets: ['latin'],
  axes: ['opsz'],
  display: 'swap',
  variable: '--font-newsreader',
})

function MyApp({ Component, pageProps }) {
  // Applied after mount, not on the SSR-rendered body, so the server markup
  // stays plain and the first paint falls back to the system font stack in
  // globals.css until the client takes over.
  useEffect(() => {
    document.body.className = `${GeistSans.variable} ${GeistMono.variable} ${newsreader.variable}`
  }, [])

  return (
    <>
      <Head>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta key="theme-color-dark" name="theme-color" content="#131720" media="(prefers-color-scheme: dark)" />
        <meta key="theme-color-light" name="theme-color" content="#F6F6F2" />
      </Head>
      <Component {...pageProps} />
    </>
  )
}

export default MyApp 